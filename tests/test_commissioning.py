import inspect
import unittest

from backend import controller
from backend.commissioning import SCENARIOS, run_normal_route_test


def run(scenario):
    result = run_normal_route_test(scenario)
    return result, result["events"][-1]


class CommissioningTests(unittest.TestCase):
    def test_every_scenario_ends_with_outputs_off(self):
        for scenario in SCENARIOS:
            with self.subTest(scenario):
                result, _ = run(scenario)
                self.assertFalse(any(result["final_outputs"].values()))

    def test_normal_run_passes_without_alarm(self):
        for _ in range(30):
            result, _ = run("normal")
            self.assertEqual(result["test_result"], "PASS")
            self.assertIsNone(result["alarm"])
            self.assertEqual(result["actual_lane"], result["expected_lane"])

    def test_every_fault_raises_an_alarm(self):
        for scenario in SCENARIOS:
            if scenario == "normal":
                continue
            with self.subTest(scenario):
                result, last = run(scenario)
                self.assertEqual(result["test_result"], "FAIL")
                self.assertEqual(last["type"], "alarm")
                self.assertIsNone(result["actual_lane"])

    def test_controller_cannot_see_the_fault(self):
        self.assertNotIn(".fault", inspect.getsource(controller))

    def test_no_read_and_unknown_suffix_differ_only_in_evidence(self):
        no_read, _ = run("no_read")
        unknown, _ = run("unknown_suffix")
        self.assertEqual(no_read["alarm"], unknown["alarm"])
        self.assertIsNone(no_read["barcode"])
        self.assertTrue(unknown["barcode"].endswith("X"))

    def test_motor_failure_and_jam_differ_only_in_evidence(self):
        motor, motor_last = run("motor_fault")
        jam, jam_last = run("jam")
        self.assertEqual(motor["alarm"], jam["alarm"])
        self.assertTrue(motor_last["outputs"]["M_MAIN"])
        self.assertFalse(motor_last["feedback"]["M_MAIN_RUNNING"])
        self.assertEqual(motor_last["feedback"]["M_MAIN_CURRENT_A"], 0.0)
        self.assertTrue(jam_last["feedback"]["M_MAIN_RUNNING"])
        self.assertGreater(jam_last["feedback"]["M_MAIN_CURRENT_A"], 5)

    def test_stuck_photoeye_is_on_before_the_tote_arrives(self):
        result, _ = run("blocked_photoeye")
        self.assertTrue(result["events"][0]["inputs"]["PE_DIVERT"])
        self.assertEqual(result["alarm"]["code"], "UNEXPECTED_SIGNAL")

    def test_stuck_gate_is_commanded_but_not_extended(self):
        result, last = run("diverter_stuck")
        letter = result["expected_lane"][-1]
        self.assertTrue(last["outputs"][f"DIVERT_{letter}"])
        self.assertFalse(last["feedback"][f"DIVERT_{letter}_EXTENDED"])


if __name__ == "__main__":
    unittest.main()
