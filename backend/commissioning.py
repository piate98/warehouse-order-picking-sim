import random

import simpy

from backend.controller import Controller
from backend.plant import Plant

ITEM_TYPES = [
    {"sku": "BRG", "name": "Bearing 6204"},
    {"sku": "SNS", "name": "Photoelectric sensor"},
    {"sku": "MTR", "name": "Conveyor motor"},
    {"sku": "CBL", "name": "Motor cable"},
]

# scenario -> (label shown to the user, fault injected into the plant)
SCENARIOS = {
    "normal": ("Normal random barcode route", None),
    "no_read": ("Barcode no-read", "no_read"),
    "unknown_suffix": ("Unknown barcode suffix", "unknown_suffix"),
    "blocked_photoeye": ("Blocked divert photoeye", "photoeye_stuck"),
    "motor_fault": ("Main conveyor motor fault", "motor_failure"),
    "jam": ("Conveyor jam", "jam"),
    "diverter_stuck": ("Stuck divert gate", "diverter_stuck"),
}


def run_normal_route_test(scenario="normal"):
    if scenario not in SCENARIOS:
        scenario = "normal"
    test_name, fault = SCENARIOS[scenario]

    product = random.choice(ITEM_TYPES)
    barcode = (
        f"{product['sku']}-{random.randint(1000, 9999)}{random.choice('AB')}"
    )
    tote_id = f"TOTE-{random.randint(1000, 9999)}"

    env = simpy.Environment()
    plant = Plant(env, barcode, fault)
    events = []

    def record(controller, event_type, message, **details):
        events.append(
            {
                "time_seconds": round(env.now, 2),
                "type": event_type,
                "message": message,
                "tote_id": tote_id,
                "item_name": product["name"],
                "sku": product["sku"],
                "barcode": controller.barcode,
                "controller_state": controller.state,
                "position": plant.position.copy(),
                "inputs": plant.inputs.copy(),
                "outputs": plant.outputs.copy(),
                "feedback": plant.feedback.copy(),
                **details,
            }
        )

    controller = Controller(env, plant, record)
    env.process(controller.run())
    env.run()

    destination = controller.destination
    scanned = controller.barcode

    if destination:
        route_reason = f"suffix {scanned[-1]} → {destination}"
    elif scanned:
        route_reason = f"suffix {scanned[-1]} did not match A or B"
    else:
        route_reason = "no barcode data"

    return {
        "test_name": test_name,
        "scenario": scenario,
        "tote_id": tote_id,
        "item_name": product["name"],
        "sku": product["sku"],
        "barcode": scanned,
        "expected_lane": destination,
        "actual_lane": controller.actual_lane,
        "route_reason": route_reason,
        "alarm": controller.alarm,
        "test_result": "PASS" if controller.state == "COMPLETE" else "FAIL",
        "duration_seconds": round(env.now, 2),
        "final_outputs": plant.outputs.copy(),
        "events": events,
    }
