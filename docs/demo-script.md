# VITALIQ demo script: demo flow

About 6 minutes. The demo follows one fixed order, where each step plays one take on the band
and shows one thing the app does. Every step builds on the one before:

```
set up → learn the normal → ignore a one-off → spot a pattern → connect several signals
       → handle missing data → show the way back → state the limits
```

The points to land: **personal baselines, several measurements changing together, evidence behind
every explanation, analysis on the phone**, and an app that stays quiet when nothing real changed.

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

## Part C: The flow

| # | Step | Take on the band | On the phone | Say |
|---|---|---|---|---|
| 1 | **Pair the band and set up** | Ordinary week | Welcome → profile; You → Connect | "The band sends seven kinds of readings on its own: heart rate, resting heart rate, HRV, breathing rate, skin temperature, sleep and steps. VITALIQ already holds 21 days of them, and those 21 days become this user's personal normal. The user typed a profile and one pairing code, nothing else." |
| 2 | **Learn the user's normal** | Ordinary week | Health; Metrics → Resting heart rate | "This user's normal resting heart rate is 55 bpm, and a day only counts as unusual if it is about 5 bpm away, because that's how much this person normally varies. The last three days are all at 55, and every other reading is on its normal too. Nothing changed, so the app says nothing." |
| 3 | **Ignore a one-off** *(rehearse)* | One late night | Health; Log → Pick a date → yesterday | "Last night the user slept 5 h 45 min. Their normal is 7 h 08 min, so that night is clearly out of range, and the Log marks it. But it happened on 1 of the last 3 days, and a finding needs 2. So no alert: one bad night isn't a pattern, and an app that alerts on every bad night gets ignored." |
| 4 | **Spot a pattern building** | Exam week | Health; Metrics → HRV; Log → Last 7 days | "Three days in a row: sleep down to 5 h 55 min, HRV down from 50 to 34 ms, steps down from 8,200 to about 6,200. All three moved the same way on the same days, so VITALIQ shows them together as one pattern. Resting heart rate went from 55 to 58. You can see it on the chart, but it's inside this person's usual swing of about 5 bpm, so it isn't flagged." |
| 5 | **Connect several signals, with evidence** | Illness onset | Health; Insights → card → Evidence; Ask VitaliQ | "On the last two days, four readings moved at once: skin temperature up 1.1 °C, breathing rate from 14.4 to 16.3 per minute, resting heart rate from 55 to 64, HRV down from 50 to 33. Steps dropped too. Any one alone could be noise; four together, two days running, is worth showing. The evidence screen says what changed, what it can't tell, and the research behind it. It never says the user is sick." |
| 6 | **Handle missing data honestly** | Illness onset, off the wrist | You → Connect; Log → Today | "The band is on the charger, so it measures nothing. The phone says 'off your wrist', and the Log shows no readings for those hours. Nothing is filled with zeros: a fake zero-step day would drag this person's normal down and cause false findings later." |
| 7 | **Show the way back** | Returning to normal | Health; Log → Last month; Metrics → Sleep | "Compare with the strained weeks before: resting heart rate was around 63 and is back at 55. HRV was around 34 and is back at 50. Sleep was under 6 hours and is back to 7 h 08 min. The app marks these against those strained weeks, so the user sees the recovery in their own numbers instead of guessing." |
| 8 | *(optional)* **State the limits** | Hard training block | Health | "Hard training: resting heart rate 63 and HRV 34, almost the same as step 5. What's different: steps up to about 11,000, and skin temperature unchanged. The heart readings alone can't tell training from illness, so the app reports what changed and leaves the reason to the user." |
| → | **Close** | | | "Everything you saw came from one rule set: compare each reading with this person's own last 21 days, speak only when several readings move together for more than one day, show the evidence, and keep it all on the phone. Not a medical device: a clearer view of data the user already has." |

**Short on time:** skip step 8, and the Metrics part of step 2. Keep step 3: it's the proof that
the app doesn't flag everything.

### What the room should see at each step

1. **Set up:** a profile stored on the phone only; the band row reads "Sending 7 of 7 record types ·
   battery · last collected".
2. **Normal:** every metric within range, no findings, the mascot calm. The Metrics sheet shows the
   usual line and range.
3. **One-off:** no finding. In the Log for yesterday, only Time asleep reads "Below your normal of …".
4. **Pattern:** HRV, sleep and steps below normal; the mascot resting. Resting heart rate moves on
   the chart without being flagged. Log → Last 7 days shows "N days away from your normal".
5. **Several signals:** skin temperature, respiratory rate, resting heart rate and HRV flagged on the
   same days; the mascot slumps. Evidence shows the explanation, limitations and references, and
   Ask VitaliQ answers from the findings.
6. **Missing data:** the Connect row ends with "off your wrist"; the Log invents nothing.
7. **Way back:** resting heart rate below, HRV and sleep above the strained weeks' normal; the
   mascot is calm again.
8. **Limits:** resting heart rate up and HRV down as in step 5, but steps far above normal and skin
   temperature unchanged; the mascot waves.

### Short version (one breath per step)

The console's Take panel shows these under the step list.

1. Seven kinds of readings, 21 days of them: that's this user's normal. Setup was a profile and one code.
2. Normal resting heart rate is 55; a day counts only if it's about 5 bpm away. Last 3 days: 55. No findings.
3. Slept 5 h 45 m against a normal of 7 h 08 m, on 1 of 3 days. A finding needs 2, so no alert.
4. 3 days running: sleep 5 h 55 m, HRV 50 to 34, steps 8,200 to 6,200. Resting heart rate 55 to 58 stays inside its usual swing.
5. 2 days running: skin temperature +1.1 °C, breathing 14.4 to 16.3, resting heart rate 55 to 64, HRV 50 to 33. Shown with evidence, no diagnosis.
6. Band on the charger: no readings, no zeros. A fake zero-step day would pull the normal down.
7. Strained weeks before: resting heart rate 63, HRV 34, sleep 5 h 50 m. Now 55, 50 and 7 h 08 m.
8. Resting heart rate 63, HRV 34, like illness. But steps 11,000 and skin temperature unchanged. What changed, not why.

These numbers are fixed: the rig has no randomness, and `python simulator/check_scenarios.py`
fails if any of them drifts.

**Live-link moment (optional, after step 5):** in the console, drag **Skin temperature**. The value
moves on the watch, then on the phone. Say "Live link, measured end to end", then press **Release held
values**.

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
- **Why not alert on every change?** Step 3: one-off alerts would come every week, and users would
  stop trusting them.
