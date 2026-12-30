"""Physical conveyor model. Only this module knows which fault is present."""

import math

BELT_SPEED_METRES_PER_SECOND = 1.5

POSITIONS = {
    "START": {"x": -2.0, "z": 5.2},
    "PE_INFEED": {"x": -1.3, "z": 5.2},
    "PE_SCANNER": {"x": 0.8, "z": 5.2},
    "PE_DIVERT": {"x": 6.4, "z": 5.2},
    "PE_LANE_A": {"x": 8.2, "z": 4.3},
    "PE_LANE_B": {"x": 8.2, "z": 6.1},
}
# Where the tote stops on a motor failure or jam, and where it ends up if a
# gate fails to move it off the main belt.
STALL_POSITION = {"x": 3.6, "z": 5.2}
OVERSHOOT_POSITION = {"x": 7.4, "z": 5.2}

FAULTS = (
    None,
    "no_read",
    "unknown_suffix",
    "photoeye_stuck",
    "motor_failure",
    "jam",
    "diverter_stuck",
)

MOTORS = ("M_INFEED", "M_MAIN", "M_LANE_A", "M_LANE_B")
GATES = ("DIVERT_A", "DIVERT_B")

NORMAL_CURRENT_AMPS = 2.1
JAM_CURRENT_AMPS = 6.8


def travel_time(start, end):
    distance = math.hypot(end["x"] - start["x"], end["z"] - start["z"])
    return distance / BELT_SPEED_METRES_PER_SECOND


class Plant:
    def __init__(self, env, barcode, fault=None):
        if fault not in FAULTS:
            raise ValueError(f"Unknown fault: {fault}")
        self.env = env
        self.fault = fault
        if fault == "unknown_suffix":
            barcode = barcode[:-1] + "X"
        self.label = barcode
        self.position = POSITIONS["START"].copy()
        self.inputs = {
            "PE_INFEED": False,
            "PE_SCANNER": False,
            "PE_DIVERT": fault == "photoeye_stuck",
            "PE_LANE_A": False,
            "PE_LANE_B": False,
            "E_STOP_OK": True,
        }
        self.outputs = {name: False for name in MOTORS + GATES}
        self.feedback = {f"{name}_RUNNING": False for name in MOTORS}
        self.feedback.update({f"{name}_EXTENDED": False for name in GATES})
        self.feedback["M_MAIN_CURRENT_A"] = 0.0

    def command(self, output, value):
        """Apply a controller output; feedback reflects what really happens."""
        self.outputs[output] = value
        if output in GATES:
            stuck = self.fault == "diverter_stuck"
            self.feedback[f"{output}_EXTENDED"] = value and not stuck
            return
        failed = output == "M_MAIN" and self.fault == "motor_failure"
        self.feedback[f"{output}_RUNNING"] = value and not failed
        if output == "M_MAIN":
            running = self.feedback["M_MAIN_RUNNING"]
            self.feedback["M_MAIN_CURRENT_A"] = NORMAL_CURRENT_AMPS if running else 0.0

    def read_barcode(self):
        return None if self.fault == "no_read" else self.label

    def move_to(self, sensor, timeout):
        """Carry the tote towards a sensor. Returns True if it arrives."""
        target = POSITIONS[sensor]
        stopped_at = None

        if sensor == "PE_DIVERT" and self.fault in ("motor_failure", "jam"):
            stopped_at = STALL_POSITION
        elif sensor.startswith("PE_LANE") and self.fault == "diverter_stuck":
            stopped_at = OVERSHOOT_POSITION

        if stopped_at:
            yield self.env.timeout(timeout)
            self.position = stopped_at.copy()
            if self.fault == "jam":
                self.feedback["M_MAIN_CURRENT_A"] = JAM_CURRENT_AMPS
            if sensor.startswith("PE_LANE"):
                self.inputs["PE_DIVERT"] = False
            return False

        yield self.env.timeout(travel_time(self.position, target))
        self.position = target.copy()
        self.inputs[sensor] = True
        return True

    def leave(self, sensor):
        if not (sensor == "PE_DIVERT" and self.fault == "photoeye_stuck"):
            self.inputs[sensor] = False
