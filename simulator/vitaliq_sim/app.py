"""Assembles the simulator: one process, three surfaces.

    /console   operator panel          (changes the watch)
    /watch     the watch's own screen  (shows what the watch holds)
    /link/v1   the phone's link        (collects what the watch holds)

One process rather than three because a presentation has enough that can go wrong. The
separation that matters is the one in ``device.py``: the console and the phone share no code
path, only the device between them.
"""

from __future__ import annotations

import socket
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse

from . import ai, console, link
from .device import WatchDevice

WEB = Path(__file__).parent / "web"

# The approved artwork lives once, in the app's own asset folder, and the watch screen borrows
# it from there rather than keeping a second copy that could drift out of sync.
MASCOT = Path(__file__).parent.parent.parent / "assets" / "mascot" / "transparent"
MASCOT_POSES = {"calm", "resting", "working", "patient", "apologetic", "attentive", "pleased"}


def local_addresses() -> list[str]:
    """IPv4 addresses this machine can be reached on, best effort.

    The phone needs one of these, and reading it off the console beats asking someone to run
    ``ipconfig`` while a room waits.
    """
    found: list[str] = []
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            address = info[4][0]
            if address not in found and not address.startswith("127."):
                found.append(address)
    except OSError:
        pass
    if not found:
        # Opening a UDP socket to a public address reveals the preferred route's local end
        # without sending anything.
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            probe.connect(("8.8.8.8", 80))
            found.append(probe.getsockname()[0])
        except OSError:
            pass
        finally:
            probe.close()
    return found


def create_app() -> FastAPI:
    app = FastAPI(
        title="VITALIQ device simulator",
        version="1.0.0",
        description="Drives a simulated wearable that the VITALIQ app pairs with over the local network.",
    )
    ai.load_env_file(Path(__file__).parent.parent / ".env")  # simulator/.env, gitignored
    app.state.watch = WatchDevice()

    # The phone's bundle is served from a different origin, and on Expo web that means a
    # preflight. Open on purpose: this process only ever holds generated readings, and the
    # link still requires a paired token for anything measured.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type"],
    )

    app.include_router(link.router)
    app.include_router(ai.router)
    app.include_router(console.router)

    @app.get("/", include_in_schema=False)
    def root() -> RedirectResponse:
        return RedirectResponse("/console")

    @app.get("/console", include_in_schema=False)
    def console_page() -> FileResponse:
        return FileResponse(WEB / "console.html")

    @app.get("/watch", include_in_schema=False)
    def watch_page() -> FileResponse:
        return FileResponse(WEB / "watch.html")

    @app.get("/rig.css", include_in_schema=False)
    def stylesheet() -> FileResponse:
        return FileResponse(WEB / "rig.css", media_type="text/css")

    @app.get("/mascot/{pose}.png", include_in_schema=False)
    def mascot_asset(pose: str) -> FileResponse:
        # Only the known poses, never an arbitrary path under the asset folder.
        if pose not in MASCOT_POSES:
            raise HTTPException(status_code=404)
        return FileResponse(MASCOT / f"mascot-{pose}.png", media_type="image/png")

    @app.get("/mascot/props/{pose}.png", include_in_schema=False)
    def mascot_props(pose: str) -> FileResponse:
        # The marks that tell poses apart at watch size: Attentive's "!", Resting's "zzz", etc.
        if pose not in MASCOT_POSES:
            raise HTTPException(status_code=404)
        return FileResponse(MASCOT / "props" / f"mascot-{pose}-props.png", media_type="image/png")

    @app.get("/watch/v1/state", tags=["watch"])
    def watch_state(request: Request) -> dict[str, Any]:
        """What the watch draws on its own screen. No token: this is the device's own display."""
        watch: WatchDevice = request.app.state.watch
        return {"status": watch.status_payload(), "face": watch.face_payload()}

    @app.get("/healthz", include_in_schema=False)
    def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/addresses", include_in_schema=False)
    def addresses() -> dict[str, list[str]]:
        return {"addresses": local_addresses()}

    return app


app = create_app()
