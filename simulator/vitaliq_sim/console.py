"""The operator surface. Drives the watch; cannot reach the phone.

Everything here writes to the :class:`~vitaliq_sim.device.WatchDevice` and returns the whole
console state, so the panel never has to guess what changed. One read per action keeps the
panel and the watch from disagreeing, which matters when both are projected side by side.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Body, HTTPException, Request, status

from . import physiology as phys
from . import demo
from .device import WatchDevice
from .scenarios import SCENARIOS

router = APIRouter(prefix="/console/v1", tags=["console"])


def _device(request: Request) -> WatchDevice:
    return request.app.state.watch


def _payload(request: Request) -> dict[str, Any]:
    """The watch's console state plus the demo-flow step playing, if the flow is in charge."""
    return {**_device(request).console_payload(), "demoStep": request.app.state.demo_step}


@router.get("/scenarios")
def list_scenarios() -> dict[str, Any]:
    return {
        "scenarios": [
            {"id": s.id, "label": s.label, "expect": s.expect, "touches": sorted(s.effects)}
            for s in SCENARIOS
        ]
    }


@router.get("/state")
def state(request: Request) -> dict[str, Any]:
    return _payload(request)


@router.post("/scenario")
def set_scenario(request: Request, body: Annotated[dict[str, Any], Body()]) -> dict[str, Any]:
    watch = _device(request)
    watch.set_scenario(str(body.get("id", "")))
    request.app.state.demo_step = None  # a raw take steps outside the flow
    return _payload(request)


@router.post("/metric")
def set_metric(request: Request, body: Annotated[dict[str, Any], Body()]) -> dict[str, Any]:
    """Hold one metric at a value the operator dialled in, or release it back to the scenario."""
    watch = _device(request)
    metric = str(body.get("metric", ""))
    if metric not in phys.METRICS or metric == "heartRate":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "unknown_metric")
    raw = body.get("value")
    try:
        value = None if raw is None else float(raw)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "value_format") from exc
    watch.set_override(metric, value)
    return _payload(request)


@router.post("/release")
def release(request: Request) -> dict[str, Any]:
    watch = _device(request)
    watch.clear_overrides()
    return _payload(request)


@router.post("/worn")
def set_worn(request: Request, body: Annotated[dict[str, Any], Body()]) -> dict[str, Any]:
    watch = _device(request)
    watch.set_worn(bool(body.get("worn", True)))
    return _payload(request)


@router.post("/battery")
def set_battery(request: Request, body: Annotated[dict[str, Any], Body()]) -> dict[str, Any]:
    watch = _device(request)
    try:
        percent = int(body.get("percent", 0))
    except (TypeError, ValueError) as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "percent_format") from exc
    watch.set_battery(percent)
    return _payload(request)


@router.post("/charging")
def set_charging(request: Request, body: Annotated[dict[str, Any], Body()]) -> dict[str, Any]:
    watch = _device(request)
    watch.set_charging(bool(body.get("charging", False)))
    return _payload(request)


@router.post("/push")
def push(request: Request) -> dict[str, Any]:
    """Write the current readings to the watch and let the phone collect them."""
    watch = _device(request)
    watch.push()
    return _payload(request)


@router.post("/reset")
def reset(request: Request) -> dict[str, Any]:
    watch = _device(request)
    watch.reset()
    request.app.state.demo_step = demo.FLOW[0].id  # the ordinary week is step 1
    return _payload(request)


@router.post("/unpair")
def unpair(request: Request) -> dict[str, Any]:
    """Drop every paired phone and issue a new code, for rehearsing the pairing step."""
    watch = _device(request)
    watch.unpair_all()
    return _payload(request)


@router.get("/demo")
def demo_state(request: Request) -> dict[str, Any]:
    return demo.payload(request.app.state.demo_step)


@router.post("/demo/play")
def demo_play(request: Request, body: Annotated[dict[str, Any], Body()]) -> dict[str, Any]:
    """Play one demo-flow step on the watch. Kept on the server so every open page agrees."""
    step = demo.BY_STEP.get(str(body.get("id", "")))
    if step is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "unknown_step")
    watch = _device(request)
    watch.play_step(step.scenario_id, worn=step.worn, charging=step.charging, title=step.title)
    request.app.state.demo_step = step.id
    return {"current": step.id, "state": _payload(request)}
