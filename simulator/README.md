# VITALIQ simulation rig

Drives a simulated VITALIQ Band that the phone pairs with over the local network, so the whole
product can be shown working without waiting three weeks for a real wrist to produce a baseline.

```
  console  ──▶  watch  ──▶  phone
  (you)         (the band)   (the VITALIQ app)
```

The console never talks to the phone. It changes what the **watch** holds; the phone collects
from the watch over the link, exactly as it would from a real paired device. Close the console
mid-presentation and the watch keeps serving the last readings it was given. Take the watch off
the wrist and the phone stops receiving readings while the console carries on pushing.

## Start it

```bash
pip install -r simulator/requirements.txt
python simulator/run.py
```

It prints the addresses it is reachable on and the six-digit pairing code:

```
  console   http://192.168.1.24:8900/console
  watch     http://192.168.1.24:8900/watch
  phone     EXPO_PUBLIC_VITALIQ_WATCH_LINK_URL=http://192.168.1.24:8900

  pairing code for the phone:  418203
```

Put that `EXPO_PUBLIC_VITALIQ_WATCH_LINK_URL` line in the project's `.env`, restart the Expo
dev server (Expo inlines the value at build time), then in the app open **You → VITALIQ Band**
and type the code.

With the variable unset, the device transport is not in the build at all: no screen offers
pairing, and the app reads Health Connect as it normally would.

## On stage

Put the console and the watch page side by side on the projector, phone on the camera.

| Step | Where | What the room sees |
|---|---|---|
| Pick **Illness onset** | console | Four channels leave the range; the watch's Pattern face fills in |
| Watch **Link traffic** | console | `console` writes, then `phone` collects revision *n* |
| Phone refreshes | phone | Five readings moved together, with the engine's own wording |
| Drag **Skin temperature** | console | Value moves on the watch, then on the phone |
| Press **Worn → Off the wrist** | console | Watch says it is not measuring; the phone stops getting readings |
| Pick **One late night** | console | Sleep leaves the range on one day; the app marks it *Once only* and links nothing to it |

That last row is the one worth rehearsing. It is the scenario that shows the app is not just
turning everything into a pattern: one bad night is shown as what it is, once only, and
does not meet the persistence rule or the co-occurrence rule.

## Demo flow

Open `http://<rig>:8900/demo` (the console's **Take** panel runs the same flow). It plays the
six takes in the order the app's features build on each other, so the demo has a pattern
instead of a random pick of scenarios:

| Step | Take on the band | What the app shows |
|---|---|---|
| 1. Pair the band and set up *(optional)* | Ordinary week | Profile on the phone, pairing with one code |
| 2. Learn the user's normal | Ordinary week | A personal 21-day baseline; nothing changed, nothing said |
| 3. Tell a one-off from a pattern | One late night | One day out of range is shown, marked Once only, not a pattern |
| 4. Spot a pattern building | Exam week | Readings down together for three days; a rise under the threshold is shown, not flagged |
| 5. Connect several signals, with evidence | Illness onset | Five readings together, with evidence and no diagnosis |
| 6. Handle missing data honestly | Illness onset, off the wrist | Missing data stays missing |
| 7. Show the way back *(optional)* | Returning to normal | Readings returning to the personal range |
| 8. State the limits *(optional)* | Hard training block | What changed, not why |

Each step shows one factual line about what the take simulates, **Without / With VITALIQ**,
where to look on the phone, and the key terms it introduces. The speaker notes are about the
app, not a story.

- **2-minute run** (button, or `/demo?quick`) makes next and previous skip the optional steps,
  so the flow is 2 → 3 → 4 → 5 → 6 → close. Pair the phone before going on stage.
- **Right arrow / Page Down** plays the next step on the band (presentation clickers send
  Page Down). **Left / Page Up** goes back. **N** shows speaker notes (a short line, a full line,
  and what the engine should report); `/demo?notes` opens with them on. Keep notes off on the
  projector.
- A step only picks a take and sets the wrist and the charger, as **one** revision, so the
  phone collects it once. It never writes readings of its own: every finding is still the
  engine scoring the take.
- In the console, clicking a step plays it and shows its short line and key terms under the
  list. The six raw takes are folded under "All six takes, outside the flow".
- The current step is kept by the rig, so a second window (your laptop, the projector)
  follows the first. `/story`, the page's first name, redirects here.
- The watch is embedded on the right with a live strip: what the band plays, worn or not,
  revision, and whether the phone has collected it.

## The six takes

| Take | What the app should report |
|---|---|
| Ordinary week | No findings. Everything inside the personal range. |
| One late night | Sleep flagged on one day only, marked Once only — no repeated deviation, no pattern. |
| Hard training block | Resting heart rate up, HRV down, three days. Steps far above normal. |
| Illness onset | Five readings move together on two days, sleep untouched. |
| Exam week | HRV down with short sleep. Resting heart rate rises but stays under the threshold. |
| Returning to normal | Sleep, resting heart rate and HRV all move back towards the range. |

Hard training and illness onset move the same two readings in the same directions. What
separates them is steps and sleep — which is the honest limit of what the readings can show,
and worth saying out loud when presenting.

## Why the numbers are built the way they are

The app's engine scores a reading against the person's own 21-day baseline:

```
flagged when   |0.6745 × (value − median) / MAD| ≥ 3.5
repeated when  the same direction appears on ≥ 2 of the 3 evaluation days
co-occurring   when ≥ 2 metrics are flagged on the same local date
```

So a take does not say "resting heart rate 64". It states a **strength** in multiples of the
threshold, and `physiology.py` works the value out from the baseline it just generated. Strength
1.4 is always flagged; 0.65 never is. Exam week relies on this: its resting heart rate has to
move visibly on the chart and stay unflagged.

Jitter comes from fixed cycles, never `random()`, so a take produces the same readings every
run. A demonstration that differs between the rehearsal and the stage is worse than none.

```bash
python simulator/check_scenarios.py   # each take still produces what it claims
python simulator/smoke_test.py        # the whole chain, including what must be refused
```

## What the phone does with the readings

Nothing special. `src/watch/to-read-report.ts` assembles them into the same `HealthReadReport`
a Health Connect read produces, and they go through `analyzeReadReport` and `interpret`
untouched. Every baseline, deviation and sentence on the phone is computed by the same code
that runs on real records — which is the point. If the rig could shortcut the engine, it would
be demonstrating the rig rather than the product.

The readings are marked `wearable`, because a watch is what produced them, and that is what
makes them eligible for a baseline at all. The engine refuses `synthetic` provenance by design.

## Exposure

`run.py` binds to every interface, because the phone is on another device. Anyone on the same
network can therefore open the console and the watch page — on a conference network, assume
they will. The readings are generated, so there is nothing of anyone's to leak, but:

- The link needs a token for anything measured; the token comes from the six-digit code.
- Six wrong codes pauses pairing for two minutes, so the code cannot be walked through.
- `--host 127.0.0.1` keeps the whole rig off the network when you only need the console.

It speaks plain HTTP, which is right for a rig that has to work on hackathon Wi-Fi with no
certificate and wrong for anything carrying a real person's readings. Nothing here ever holds
real readings.

## Files

| File | What it is |
|---|---|
| `vitaliq_sim/physiology.py` | Generates readings shaped to be *scored* by the app's engine |
| `vitaliq_sim/scenarios.py` | The six takes, written as what the app should conclude |
| `vitaliq_sim/demo.py` | Demo flow: the takes in the order the features build |
| `vitaliq_sim/device.py` | The watch: readings, battery, wrist, revisions, pairing |
| `vitaliq_sim/link.py` | The phone-facing link — the only surface the app may reach |
| `vitaliq_sim/console.py` | The operator-facing API |
| `vitaliq_sim/web/console.html` | The panel |
| `vitaliq_sim/web/watch.html` | The watch's own screen |
| `vitaliq_sim/web/demo.html` | Demo flow, for the projector |
| `vitaliq_sim/web/rig.css` | Every colour, font and dimension both pages use |

## AI explanations (optional)

The rig can also answer for the app's Insights screen: plain-language cards, a few
everyday-habit options and the Ask VitaliQ chat, written by Gemini from the findings the app
already shows. It exists so the demonstration works with no account and no backend.

```
  phone  --(paired token)-->  rig /ai/v1/{insights,recommendations,chat}  -->  Gemini
```

- Put the key in `simulator/.env` (gitignored): `VITALIQ_GEMINI_API_KEY=...`. It stays on this
  machine. Never put it in the app's `.env`: anything prefixed `EXPO_PUBLIC_` ships in the APK.
- Optional: `VITALIQ_AI_MODEL` (default `gemini-3.5-flash-lite`).
- Only a phone that has paired with the watch can call it. Requests are capped in size and
  limited to 20 a minute per phone. Each route has fixed instructions; the app cannot send its
  own prompt.
- The app checks every answer with the same wording rules as its built-in text and drops
  anything that diagnoses, names causes, instructs or claims certainty. If the rig, the key or
  the network fails, the app shows exactly what it showed before.
- Without `simulator/.env` the routes answer `503 ai_not_configured` and nothing else changes.
- Restart the rig after adding the key. Generated data only: this is not approved for a real
  person's readings, and the app does not use it for Health Connect.
