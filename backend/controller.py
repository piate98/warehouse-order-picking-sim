"""Conveyor controller. It sees signals only, never the injected fault."""

from backend.plant import GATES, MOTORS, POSITIONS, travel_time

DIVERT_ACTUATION_SECONDS = 0.5
TIMEOUT_FACTOR = 1.5


def lane_from_barcode(barcode):
    if not barcode:
        return None
    suffix = barcode.strip().upper()[-1:]
    return {"A": "LANE_A", "B": "LANE_B"}.get(suffix)


class Controller:
    def __init__(self, env, plant, record):
        self.env = env
        self.plant = plant
        self._record = record
        self.state = "IDLE"
        self.alarm = None
        self.barcode = None
        self.destination = None
        self.actual_lane = None

    def record(self, event_type, message, **details):
        self._record(self, event_type, message, **details)

    def set_output(self, output, value, message, event_type="motor_changed"):
        self.plant.command(output, value)
        key = "motor" if output in MOTORS else "actuator"
        self.record(event_type, message, value=value, **{key: output})

    def raise_alarm(self, code, message, **details):
        """Log the signals as they were, then switch every output off."""
        self.state = "FAULT"
        self.alarm = {"code": code, "message": message}
        self.record("alarm", message, alarm_code=code, **details)
        for output in MOTORS + GATES:
            self.plant.command(output, False)

    def transport(self, sensor, description):
        """Wait for the tote at a sensor, alarming if it takes too long."""
        expected = travel_time(self.plant.position, POSITIONS[sensor])
        arrived = yield self.env.process(
            self.plant.move_to(sensor, expected * TIMEOUT_FACTOR)
        )
        if not arrived:
            self.raise_alarm(
                "NO_ARRIVAL", f"Tote did not arrive at {description}", sensor=sensor
            )
        return arrived

    def sensor_changed(self, sensor, message, **details):
        self.record(
            "sensor_changed",
            message,
            sensor=sensor,
            value=self.plant.inputs[sensor],
            **details,
        )

    def run(self):
        self.state = "INFEED"
        self.set_output("M_INFEED", True, "Infeed conveyor motor started")
        if not (yield from self.transport("PE_INFEED", "the infeed")):
            return
        self.sensor_changed("PE_INFEED", "Infeed photoeye detected the item")

        yield self.env.timeout(0.2)
        self.plant.leave("PE_INFEED")
        self.plant.command("M_INFEED", False)
        self.plant.command("M_MAIN", True)
        self.record("zone_transfer", "Item transferred to the main conveyor")

        if not (yield from self.transport("PE_SCANNER", "the scanner")):
            return
        self.state = "SCANNING"
        self.sensor_changed("PE_SCANNER", "Barcode scanner detected the item")

        yield self.env.timeout(0.2)
        self.barcode = self.plant.read_barcode()
        self.destination = lane_from_barcode(self.barcode)
        if self.destination is None:
            if self.barcode:
                self.record(
                    "barcode_read",
                    f"Scanned {self.barcode}",
                    sensor="PE_SCANNER",
                    destination=None,
                )
            self.raise_alarm(
                "NO_ROUTE", "Tote could not be routed", sensor="PE_SCANNER"
            )
            return
        self.record(
            "barcode_read",
            f"Scanned {self.barcode}; suffix selects {self.destination}",
            sensor="PE_SCANNER",
            destination=self.destination,
        )

        self.plant.leave("PE_SCANNER")
        self.sensor_changed("PE_SCANNER", "Scanner photoeye cleared")

        if self.plant.inputs["PE_DIVERT"]:
            self.raise_alarm(
                "UNEXPECTED_SIGNAL",
                "Sensor state does not match the tote position",
                sensor="PE_DIVERT",
            )
            return

        self.state = "MOVING"
        if not (yield from self.transport("PE_DIVERT", "the divert")):
            return
        self.plant.command("M_MAIN", False)
        self.state = "DIVERTING"
        self.sensor_changed("PE_DIVERT", "Item reached the divert position")

        letter = self.destination[-1]
        gate, motor = f"DIVERT_{letter}", f"M_LANE_{letter}"
        sensor = f"PE_LANE_{letter}"
        lane = f"Lane {letter}"

        self.set_output(
            gate, True, f"Divert gate for {lane} commanded out", "actuator_changed"
        )
        yield self.env.timeout(DIVERT_ACTUATION_SECONDS)
        self.set_output(motor, True, f"Conveyor for {lane} started")

        if not (yield from self.transport(sensor, lane)):
            return
        self.plant.leave("PE_DIVERT")
        self.actual_lane = self.destination
        self.sensor_changed(sensor, f"{lane} photoeye confirmed the item")

        self.set_output(motor, False, f"Conveyor for {lane} stopped")
        self.set_output(
            gate, False, f"Divert gate for {lane} retracted", "actuator_changed"
        )
        self.state = "COMPLETE"
        self.record("test_completed", f"Item reached {lane}", result="PASS")
