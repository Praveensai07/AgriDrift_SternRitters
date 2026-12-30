"""Pydantic v2 request and response schemas for AgriDrift AI FastAPI backend."""

from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class PredictionRequest(BaseModel):
    wind_speed: float = Field(..., ge=-5.0, le=30.0, description="Wind speed in m/s (allows test injection beyond 15 m/s).")
    wind_direction: float = Field(..., ge=0.0, le=360.0, description="Meteorological bearing FROM which wind blows (deg).")
    drone_height: float = Field(..., gt=0.0, le=20.0, description="Altitude above crop canopy reference plane (m).")
    drone_speed: float = Field(..., ge=0.0, le=20.0, description="Drone forward ground speed (m/s).")
    humidity: float = Field(..., ge=0.0, le=100.0, description="Ambient relative humidity (%).")
    nozzle_type: str = Field(default="flat_fan_11002", description="Nozzle catalog ID.")
    crop_type: str = Field(default="paddy", description="Crop type ID.")
    growth_stage: Literal["vegetative", "flowering", "maturity"] = Field(default="flowering")


class SafetyConfigInput(BaseModel):
    wind_warning_ms: float = Field(default=5.0, ge=0.0, le=25.0)
    wind_cutoff_ms: float = Field(default=8.0, ge=0.5, le=25.0)
    pressure_min_bar: Optional[float] = Field(default=None, ge=0.1, le=10.0)
    pressure_max_bar: Optional[float] = Field(default=None, ge=0.5, le=15.0)
    angle_min_deg: float = Field(default=0.0, ge=0.0, le=45.0)
    angle_max_deg: Optional[float] = Field(default=None, ge=5.0, le=60.0)
    max_drone_height_m: float = Field(default=8.0, gt=0.0, le=20.0)


class SafetyCheckRequest(BaseModel):
    wind_speed: float
    wind_direction: float
    drone_height: float
    drone_speed: float
    humidity: float
    spray_angle: float
    spray_pressure: float
    nozzle_type: str = "flat_fan_11002"
    safety_config: Optional[SafetyConfigInput] = None


class SimulationConfigRequest(BaseModel):
    wind_speed: float = Field(default=3.0, ge=0.0, le=15.0)
    wind_direction: float = Field(default=90.0, ge=0.0, le=360.0)
    drone_height: float = Field(default=3.0, ge=1.0, le=10.0)
    drone_speed: float = Field(default=3.5, ge=0.5, le=8.0)
    humidity: float = Field(default=60.0, ge=10.0, le=100.0)
    nozzle_type: str = Field(default="flat_fan_11002")
    crop_type: str = Field(default="paddy")
    growth_stage: Literal["vegetative", "flowering", "maturity"] = Field(default="flowering")
    mode: Literal["agridrift_ai", "conventional"] = Field(default="agridrift_ai")
    particle_count: int = Field(default=1800, ge=200, le=6000)
    sim_speed: float = Field(default=1.0, ge=0.25, le=3.0)
    safety_config: Optional[SafetyConfigInput] = None


class CompareRequest(BaseModel):
    wind_speed: float = Field(..., ge=0.0, le=15.0)
    wind_direction: float = Field(..., ge=0.0, le=360.0)
    drone_height: float = Field(..., ge=1.0, le=10.0)
    drone_speed: float = Field(..., ge=0.5, le=8.0)
    humidity: float = Field(..., ge=0.0, le=100.0)
    nozzle_type: str = Field(default="flat_fan_11002")
    crop_type: str = Field(default="paddy")
    growth_stage: Literal["vegetative", "flowering", "maturity"] = Field(default="flowering")
    n_particles: int = Field(default=3500, ge=500, le=10000)
    seed: int = Field(default=42, ge=0, le=999999)
    manual_angle_deg: Optional[float] = Field(default=None, ge=0.0, le=45.0)
    manual_pressure_bar: Optional[float] = Field(default=None, ge=0.5, le=10.0)
