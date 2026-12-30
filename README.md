# Conveyor & Sorter Test Cell

This project is a simulation of a warehouse conveyor that sorts totes into two
lanes. A tote enters at the infeed, passes a barcode scanner and reaches a divert
gate, which sends it to Lane A or Lane B depending on its barcode. The whole run
is replayed in 3D in the browser.

The project is about what happens when something goes wrong. A barcode may be
unreadable, a sensor may stay blocked, a motor may fail, the belt may jam or the
gate may stick. The controller cannot see which of these has happened. Like a
real control system, it only has its sensor signals and the feedback from the
equipment, and it raises an alarm when they are not what it expects.

The alarm says what was observed, not what caused it. A failed motor and a
jammed belt both show up as a tote that never arrives, and only the motor
feedback and current tell them apart. Working out the cause means reading the
signals alongside the replay, which makes the simulation a small testbed for how
people diagnose faults in automated systems.

It is built with Python, SimPy and FastAPI for the simulation, and React and
three.js for the interface.

**Live demo:** https://conveyor-web.onrender.com (the first request after a quiet
period can take about a minute)
