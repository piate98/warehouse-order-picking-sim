import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import type { Group } from "three";
import "./index.css";

type Position = { x: number; z: number };

type Scenario =
  | "normal"
  | "no_read"
  | "unknown_suffix"
  | "blocked_photoeye"
  | "motor_fault"
  | "jam"
  | "diverter_stuck";

type CommissioningEvent = {
  time_seconds: number;
  type: string;
  message: string;
  tote_id: string;
  item_name: string;
  sku: string;
  barcode: string | null;
  controller_state: string;
  position: Position;
  inputs: Record<string, boolean>;
  outputs: Record<string, boolean>;
  feedback?: Record<string, boolean | number>;
  sensor?: string;
  result?: string;
  actual_lane?: string;
  destination?: string | null;
  route_reason?: string;
};

type CommissioningResult = {
  test_name: string;
  scenario: Scenario;
  tote_id: string;
  item_name: string;
  sku: string;
  barcode: string | null;
  alarm?: { code: string; message: string } | null;
  expected_lane: string | null;
  actual_lane: string | null;
  route_reason: string;
  test_result: string;
  duration_seconds: number;
  events: CommissioningEvent[];
};

type RunRecord = {
  id: string;
  saved_at: string;
  result: CommissioningResult;
};

const SCENARIOS: { value: Scenario; label: string }[] = [
  { value: "normal", label: "Normal random route" },
  { value: "no_read", label: "Barcode no-read" },
  { value: "unknown_suffix", label: "Unknown barcode suffix" },
  { value: "blocked_photoeye", label: "Blocked divert photoeye" },
  { value: "motor_fault", label: "Main motor fault" },
  { value: "jam", label: "Conveyor jam" },
  { value: "diverter_stuck", label: "Stuck divert gate" },
];

const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";

function formatLane(value: string | null | undefined): string {
  if (!value) return "—";

  const normalized = value.trim();

  if (normalized.toUpperCase() === "NO ROUTE") {
    return "No route";
  }

  const match = normalized.match(/^LANE_([A-Z])$/i);
  if (match) {
    return `Lane ${match[1].toUpperCase()}`;
  }

  return normalized.replaceAll("_", " ");
}

function formatDisplayText(value: string | null | undefined): string {
  if (!value) return "—";

  return value
    .replace(/\bLANE_([A-Z])\b/gi, (_match, suffix: string) => {
      return `Lane ${suffix.toUpperCase()}`;
    })
    .replaceAll("_", " ");
}

function BeltSegment({ start, end }: { start: Position; end: Position }) {
  const dx = end.x - start.x;
  const dz = end.z - start.z;

  return (
    <group
      position={[(start.x + end.x) / 2, 0, (start.z + end.z) / 2]}
      rotation={[0, -Math.atan2(dz, dx), 0]}
    >
      <mesh position={[0, 0.55, 0]}>
        <boxGeometry args={[Math.hypot(dx, dz), 0.18, 0.9]} />
        <meshStandardMaterial color="#334155" />
      </mesh>
      {[-0.49, 0.49].map((z) => (
        <mesh key={z} position={[0, 0.72, z]}>
          <boxGeometry args={[Math.hypot(dx, dz), 0.18, 0.08]} />
          <meshStandardMaterial color="#64748b" />
        </mesh>
      ))}
    </group>
  );
}

function Photoeye({
  position,
  label,
  sensorId,
  activeSensor,
  labelOffset,
}: {
  position: Position;
  label: string;
  sensorId: string;
  activeSensor?: string;
  labelOffset: [number, number, number];
}) {
  const active = activeSensor === sensorId;

  return (
    <group position={[position.x, 0, position.z]}>
      {[-0.52, 0.52].map((z) => (
        <mesh key={z} position={[0, 0.75, z]}>
          <boxGeometry args={[0.12, 1.5, 0.12]} />
          <meshStandardMaterial color={active ? "#22c55e" : "#eab308"} />
        </mesh>
      ))}
      <mesh position={[0, 1.35, 0]}>
        <boxGeometry args={[0.08, 0.06, 1.05]} />
        <meshStandardMaterial
          color={active ? "#22c55e" : "#ef4444"}
          emissive={active ? "#14532d" : "#7f1d1d"}
        />
      </mesh>
      <Html position={labelOffset} center distanceFactor={12}>
        <div className={`station-label ${active ? "station-label-active" : ""}`}>
          {label}
        </div>
      </Html>
    </group>
  );
}

function PackInduction() {
  return (
    <group position={[-3.2, 0, 5.2]}>
      {[-0.75, 0.75].map((x) =>
        [-0.45, 0.45].map((z) => (
          <mesh key={`${x}-${z}`} position={[x, 0.32, z]}>
            <boxGeometry args={[0.1, 0.64, 0.1]} />
            <meshStandardMaterial color="#475569" />
          </mesh>
        )),
      )}
      <mesh position={[0, 0.68, 0]}>
        <boxGeometry args={[1.8, 0.16, 1.2]} />
        <meshStandardMaterial color="#0f766e" />
      </mesh>
      <Html position={[0, 1.75, 0]} center distanceFactor={12}>
        <div className="station-label">TOTE INFEED</div>
      </Html>
    </group>
  );
}

function DispatchLane({ position, label }: { position: Position; label: string }) {
  return (
    <group position={[position.x, 0, position.z]}>
      <mesh position={[0, 0.35, 0]}>
        <boxGeometry args={[1.3, 0.3, 0.9]} />
        <meshStandardMaterial color="#0e7490" />
      </mesh>
      <Html position={[0, 1.05, 0]} center distanceFactor={12}>
        <div className="station-label dispatch-label">{label}</div>
      </Html>
    </group>
  );
}

function SimulationActors({
  events,
  playbackTime,
}: {
  events: CommissioningEvent[];
  playbackTime: number;
}) {
  const toteRef = useRef<Group>(null!);
  const gateRef = useRef<Group>(null!);

  useFrame(() => {
    if (!toteRef.current || !gateRef.current) return;

    if (events.length === 0) {
      toteRef.current.position.set(-2, 0.91, 5.2);
      gateRef.current.rotation.y = 0;
      return;
    }

    let previous = events[0];
    let next: CommissioningEvent | undefined;

    for (const event of events) {
      if (event.time_seconds <= playbackTime) previous = event;
      else {
        next = event;
        break;
      }
    }

    let x = previous.position.x;
    let z = previous.position.z;

    if (next) {
      const interval = next.time_seconds - previous.time_seconds;
      const progress =
        interval > 0
          ? Math.max(
              0,
              Math.min(1, (playbackTime - previous.time_seconds) / interval),
            )
          : 0;
      x += (next.position.x - previous.position.x) * progress;
      z += (next.position.z - previous.position.z) * progress;
    }

    toteRef.current.position.set(x, 0.91, z);

    const gates = previous.feedback
      ? {
          a: previous.feedback.DIVERT_A_EXTENDED,
          b: previous.feedback.DIVERT_B_EXTENDED,
        }
      : { a: previous.outputs.DIVERT_A, b: previous.outputs.DIVERT_B };

    if (gates.a) gateRef.current.rotation.y = Math.PI / 4;
    else if (gates.b) gateRef.current.rotation.y = -Math.PI / 4;
    else gateRef.current.rotation.y = 0;
  });

  return (
    <>
      <group ref={toteRef} position={[-2, 0.91, 5.2]}>
        <mesh>
          <boxGeometry args={[0.85, 0.5, 0.7]} />
          <meshStandardMaterial color="#f97316" />
        </mesh>
      </group>
      <group ref={gateRef} position={[6.4, 0.85, 5.2]}>
        <mesh>
          <boxGeometry args={[0.14, 0.2, 0.85]} />
          <meshStandardMaterial color="#f59e0b" />
        </mesh>
      </group>
    </>
  );
}

function CommissioningScene({
  events,
  playbackTime,
  activeSensor,
}: {
  events: CommissioningEvent[];
  playbackTime: number;
  activeSensor?: string;
}) {
  return (
    <>
      <color attach="background" args={["#eaf0f6"]} />
      <ambientLight intensity={1.5} />
      <directionalLight position={[8, 12, 8]} intensity={2} castShadow />

      <mesh position={[2.8, -0.15, 5.1]} receiveShadow>
        <boxGeometry args={[15, 0.3, 8]} />
        <meshStandardMaterial color="#dbe4ed" />
      </mesh>
      <gridHelper
        args={[14, 14, "#94a3b8", "#cbd5e1"]}
        position={[2.8, 0.02, 5.1]}
      />

      <PackInduction />
      <BeltSegment start={{ x: -2.2, z: 5.2 }} end={{ x: 6.4, z: 5.2 }} />
      <BeltSegment start={{ x: 6.4, z: 5.2 }} end={{ x: 8.2, z: 4.3 }} />
      <BeltSegment start={{ x: 6.4, z: 5.2 }} end={{ x: 8.2, z: 6.1 }} />

      <Photoeye
        position={{ x: -1.3, z: 5.2 }}
        label="PE-INFEED"
        sensorId="PE_INFEED"
        activeSensor={activeSensor}
        labelOffset={[-0.4, 2.0, -0.5]}
      />
      <Photoeye
        position={{ x: 0.8, z: 5.2 }}
        label="PE-SCANNER"
        sensorId="PE_SCANNER"
        activeSensor={activeSensor}
        labelOffset={[0, 2.7, 0]}
      />
      <Photoeye
        position={{ x: 6.4, z: 5.2 }}
        label="PE-DIVERT"
        sensorId="PE_DIVERT"
        activeSensor={activeSensor}
        labelOffset={[0.5, 2.7, -0.3]}
      />
      <Photoeye
        position={{ x: 8.2, z: 4.3 }}
        label="PE-LANE-A"
        sensorId="PE_LANE_A"
        activeSensor={activeSensor}
        labelOffset={[-0.9, 2.1, -0.4]}
      />
      <Photoeye
        position={{ x: 8.2, z: 6.1 }}
        label="PE-LANE-B"
        sensorId="PE_LANE_B"
        activeSensor={activeSensor}
        labelOffset={[0.9, 2.4, 0.3]}
      />

      <DispatchLane position={{ x: 8.8, z: 4.3 }} label="DISPATCH · A" />
      <DispatchLane position={{ x: 8.8, z: 6.1 }} label="DISPATCH · B" />
      <SimulationActors events={events} playbackTime={playbackTime} />

      <OrbitControls
        makeDefault
        target={[2.8, 0.8, 5.1]}
        minDistance={7}
        maxDistance={18}
        maxPolarAngle={Math.PI / 2.05}
      />
    </>
  );
}

function loadHistory(): RunRecord[] {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem("commissioning-history") ?? "[]",
    );
    if (!Array.isArray(stored)) return [];
    return (stored as RunRecord[]).filter((run) =>
      Array.isArray(run?.result?.events),
    );
  } catch {
    return [];
  }
}

function SignalPanel({ event }: { event: CommissioningEvent }) {
  const groups = [
    { title: "Sensor inputs", values: event.inputs },
    { title: "Controller outputs", values: event.outputs },
    { title: "Field feedback", values: event.feedback ?? {} },
  ];

  return (
    <div className="signal-panel">
      {groups.map((group) => (
        <table key={group.title}>
          <caption>{group.title}</caption>
          <tbody>
            {Object.entries(group.values).map(([name, value]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td className={value ? "signal-on" : undefined}>
                  {typeof value === "number"
                    ? `${value.toFixed(1)} A`
                    : value
                      ? "ON"
                      : "OFF"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}

export default function App() {
  const [apiStatus, setApiStatus] = useState<
    "connecting" | "connected" | "offline"
  >("connecting");
  const [scenario, setScenario] = useState<Scenario>("normal");
  const [result, setResult] = useState<CommissioningResult | null>(null);
  const [history, setHistory] = useState<RunRecord[]>(loadHistory);
  const [isRunning, setIsRunning] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [playbackTime, setPlaybackTime] = useState(0);
  const [selectedEventIndex, setSelectedEventIndex] = useState<number | null>(
    null,
  );
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem(
        "commissioning-history",
        JSON.stringify(history.slice(0, 50)),
      );
    } catch {
      // Storage full or blocked: keep the history in memory only.
    }
  }, [history]);

  useEffect(() => {
    let alive = true;

    async function checkApi() {
      try {
        const response = await fetch(`${API_URL}/api/health`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("API unavailable");
        if (alive) setApiStatus("connected");
      } catch {
        if (alive) setApiStatus("offline");
      }
    }

    void checkApi();
    const timer = window.setInterval(() => void checkApi(), 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const duration = result?.duration_seconds ?? 0;

  const playing = isPlaying && playbackTime < duration;

  useEffect(() => {
    if (!playing || !result) return;

    const timer = window.setInterval(() => {
      setPlaybackTime((current) =>
        Math.min(duration, current + 0.05 * playbackSpeed),
      );
    }, 50);

    return () => window.clearInterval(timer);
  }, [playing, result, duration, playbackSpeed]);

  const currentEventIndex = useMemo(() => {
    if (!result) return -1;

    let index = 0;
    result.events.forEach((event, eventIndex) => {
      if (event.time_seconds <= playbackTime) index = eventIndex;
    });
    return index;
  }, [result, playbackTime]);

  const activeEvent =
    result && selectedEventIndex !== null
      ? result.events[selectedEventIndex]
      : result?.events[currentEventIndex];

  const passCount = history.filter(
    (run) => run.result.test_result === "PASS",
  ).length;
  const failureCount = history.length - passCount;

  async function runCommissioningTest() {
    setIsRunning(true);
    setIsPlaying(false);
    setError("");

    try {
      const response = await fetch(
        `${API_URL}/api/commissioning/run`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scenario }),
        },
      );

      if (!response.ok) {
        throw new Error(`Commissioning request failed (${response.status})`);
      }

      const data = (await response.json()) as CommissioningResult;
      const record: RunRecord = {
        id: `${Date.now()}`,
        saved_at: new Date().toLocaleString("de-DE", {
          dateStyle: "short",
          timeStyle: "short",
          hourCycle: "h23",
        }),
        result: data,
      };

      setResult(data);
      setHistory((current) => [record, ...current].slice(0, 50));
      setPlaybackTime(0);
      setSelectedEventIndex(null);
      setIsPlaying(true);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not run commissioning simulation.",
      );
    } finally {
      setIsRunning(false);
    }
  }

  function openRun(record: RunRecord) {
    setResult(record.result);
    setPlaybackTime(0);
    setSelectedEventIndex(null);
    setIsPlaying(true);
  }

  function selectEvent(index: number) {
    if (!result) return;

    setIsPlaying(false);
    setSelectedEventIndex(index);
    setPlaybackTime(result.events[index].time_seconds);
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">INTRALOGISTICS · VIRTUAL COMMISSIONING</p>
          <h1>Conveyor &amp; Sorter Test Cell</h1>
          <p className="header-subtitle">
            Random item generation · barcode-based lane routing
          </p>
        </div>

        <div className="header-actions">
          <label className="scenario-control">
            Test scenario
            <select
              value={scenario}
              onChange={(event) =>
                setScenario(event.target.value as Scenario)
              }
              disabled={isRunning}
            >
              {SCENARIOS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <button
            className="run-button"
            onClick={() => void runCommissioningTest()}
            disabled={isRunning}
          >
            {isRunning ? "Running…" : "Run simulation"}
          </button>

          <span className={`status-pill api-${apiStatus}`}>
            ● API {apiStatus.toUpperCase()}
          </span>
        </div>
      </header>

      <section className="summary-row">
        <article className="metric-card">
          <span>Last result</span>
          <strong
            className={
              result?.test_result === "PASS" ? "pass-value" : "fail-value"
            }
          >
            {result?.test_result ?? "READY"}
          </strong>
        </article>

        <article className="metric-card">
          <span>Generated item</span>
          <strong>
            {result ? `${result.item_name} · ${result.sku}` : "Random on run"}
          </strong>
        </article>

        <article className="metric-card">
          <span>Scanned barcode</span>
          <strong>{result?.barcode ?? "—"}</strong>
          {result && (
            <small className="route-reason">
              {formatDisplayText(result.route_reason)}
            </small>
          )}
        </article>

        <article className="metric-card">
          <span>Expected / actual lane</span>
          <strong className="lane-value">
            {result
              ? `${formatLane(result.expected_lane)} / ${formatLane(result.actual_lane)}`
              : "—"}
          </strong>
        </article>

        <article className="metric-card">
          <span>Run history</span>
          <strong>
            {history.length} runs · {passCount} pass · {failureCount} fail
          </strong>
        </article>
      </section>

      {error && <p className="error-banner">{error}</p>}
      {result?.alarm && (
        <p className="error-banner" role="alert">
          Alarm: {result.alarm.message}
        </p>
      )}

      <section className="warehouse-panel">
        <div className="panel-heading">
          <div>
            <h2>Commissioning cell</h2>
            <p>Generated item → barcode scan → divert gate → dispatch lane</p>
          </div>
          <span className="view-tag">SIMPY · 3D PLAYBACK</span>
        </div>

        <div className="canvas-container">
          <Canvas camera={{ position: [10, 9, 11], fov: 36 }} shadows>
            <CommissioningScene
              events={result?.events ?? []}
              playbackTime={playbackTime}
              activeSensor={activeEvent?.sensor}
            />
          </Canvas>
        </div>

        {result && (
          <div className="playback-controls">
            <button
              className="control-button"
              onClick={() => {
                setSelectedEventIndex(null);
                if (!playing && playbackTime >= duration) setPlaybackTime(0);
                setIsPlaying(!playing);
              }}
            >
              {playing ? "Pause" : "Play"}
            </button>
            <span className="playback-time">
              {playbackTime.toFixed(2)} / {duration.toFixed(2)} s
            </span>
            <input
              className="timeline-slider"
              type="range"
              min="0"
              max={Math.max(duration, 0.01)}
              step="0.05"
              value={Math.min(playbackTime, duration)}
              onChange={(event) => {
                setIsPlaying(false);
                setSelectedEventIndex(null);
                setPlaybackTime(Number(event.target.value));
              }}
              aria-label="Simulation playback position"
            />
            <select
              className="speed-select"
              value={playbackSpeed}
              onChange={(event) =>
                setPlaybackSpeed(Number(event.target.value))
              }
              aria-label="Playback speed"
            >
              <option value={0.5}>0.5×</option>
              <option value={1}>1×</option>
              <option value={2}>2×</option>
            </select>
          </div>
        )}
      </section>

      {result && (
        <section className="trace-panel">
          <div className="panel-heading">
            <div>
              <h2>Controller event trace</h2>
              <p>
                {formatDisplayText(result.test_name)} · {result.tote_id} ·{" "}
                {result.barcode ?? "no barcode"}
              </p>
            </div>
            <span className="view-tag">
              {result.events.length} EVENTS ·{" "}
              {formatDisplayText(activeEvent?.controller_state ?? "READY")}
            </span>
          </div>

          {activeEvent && <SignalPanel event={activeEvent} />}

          <div className="event-list">
            {result.events.map((event, index) => (
              <button
                className={`event-row ${
                  index === currentEventIndex ? "event-current" : ""
                } ${index === selectedEventIndex ? "event-selected" : ""}`}
                key={`${event.type}-${index}`}
                onClick={() => selectEvent(index)}
              >
                <time>{event.time_seconds.toFixed(2)} s</time>
                <span className="event-copy">
                  <strong>{formatDisplayText(event.type)}</strong>
                  <span>{formatDisplayText(event.message)}</span>
                </span>
                <span className="state-tag">
                  {formatDisplayText(event.controller_state)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="history-panel">
        <div className="panel-heading">
          <div>
            <h2>Run history</h2>
            <p>Click a run to replay its event trace.</p>
          </div>
          <span className="view-tag">
            {history.length} RUNS · {passCount} PASS · {failureCount} FAIL
          </span>
        </div>

        {history.length === 0 ? (
          <p className="empty-history">
            No runs yet. Start a simulation to build the history.
          </p>
        ) : (
          <div className="history-list">
            {history.map((run) => (
              <button
                className="history-row"
                key={run.id}
                onClick={() => openRun(run)}
              >
                <span
                  className={`history-result ${
                    run.result.test_result === "PASS"
                      ? "history-pass"
                      : "history-fail"
                  }`}
                >
                  {run.result.test_result}
                </span>
                <span className="history-item">
                  <strong>
                    {run.result.item_name} · {run.result.sku}
                  </strong>
                  <small>
                    {run.result.barcode ?? "no barcode"} ·{" "}
                    {formatLane(run.result.expected_lane)}
                  </small>
                </span>
                <span className="history-time">{run.saved_at}</span>
              </button>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}