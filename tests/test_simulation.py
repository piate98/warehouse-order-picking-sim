import unittest

from backend.simulation import run_simulation


class SimulationTests(unittest.TestCase):
    def test_active_pickers_have_unique_ids(self):
        for capacity in (1, 2, 3, 5, 20):
            busy = {}
            result = run_simulation(capacity)
            for event in result["events"]:
                if event["type"] == "picker_started":
                    picker = event["picker_id"]
                    self.assertNotIn(picker, busy)
                    self.assertLessEqual(picker, capacity)
                    busy[picker] = event["order_id"]
                elif event["type"] == "tote_inducted":
                    busy = {
                        key: order
                        for key, order in busy.items()
                        if order != event["order_id"]
                    }
            self.assertEqual(result["completed_orders"], 10)


if __name__ == "__main__":
    unittest.main()
