"""Starts the simulation rig.

    python simulator/run.py

Binds to every interface by default, because the phone has to reach it from the Wi-Fi. That
also means anyone on the same network can open the console, so it prints the addresses it is
reachable on rather than hiding them: on a conference network, know what you have exposed.
Nothing in this process holds a real person's readings.
"""

from __future__ import annotations

import argparse
import socket
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import uvicorn  # noqa: E402

from vitaliq_sim.app import create_app, local_addresses  # noqa: E402

DEFAULT_PORT = 8900


def port_free(host: str, port: int) -> bool:
    """True when nothing else is listening on ``host:port``. No SO_REUSEADDR, so a live listener fails the bind."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        try:
            probe.bind((host, port))
        except OSError:
            return False
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="VITALIQ device simulator")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument(
        "--host",
        default="0.0.0.0",  # noqa: S104 - the phone is on another device by definition
        help="Interface to bind. Use 127.0.0.1 to keep the rig off the network.",
    )
    parser.add_argument("--reload", action="store_true", help="Reload on file changes while developing.")
    args = parser.parse_args()

    # Check the port before printing a pairing code: a banner followed by a bind error reads as
    # if the rig started, when the phone is in fact still talking to whatever holds the port.
    if not port_free(args.host, args.port):
        print()
        print(f"  Port {args.port} is already in use, most likely by a simulator that is still running.")
        print("  Stop it (Ctrl+C in its window), or find it with:")
        if sys.platform == "win32":
            print(f"    Get-NetTCPConnection -LocalPort {args.port} -State Listen | Select OwningProcess")
        else:
            print(f"    lsof -i :{args.port}")
        print(f"  Or run this one on another port:  python simulator/run.py --port {args.port + 1}")
        print("  (the phone's EXPO_PUBLIC_VITALIQ_WATCH_LINK_URL must use the same port)")
        print()
        return 1

    app = create_app()
    code = app.state.watch.pairing_code

    print()
    print("  VITALIQ simulation rig")
    print("  " + "-" * 52)
    for address in local_addresses() or ["127.0.0.1"]:
        print(f"  console   http://{address}:{args.port}/console")
        print(f"  watch     http://{address}:{args.port}/watch")
        print(f"  phone     EXPO_PUBLIC_VITALIQ_WATCH_LINK_URL=http://{address}:{args.port}")
    print()
    print(f"  pairing code for the phone:  {code}")
    print()
    if args.host == "0.0.0.0":  # noqa: S104
        print("  Reachable by anyone on this network. Use --host 127.0.0.1 to keep it local.")
        print()

    uvicorn.run(
        "vitaliq_sim.app:app" if args.reload else app,
        host=args.host,
        port=args.port,
        reload=args.reload,
        log_level="warning",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
