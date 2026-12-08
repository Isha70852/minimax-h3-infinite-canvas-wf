"""Per-node tela options (no imports from the compilers, so specs can embed it)."""
from typing import Literal
from pydantic import BaseModel, Field

TelaAccel = Literal['auto', 'none', 'pika', 'turbo8', 'lightx2v', 't8']


class TelaOptions(BaseModel):
    model: str = Field(default='', max_length=500, description='Empty: the tela INT4 default for the mode.')
    accel: TelaAccel = Field(default='auto', description='auto: Pika for Ref2VA, the official 8-step LoRA for text/first-last frame.')
    accel_strength: float = Field(default=1, ge=-20, le=20, allow_inf_nan=False)
    steps: int | None = Field(default=None, ge=1, le=200)
    cfg: float | None = Field(default=None, ge=0, le=30, allow_inf_nan=False)
    sampler: str = Field(default='', max_length=40, pattern=r'^[a-z0-9_]*$')
    shift: str = Field(default='', max_length=20, pattern=r'^([0-9.]+(/[0-9.]+)?)?$')
    spark: bool = True
    audio: Literal['auto', 'generate', 'forced', 'none'] = 'auto'
