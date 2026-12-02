# VITALIQ demo script: demo flow

2 minutes. The demo follows one fixed order, where each step plays one take on the band
and shows one thing the app does. Every step builds on the one before:

```
set up → learn the normal → tell a one-off from a pattern → spot a pattern → connect several signals
       → handle missing data → show the way back → state the limits
```

The points to land: **personal baselines, several measurements changing together, evidence behind
every explanation, analysis on the phone**, and an app that keeps one bad day apart from a real pattern.

---

## What changed since the last script

- **Demo flow (new):** `localhost:8900/demo`, and the console's **Take** panel, play the six takes in
  the order above. Click a step, or press → / Page Down (a presentation clicker works), and it plays
  on the band. In the console, the step shows a short line to say and its key terms. The six raw
  takes are still there, folded under "All six takes, outside the flow".
- **Log tab:** Today / Last 7 days / Last month, plus a date button for one day or a range. A single
  day is a timeline ("Above/Below your normal of …"). A range shows averages with "N days away from
  your normal". The old chips and filters are gone.
- **Metrics:** tapping a tile opens a chart sheet: today's steps and heart rate, history bars against
  the usual line and range, skin temperature bars, sleep stages.
- **Profile:** first-run setup asks for name, age, weight and height, stored on the phone only.
- **Mascot moods:** slumps for illness-like readings, waves for high steps, rests for short sleep.
  The Health tab mirrors the band's Today face.
- **Still true:** Connect shows the real band row, and the rig refuses to start if port 8900 is taken.

---

## Part A: The night before

```bash
pip install -r simulator/requirements.txt
python simulator/check_scenarios.py      # 6 scenarios checked, 0 problem(s)
python simulator/smoke_test.py           # includes the demo-flow checks
node scripts/test-integration.mjs
python simulator/run.py                  # then, in a second terminal:
node scripts/test-demo-flow.mjs          # each step, through the app's own code: what the phone will show
npx expo run:android                     # or: npx eas-cli build --profile development --platform android
```

Use USB: `.env` uses `http://127.0.0.1:8900`, which the phone reaches only through `adb reverse`.
Rehearse the flow twice, once with notes on (`/demo?notes`).

## Part B: On stage (3 minutes before)

```bash
python simulator/run.py
adb reverse tcp:8900 tcp:8900
adb reverse tcp:8081 tcp:8081
npx expo start --dev-client
```

- **Projector:** `localhost:8900/demo` on the left (it includes the watch), and the phone mirrored
  with scrcpy on the right.
- **Your laptop:** `/console`. Its Take panel shows the line to say for each step and follows the
  projector.
- **Phone:** pair under You → VITALIQ Band with the console's code, then play step 1 and check the live
  strip says "Collected".

---

## Part C: The 2-minute demo

Pair the phone **before** you go on (step 1 is not in the 2-minute run). On the demo page, turn on
**2-minute run** (or open `/demo?quick`): Next then goes 2 → 3 → 4 → 5 → 6 → Close.

| # | Step | Take on the band | On the phone | Say |
|---|---|---|---|---|
| 2 | **Learn the user's normal** | Ordinary week | Health: one card, "No changes found" | "Resting heart rate 55, every day. VITALIQ compares this user only with their own last 21 days. Nothing moved, so the app says: no changes found." |
| 3 | **Tell a one-off from a pattern** | One late night | Health: "Sleep length: lower than usual" → info button: "Once only" | "One short night: 5 h 45 against a normal of 7 h 08. The app shows it, but marks it Once only: 1 day out of 3, and nothing else moved. A bad night, not a pattern." |
| 4 | **Spot a pattern building** | Exam week | Health: "3 readings changed on the same days" | "Now three days in a row: HRV 50 down to 34, sleep under 6 hours, fewer steps. Same days, same direction, so the app joins them into one pattern." |
| 5 | **Connect several signals, with evidence** | Illness onset | Health: "5 readings changed on the same days" → tap → Read the research | "Two days: temperature up 1.1 °C, breathing 14.4 to 16.3, heart rate 55 to 64, HRV 50 to 33, fewer steps. Five together is a signal. It shows the evidence, never a diagnosis." |
| 6 | **Handle missing data honestly** | Illness onset, off the wrist | Health: "not on a wrist, so it is not recording" | "Band off the wrist: the app says it is not recording. No readings, and no fake zeros that would skew the normal." |
| → | **Close** | | | "Your own normal, a bad day kept apart from a real pattern, evidence behind every finding, all on the phone." |

**Options to try** (Health tab, above the findings) are a few everyday habits written by Gemini
through the rig and checked by the app's wording rules. They change a little between runs and
need internet, so don't read them out. If they're showing, point at them once, on step 4 or 5:
"and a few everyday options to try, checked so they never give medical advice." If they're
missing, skip it: the findings don't depend on them.

About 20 seconds per step, plus 10 for the close. If you run over, skip the info button in step 3,
not the step: steps 3 and 4 side by side are what show a bad day is not treated as a pattern.

### If you have more time

| # | Step | Take on the band | On the phone | Say |
|---|---|---|---|---|
| 1 | **Pair the band and set up** | Ordinary week | Welcome → profile; You → Connect | "One pairing code. From then on, 21 days of readings become this user's own normal." |
| 7 | **Show the way back** | Returning to normal | Health: "3 readings changed", now the healthy way; Metrics → Sleep | "Before: heart rate 63, HRV 34. Now back to 55 and 50. Recovery, in their own numbers." |
| 8 | **State the limits** | Hard training block | Health | "Heart rate 63 and HRV 34 look like illness, but steps are 11,000 and temperature is unchanged. It says what changed, not why." |

Longer explanations for each step are in the demo page's speaker notes (press N), for judge
questions. The numbers are fixed: the rig has no randomness, and
`python simulator/check_scenarios.py` fails if any of them drifts.

---

## Key terms

| Term | In one line | Step |
|---|---|---|
| Personal baseline | The user's normal: the median of their own last 21 days. | 1, 2, 7 |
| On the phone | Analysis runs on the phone. The profile never leaves it. | 1 |
| MAD | Median absolute deviation: how much the readings usually vary day to day. | 2 |
| Persistence | The same direction on at least 2 of the last 3 days. One day is not a pattern. | 3 |
| Co-occurrence | Two or more readings flagged on the same day. Stronger than any one alone. | 4, 5 |
| Modified Z-score | How far a day is from the normal, in units of the usual spread. Flagged at 3.5 or more. | 4 |
| Evidence | Every explanation lists its limitations and the research it leans on. | 5 |
| Safety check | Wording that diagnoses, names a cause or gives orders is blocked. | 5 |
| Missing data | Hours the band was not worn are left out, never filled with zeros. | 6 |
| Provenance | Where a reading came from. Only wearable readings can form a baseline. | 6 |
| What, not why | Readings show what changed. They cannot tell the reason, so the app doesn't guess. | 8 |

---

## Part D: Backup plans

- **The link fails:** Health → data-source selector → Engine demonstration. Steps 2–5 still work on
  the phone. Keep following the flow on the demo page.
- **The live strip says "Not collected yet":** pull to refresh on the phone. If it stays, run
  `adb reverse tcp:8900 tcp:8900` again.
- **"Port 8900 is already in use":** stop the old simulator (Ctrl+C), or run
  `python simulator/run.py --port 8901` and update `.env`.
- **The wrong step is on the band:** click the step in the list. It plays it again.
- **Log says "No readings on this day":** the band wasn't worn, or the phone hasn't collected yet.
  Replay a worn step and pull to refresh.
- **No "Options to try" on Health:** they need the internet and `simulator/.env`'s Gemini key.
  The app hides the section rather than showing an error. Nothing else changes, so carry on.
- **Same result every run:** the rig has no randomness, so the numbers in the script are the numbers on the phone.

## Likely judge questions

- **Is this real data?** It's generated. It's labelled as coming from a wearable and goes through the
  same code as Health Connect data.
- **How accurate is it?** The thresholds are prototype statistics, not medical cut-offs, and they
  haven't been validated over the long term yet.
- **Does it detect illness?** No. It shows when several of the user's own readings move together for
  more than one day. Step 8 shows why it doesn't guess the cause.
- **What about privacy?** Analysis happens on the phone. The profile is stored on the phone only, and
  results are kept in memory.
- **Doesn't it flag every bad night?** It shows the night, marked "Once only". A pattern needs the
  same change on 2 of 3 days, or several readings changing together (steps 3 and 4).
