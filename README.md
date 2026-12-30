# Conveyor & Sorter Test Cell

A simulated conveyor cell for studying how people diagnose faults. A SimPy
plant holds the fault, a controller sees only signals and raises generic alarms,
and a React/three.js front end replays each run with its signals.

The repository also contains an order picking simulation
(`POST /api/simulation/run`) that the front end does not use.

## Run

Backend (Python 3.12), from the project root:

    python3.12 -m venv .venv
    source .venv/bin/activate
    pip install -r requirements.txt
    uvicorn backend.main:app --reload

Frontend, in a second terminal:

    cd frontend
    npm install
    npm run dev

Open http://localhost:5173.

## Test

    python -m unittest discover -s tests -t .
    cd frontend && npm run lint && npm run build

## Configuration

| Variable | Used by | Default |
| --- | --- | --- |
| `VITE_API_URL` | frontend build | `http://127.0.0.1:8000` |
| `CORS_ORIGINS` | backend, comma-separated | the two local dev origins |

## Layout

| File | Role |
| --- | --- |
| `backend/plant.py` | physical model and injected faults |
| `backend/controller.py` | control logic and alarms |
| `backend/commissioning.py` | runs one scenario and returns its events |
| `backend/simulation.py` | order picking simulation |

## Status

Scenarios are still chosen by the user. Hidden-fault trials, the two study
interfaces and response logging are not built yet.

## Deploy

`render.yaml` defines a free backend service and a free static site on Render.
The backend sleeps after 15 minutes without traffic, and the next request takes
about a minute while it wakes.

1. Push the repository to GitHub.
2. In Render, choose New > Blueprint and connect the repository.
3. Set `CORS_ORIGINS` to the site's URL and `VITE_API_URL` to the API's URL.
4. Redeploy the site after changing `VITE_API_URL`, which is read at build time.
