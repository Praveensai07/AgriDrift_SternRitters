"""In-memory server-side simulation state (non-persistent hackathon demo store)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Dict
from safety.validation import SafetyConfig


DEFAULT_CONFIG: Dict = {
    "wind_speed": 3.0,
    "wind_direction": 90.0,
    "drone_height": 3.0,
    "drone_speed": 3.5,
    "humidity": 60.0,
    "nozzle_type": "flat_fan_11002",
    "crop_type": "paddy",
    "growth_stage": "flowering",
    "mode": "agridrift_ai",
    "particle_count": 1800,
    "sim_speed": 1.0,
}


class SimulationStateStore:
    def __init__(self):
        self.config: Dict = dict(DEFAULT_CONFIG)
        self.safety_config: SafetyConfig = SafetyConfig()
        self.last_updated_utc: str = datetime.now(timezone.utc).isoformat()
        self.run_count: int = 0

    def update(self, new_config: Dict, safety_cfg: SafetyConfig | None = None) -> Dict:
        self.config.update(new_config)
        if safety_cfg is not None:
            self.safety_config = safety_cfg
        self.last_updated_utc = datetime.now(timezone.utc).isoformat()
        self.run_count += 1
        return self.snapshot()

    def reset(self) -> Dict:
        self.config = dict(DEFAULT_CONFIG)
        self.safety_config = SafetyConfig()
        self.last_updated_utc = datetime.now(timezone.utc).isoformat()
        self.run_count = 0
        return self.snapshot()

    def snapshot(self) -> Dict:
        return {
            "config": dict(self.config),
            "safety_config": self.safety_config.to_dict(),
            "last_updated_utc": self.last_updated_utc,
            "run_count": self.run_count,
        }
