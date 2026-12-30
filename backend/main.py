import os
from typing import Literal

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from backend.commissioning import run_normal_route_test
from backend.simulation import run_simulation


app = FastAPI(title="Warehouse Order Picking Simulator")

app.add_middleware(
    CORSMiddleware,
    # Comma-separated list, e.g. CORS_ORIGINS=https://example.org
    allow_origins=os.getenv(
        "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class CommissioningRequest(BaseModel):
    scenario: Literal[
        "normal",
        "no_read",
        "unknown_suffix",
        "blocked_photoeye",
        "motor_fault",
        "jam",
        "diverter_stuck",
    ] = "normal"


class SimulationRequest(BaseModel):
    picker_capacity: int = Field(default=1, ge=1)


@app.get("/api/health")
def health():
    return {"status": "online"}


@app.post("/api/commissioning/run")
def run_commissioning(payload: CommissioningRequest):
    return run_normal_route_test(scenario=payload.scenario)


@app.post("/api/simulation/run")
def run_warehouse_simulation(payload: SimulationRequest):
    return run_simulation(picker_capacity=payload.picker_capacity)