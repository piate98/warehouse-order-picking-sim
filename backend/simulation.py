import math

import simpy


WALKING_SPEED_METRES_PER_MINUTE = 60
METRES_PER_SCENE_UNIT = 4
PICK_TIME_MINUTES_PER_ITEM = 0.5
CONVEYOR_TRAVEL_MINUTES = 1.2
SORT_TIME_MINUTES_PER_TOTE = 0.5

PACK_POSITION = {"x": -3.2, "z": 5.2}

PICK_FACES = {
    "bearing": {
        "location": "A-01",
        "position": {"x": -3.0, "z": 1.5},
    },
    "sensor": {
        "location": "B-01",
        "position": {"x": 3.0, "z": -2.1},
    },
    "motor": {
        "location": "B-02",
        "position": {"x": 3.0, "z": 0.0},
    },
}

INITIAL_INVENTORY = {
    "bearing": 10,
    "sensor": 10,
    "motor": 10,
}


def create_orders():
    products = ["bearing", "sensor", "motor"]
    orders = []

    for number in range(1, 11):
        first_product = products[(number - 1) % len(products)]
        second_product = products[number % len(products)]

        orders.append(
            {
                "id": f"ORD-{number:03d}",
                "arrival_minute": (number - 1) * 0.5,
                "items": [first_product, second_product],
            }
        )

    return orders


def run_simulation(picker_capacity=1):
    env = simpy.Environment()
    pickers = simpy.Resource(env, capacity=picker_capacity)
    sorter = simpy.Resource(env, capacity=1)

    inventory = INITIAL_INVENTORY.copy()
    events = []
    completed_orders = []
    busy_picker_ids = set()

    def record(event_type, order_id, message, **details):
        events.append(
            {
                "time": round(env.now, 3),
                "type": event_type,
                "order_id": order_id,
                "message": message,
                **details,
            }
        )

    def travel_time(start, end):
        distance_in_scene_units = math.hypot(
            end["x"] - start["x"],
            end["z"] - start["z"],
        )
        distance_in_metres = distance_in_scene_units * METRES_PER_SCENE_UNIT
        return distance_in_metres / WALKING_SPEED_METRES_PER_MINUTE

    def process_order(order):
        order_id = order["id"]
        arrival_time = order["arrival_minute"]

        yield env.timeout(arrival_time)
        record("order_released", order_id, f"{order_id} released")

        with pickers.request() as request:
            yield request
            picker_id = 1
            while picker_id in busy_picker_ids:
                picker_id += 1
            busy_picker_ids.add(picker_id)
            current_position = PACK_POSITION.copy()

            record(
                "picker_started",
                order_id,
                f"Picker {picker_id} starts {order_id}",
                picker_id=picker_id,
                position=current_position,
            )

            for sku in order["items"]:
                pick_face = PICK_FACES[sku]
                target_position = pick_face["position"]
                duration = travel_time(current_position, target_position)

                record(
                    "picker_moving",
                    order_id,
                    f"Picker {picker_id} walks to {pick_face['location']}",
                    picker_id=picker_id,
                    from_position=current_position,
                    to_position=target_position,
                    duration_minutes=round(duration, 3),
                )

                yield env.timeout(duration)
                current_position = target_position.copy()

                if inventory[sku] < 1:
                    record(
                        "stockout",
                        order_id,
                        f"No stock available for {sku}",
                        sku=sku,
                        picker_id=picker_id,
                        position=current_position,
                    )
                    busy_picker_ids.discard(picker_id)
                    return

                inventory[sku] -= 1
                yield env.timeout(PICK_TIME_MINUTES_PER_ITEM)

                record(
                    "item_picked",
                    order_id,
                    f"Picked 1 x {sku}",
                    sku=sku,
                    location=pick_face["location"],
                    picker_id=picker_id,
                    position=current_position,
                    stock_remaining=inventory[sku],
                )

            duration = travel_time(current_position, PACK_POSITION)

            record(
                "picker_returning",
                order_id,
                f"Picker {picker_id} returns to pack",
                picker_id=picker_id,
                from_position=current_position,
                to_position=PACK_POSITION,
                duration_minutes=round(duration, 3),
            )

            yield env.timeout(duration)
            busy_picker_ids.discard(picker_id)

        record("tote_inducted", order_id, f"{order_id} tote enters conveyor")

        yield env.timeout(CONVEYOR_TRAVEL_MINUTES)
        record("tote_at_sorter", order_id, f"{order_id} tote reaches sorter")

        with sorter.request() as request:
            yield request
            record("sorter_started", order_id, f"Sorter starts {order_id}")
            yield env.timeout(SORT_TIME_MINUTES_PER_TOTE)

        completed_orders.append(
            {
                "id": order_id,
                "cycle_time": env.now - arrival_time,
                "completion_time": env.now,
            }
        )
        record("order_completed", order_id, f"{order_id} completed")

    for order in create_orders():
        env.process(process_order(order))

    env.run()

    average_cycle_time = (
        sum(order["cycle_time"] for order in completed_orders)
        / len(completed_orders)
        if completed_orders
        else 0
    )

    elapsed_time = (
        max(order["completion_time"] for order in completed_orders)
        if completed_orders
        else 0
    )

    throughput = (
        len(completed_orders) / elapsed_time * 60
        if elapsed_time > 0
        else 0
    )

    return {
        "picker_capacity": picker_capacity,
        "completed_orders": len(completed_orders),
        "average_cycle_time_minutes": round(average_cycle_time, 2),
        "throughput_orders_per_hour": round(throughput, 1),
        "remaining_inventory": inventory,
        "events": events,
    }