"""Walks the whole chain in one process: console -> watch -> phone.

    python simulator/smoke_test.py

It asserts the separation the rig is built around, not just that the routes answer:

- an unpaired phone is refused the readings
- a wrong pairing code is refused, and repeated wrong codes lock pairing
- a console change raises the revision, and the phone sees it on the next pull
- a phone that is already current gets "nothing new" instead of 175 readings
- taking the watch off stops readings reaching the phone at all
- each scenario's readings arrive with the provenance the app's engine requires
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from fastapi.testclient import TestClient  # noqa: E402

from vitaliq_sim import ai  # noqa: E402
from vitaliq_sim.app import create_app  # noqa: E402
from vitaliq_sim.scenarios import SCENARIOS  # noqa: E402

failures: list[str] = []


def check(label: str, condition: bool, detail: str = "") -> None:
    if condition:
        print(f"  ok    {label}")
    else:
        print(f"  FAIL  {label}  {detail}")
        failures.append(label)


def main() -> int:
    app = create_app()
    client = TestClient(app)
    code = app.state.watch.pairing_code

    print("\ndiscovery and pairing")
    hello = client.get("/link/v1/hello")
    check("hello answers without a token", hello.status_code == 200, str(hello.status_code))
    check("hello names the device", hello.json()["model"] == "VQ-B2", hello.text[:80])
    check(
        "hello leaks no readings",
        not any(k in hello.json() for k in ("readings", "today", "battery")),
        str(sorted(hello.json())),
    )

    unpaired = client.get("/link/v1/sync")
    check("unpaired phone refused", unpaired.status_code == 401, str(unpaired.status_code))

    wrong = client.post("/link/v1/pair", json={"code": "000000", "label": "Attacker"})
    check("wrong code refused", wrong.status_code == 403, str(wrong.status_code))

    paired = client.post("/link/v1/pair", json={"code": code, "label": "Pixel 8"})
    check("correct code pairs", paired.status_code == 201, paired.text[:120])
    token = paired.json()["token"]
    auth = {"Authorization": f"Bearer {token}"}
    check("token is long enough to not be guessed", len(token) >= 32, str(len(token)))

    print("\ncollecting readings")
    first = client.get("/link/v1/sync", params={"since": 0}, headers=auth).json()
    check("first pull brings readings", first["changed"] and len(first["readings"]) > 100, str(len(first.get("readings", []))))
    revision = first["revision"]

    again = client.get("/link/v1/sync", params={"since": revision}, headers=auth).json()
    check("a current phone gets nothing new", again["changed"] is False, str(again))

    print("\nconsole drives the watch")
    before = client.get("/console/v1/state").json()["status"]["revision"]
    client.post("/console/v1/scenario", json={"id": "illness-onset"})
    after = client.get("/console/v1/state").json()["status"]["revision"]
    check("a scenario change raises the revision", after > before, f"{before} -> {after}")

    pulled = client.get("/link/v1/sync", params={"since": revision}, headers=auth).json()
    check("the phone sees the change", pulled["changed"] and pulled["revision"] == after, str(pulled["revision"]))

    temps = [r["value"] for r in pulled["readings"] if r["metric"] == "skinTemperature"]
    check("illness raises skin temperature on recent days", temps[-1] > temps[0], f"{temps[0]} -> {temps[-1]}")

    print("\nprovenance the engine requires")
    sample = pulled["readings"][0]
    check("readings are wearable", sample["provenance"] == "wearable", sample["provenance"])
    check("a device is named", sample["device"]["model"] == "VQ-B2", str(sample["device"]))
    check("recorded automatically", sample["recordingMethod"] == 2, str(sample["recordingMethod"]))
    check("a local offset travels with it", sample["zoneOffsetSeconds"] == 8 * 3600, str(sample["zoneOffsetSeconds"]))
    check(
        "heart rate stays descriptive",
        all(r["value"] is None for r in pulled["readings"] if r["metric"] == "heartRate"),
        "a heart-rate record carried a daily value",
    )
    check("daily step totals travel too", len(pulled["dailySteps"]) == 25, str(len(pulled["dailySteps"])))

    print("\nthe watch has to be worn")
    client.post("/console/v1/worn", json={"worn": False})
    off = client.get("/link/v1/sync", params={"since": 0}, headers=auth).json()
    check("an unworn watch sends no readings", off["readings"] == [], str(len(off["readings"])))
    check("and says it is off the wrist", off["device"]["worn"] is False, str(off["device"]["worn"]))
    client.post("/console/v1/worn", json={"worn": True})

    print("\nheld values")
    client.post("/console/v1/metric", json={"metric": "restingHeartRate", "value": 71})
    held = client.get("/link/v1/sync", params={"since": 0}, headers=auth).json()
    rhr = [r["value"] for r in held["readings"] if r["metric"] == "restingHeartRate"]
    check("a held value reaches the phone", rhr[-1] == 71, str(rhr[-1]))
    check("the baseline days are left alone", rhr[0] != 71, str(rhr[0]))
    bad = client.post("/console/v1/metric", json={"metric": "nonsense", "value": 1})
    check("an unknown metric is refused", bad.status_code == 400, str(bad.status_code))
    client.post("/console/v1/release")

    print("\nevery scenario reaches the phone")
    for scenario in SCENARIOS:
        client.post("/console/v1/scenario", json={"id": scenario.id})
        payload = client.get("/link/v1/sync", params={"since": 0}, headers=auth).json()
        metrics = {r["metric"] for r in payload["readings"]}
        check(f"{scenario.id} carries all seven record types", len(metrics) == 7, str(sorted(metrics)))

    print("\ndemo flow")
    check("demo flow page is served", client.get("/demo").status_code == 200)
    check("the old story link still lands", client.get("/story", follow_redirects=False).status_code in (302, 307))
    flow = client.get("/console/v1/demo").json()
    check("demo flow lists its steps", len(flow["steps"]) >= 6, str(len(flow["steps"])))
    check("demo flow says its readings are generated", "generated" in flow["notice"], flow["notice"])
    takes_in_order = [s["take"]["id"] for s in flow["steps"]]
    check("every take appears in the flow", {s.id for s in SCENARIOS} <= set(takes_in_order), str(takes_in_order))
    for step in flow["steps"]:
        played = client.post("/console/v1/demo/play", json={"id": step["id"]}).json()
        status = played["state"]["status"]
        check(
            f"step {step['id']} sets its take and wrist",
            played["state"]["scenarioId"] == step["take"]["id"] and status["worn"] == step["worn"],
            f"{played['state']['scenarioId']} worn={status['worn']}",
        )
        sync = client.get("/link/v1/sync", params={"since": 0}, headers=auth).json()
        check(
            f"step {step['id']} reaches the phone only while worn",
            bool(sync.get("readings")) == step["worn"],
            f"{len(sync.get('readings') or [])} readings",
        )
    check("demo flow remembers the step", client.get("/console/v1/demo").json()["current"] == flow["steps"][-1]["id"])
    check(
        "every step has a short script and defined key terms",
        all(s["short"] and s["terms"] and all(t in flow["terms"] for t in s["terms"]) for s in flow["steps"]),
    )
    check(
        "the console shows which step is playing",
        client.get("/console/v1/state").json()["demoStep"] == flow["steps"][-1]["id"],
    )
    client.post("/console/v1/scenario", json={"id": "ordinary"})
    check("a raw take leaves the flow", client.get("/console/v1/state").json()["demoStep"] is None)
    unknown = client.post("/console/v1/demo/play", json={"id": "nonsense"})
    check("unknown step refused", unknown.status_code == 400, str(unknown.status_code))

    print("\nai options (no network)")
    # A real answer for the Illness onset step: five restated findings, then the two options.
    restated = [
        {"title": name, "body": f"{name} was different on 2 of the last 3 days.", "metrics": [name]}
        for name in ("Resting heart rate", "Heart rate variability", "Respiratory rate", "Skin temperature", "Daily steps")
    ]
    options = [
        {"title": "Rest and recovery", "body": "Try a quiet wind-down routine tonight.", "metrics": []},
        {"title": "Gentle movement", "body": "Aim for a short walk when you feel ready.", "metrics": []},
    ]
    kept = ai._clean_items({"items": restated + options})
    check(
        "options listed after restated findings still reach the phone",
        [k["title"] for k in kept] == ["Rest and recovery", "Gentle movement"],
        str([k["title"] for k in kept]),
    )

    print("\npairing lockout")
    app.state.watch.unpair_all()
    for _ in range(7):
        client.post("/link/v1/pair", json={"code": "111111", "label": "Attacker"})
    locked = client.post("/link/v1/pair", json={"code": "111111", "label": "Attacker"})
    check("repeated wrong codes lock pairing", locked.status_code == 429, str(locked.status_code))

    print("\nthe watch screen")
    screen = client.get("/watch/v1/state").json()
    check("the watch draws from its own state", "face" in screen and "status" in screen, str(sorted(screen)))
    check("the watch screen needs no token", screen["status"]["model"] == "VQ-B2", str(screen["status"]["model"]))


    print()
    if failures:
        print(f"{len(failures)} check(s) failed:")
        for label in failures:
            print(f"  - {label}")
        return 1
    print("All checks passed. The chain is console -> watch -> phone.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
