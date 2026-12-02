# VITALIQ

**Turning wearable health data into personalized intelligence.**

![Expo SDK 58](https://img.shields.io/badge/Expo_SDK-58-000020)
![React Native 0.88.1](https://img.shields.io/badge/React_Native-0.88.1-087ea4)
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Android Health Connect](https://img.shields.io/badge/Android-Health_Connect-3ddc84)

VITALIQ is a wearable-first personal health intelligence app. It reads the health data people already collect with their wearables, learns what is typical for each person, and explains when several measurements change together, with scientific context and explicit limits.

Repository: [github.com/chorvs-art/vitaliqapp](https://github.com/chorvs-art/vitaliqapp)

> **VITALIQ is a prototype. It is not a medical device and does not diagnose conditions.** See [Privacy, safety and limitations](#privacy-safety-and-limitations).

---

## Contents

- [Overview](#overview)
- [Key features](#key-features)
- [Supported health metrics](#supported-health-metrics)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Testing](#testing)
- [Privacy, safety and limitations](#privacy-safety-and-limitations)
- [Project status and roadmap](#project-status-and-roadmap)
- [Companion watch application](#companion-watch-application)
- [Screenshots](#screenshots)
- [License](#license)

---

## Overview

Wearables record a lot: heart rate, HRV, sleep, temperature, steps. Most apps show those numbers back as charts and generic ranges. That leaves people with data spread across devices and apps, few explanations, and no sense of whether a value is unusual *for them*.

VITALIQ is built for college and university students first, and more broadly for young professionals and other wearable users. It focuses on interpreting measurements people already have rather than collecting more:

- **Zero-input tracking.** Available measurements are read from Android Health Connect once the person grants access. Nothing has to be typed in.
- **Personalized baselines.** Each measurement is compared with that person's own recent history, not a population chart.
- **Multi-metric intelligence.** The app looks for changes from the baseline, whether they hold over several days, and whether several measurements change on the same dates. A single unusual reading is often noise; several readings shifting together is more informative.
- **Evidence-grounded interpretation.** Findings are explained in plain language, with curated published research about how each measurement behaves and a clear statement of what the data cannot show.

It also addresses a less visible problem: consumer wearable measurements vary in accuracy. VITALIQ keeps track of where each record came from, never fills in missing data, and says when a source or measurement is uncertain.

## Key features

### Health Connect integration (Android)

- Read-only access to seven record types, requested only when the user presses a button. The app never writes health data.
- Partial permission grants are supported. Only granted record types are queried; the rest are reported as unavailable.
- Records from the last 30 days are read with pagination (up to 10 pages of 1,000 records per type).
- Records are normalized into one internal shape that keeps value, unit, timestamps, UTC offset, origin app, device and recording method.
- **Provenance** is classified as `synthetic`, `manual`, `wearable` or `unknown`. Records from the Health Connect Toolbox (`androidx.health.connect.client.devtool`) are classified as synthetic. Data is marked wearable only when its metadata says a wearable device recorded it; anything else stays unknown.
- Missing measurements stay missing. They are never converted to zero or interpolated.
- Daily step totals come from Health Connect's own aggregation per local calendar day, not from adding raw step records.

### Personalized health intelligence (on-device)

A deterministic statistics engine in `src/health/intelligence/`. All parameters are in `config.ts`:

| Parameter | Value |
|---|---|
| Baseline window | 21 completed local calendar days |
| Evaluation window | the 3 most recent completed days (today is never evaluated) |
| Minimum history | 14 distinct days with a valid observation inside the baseline window |
| Central tendency | median |
| Variability | median absolute deviation (MAD) |
| Deviation score | modified Z-score: 0.6745 × (value − median) / MAD |
| Flag threshold | \|modified Z\| ≥ 3.5 |
| Persistence | same-direction deviation on at least 2 of the 3 evaluation days |
| Co-occurrence | at least 2 distinct metrics deviating on the same local date |

- Readings are grouped by the local date given by each record's own UTC offset, falling back to the phone's time zone when a record has none.
- Each source and device forms its own stream; streams are never merged into one baseline.
- If there is not enough history, no baseline is produced (`insufficient_data`). If MAD is zero, the baseline is reported as `unscorable_baseline` rather than dividing by zero.
- Synthetic records are excluded from personal analysis. Manual entries are excluded from automatic baselines by default.

These are prototype statistical heuristics chosen for explainability. **They are not medical thresholds**, and they have not yet been validated against long-term real-world data.

### Evidence-grounded interpretation

`src/health/interpretation/` turns the engine's results into structured explanations without recalculating anything:

- Each interpretation states what changed, how it compares with the personal baseline, whether it repeated, what can and cannot be concluded, its limitations, and data-quality warnings (unknown source, missing days, time-zone fallback, truncated reads, permissions).
- Each one links back to the exact engine output it explains (`derivedFrom`), so every explanation can be traced to a real finding.
- A curated library of seven published references (`references.ts`) supplies general context about each measurement. Every statement is tied to a reference ID. **The summaries are paraphrased from the published abstracts, not from full-paper reviews.**
- Published research is kept separate from VITALIQ's own statistical rules, and is never presented as an explanation of why a particular person's reading changed.
- A deterministic wording check (`safety.ts`) rejects diagnostic, causal, prescriptive and normality claims. Any interpretation that fails is withheld and shown as "Explanation unavailable".

### Coach

The Insights tab includes a Coach that answers five kinds of question:

1. What changed in my measurements?
2. How does this compare with my personal baseline?
3. Has this pattern happened repeatedly?
4. What do these measurements mean?
5. What are the limitations of this interpretation?

The Coach (`src/health/coach.ts`) classifies the question with keyword rules and assembles the answer from fields of the current interpretation results. **It does not use a generative AI model or any external LLM API**, and it does not hold open-ended conversations. If it cannot classify a question, it lists the questions it can answer. If there are no results (no permission, read error, still loading), it reports that status instead of inventing an answer.

### Integrated app experience

The app has five tabs (Today, Metrics, Insights, Log, You) plus supporting screens. Today, Metrics, Insights and Evidence all read the same shared results:

- **Today:** a status card for Health Connect (unavailable, read access needed, no data, baseline not yet established, ready or error), the current findings, and one row per measurement with its latest value, baseline state and source.
- **Metrics:** per-measurement detail — personal median and spread, the baseline window, the last three evaluated days with their scores, and the persistence result.
- **Insights:** the interpretation cards and the Coach.
- **Evidence:** the curated references behind an interpretation, opened from any interpretation card, with links to the published sources.
- Read access is requested only from the "Grant read access" button. Permissions are re-checked when the app returns to the foreground, and data from a revoked permission is cleared.

### Data modes

A selector on the Today screen switches between three clearly labelled modes:

| Mode | What it shows |
|---|---|
| **Live** (default) | The user's own Health Connect records, analysed on the phone. |
| **Engine demonstration** | Synthetic test fixtures run through the real intelligence and interpretation engines. Labelled "DEMONSTRATION DATA — SYNTHETIC FIXTURES"; the fixtures carry a fixed historical date (2026-06-30). |
| **Sample preview** | The original hand-written design scenarios. Labelled "SAMPLE DESIGN PREVIEW — NOT CONNECTED HEALTH DATA". |

Neither demonstration mode contains real user health data, and the engine demonstration says nothing about real-world wearable accuracy. Live and demonstration results are held separately and are never mixed. Screens that still use sample content (alerts, family sharing, the data-source overview, the watch-face preview) are labelled as sample content.

## Supported health metrics

| Metric | Health Connect record | Notes |
|---|---|---|
| Resting heart rate | `RestingHeartRateRecord` | Separate from general heart rate. |
| Heart rate | `HeartRateRecord` | Descriptive only: no baseline, never used to derive resting heart rate. |
| HRV | `HeartRateVariabilityRmssdRecord` | RMSSD in milliseconds; not converted to other HRV measures. |
| Respiratory rate | `RespiratoryRateRecord` | Breaths per minute. |
| Skin temperature | `SkinTemperatureRecord` | Change in °C from the device's own baseline, not body temperature. Measurement location is kept. Reported as unsupported before Android 14. |
| Sleep | `SleepSessionRecord` | Session length and stage-derived time asleep are separate measures. A night without stage data has no asleep value; it is not counted as zero. |
| Steps | `StepsRecord` | Daily totals from Health Connect aggregation. |

## Architecture

```mermaid
flowchart TD
    HC[Android Health Connect] --> R[Read granted records<br/>health-connect.android.ts]
    R --> N[Normalize + provenance<br/>normalize.ts]
    N --> D[Daily observations per source<br/>intelligence/daily.ts]
    D --> A[Baselines, deviations, persistence,<br/>co-occurrence<br/>intelligence/analyze.ts]
    A --> I[Interpretations + safety check<br/>interpretation/interpret.ts]
    I --> P[Shared provider<br/>state/health-data.tsx]
    F[Synthetic fixtures<br/>intelligence/fixtures.ts] -. engine demo only .-> A
    P --> T[Today]
    P --> M[Metrics]
    P --> C[Insights / Coach]
    P --> E[Evidence]
```

| Layer | Location | Responsibility |
|---|---|---|
| Health Connect access | `src/health/health-connect.android.ts` | Availability, permission checks and requests, paginated reads, daily step aggregation. `health-connect.ts` is the iOS/web fallback, which reports Health Connect as unsupported. |
| Normalization | `src/health/normalize.ts`, `health-data.types.ts` | One reading shape; provenance; missing values as `null`. |
| Intelligence | `src/health/intelligence/` | `analyzeReadReport` (live) and `analyzeHealth` (fixtures) → `IntelligenceReport`. Pure TypeScript. |
| Interpretation | `src/health/interpretation/` | `interpret` → `InterpretationReport`; reference library; wording safety check. |
| Pipeline | `src/health/pipeline.ts` | `runLivePipeline` (Health Connect functions are passed in, so it can be tested in Node) and `runEngineDemo` (fixtures only, never touches Health Connect). |
| Shared state | `src/state/health-data.tsx` | `HealthDataProvider`: mode, live and demo results in separate slots, `refresh`, `requestAccess`, `setMode`. In memory only. |
| Presentation helpers | `src/health/dashboard.ts`, `coach.ts`, `evidence.ts` | Metric rows and status text, Coach answers, reference-ID resolution. |
| Screens | `src/app/` (Expo Router), `src/components/` | Tabs and stack screens; `components/health-ui.tsx` holds the shared result components. |
| Sample content | `src/data/sample.ts` | Hand-written content used only by sample preview and labelled sample screens. |

**Stack (from `package.json`):** Expo SDK 58.0.26, React Native 0.88.1 (New Architecture), React 19.3, Expo Router 58 with typed routes, TypeScript 6.0 in strict mode, the React Compiler, and `react-native-health-connect` 4.1.3 with `expo-dev-client` and `expo-build-properties` (Android minSdk 26). Package manager: npm.

A developer-only diagnostics screen (`src/app/dev/health-connect.tsx`, reachable from Settings in development builds) shows raw Health Connect status, permissions, read results, engine output and interpretations, and can run the self-tests on a device.

## Getting started

### Prerequisites

- Git, Node.js and npm. The project does not pin a Node version. Running the test scripts needs a Node release with built-in TypeScript type stripping (22.18+ or 24+); they were last run on Node 24.18.
- An Android phone or emulator with Health Connect. It is built into Android 14 and later; on earlier versions it is a separate app. The app's minimum SDK is 26 (Android 8.0).
- For a native Android build: either an [Expo](https://expo.dev) account to use EAS Build, or a local Android SDK (Android Studio).

### Install

```bash
git clone https://github.com/chorvs-art/vitaliqapp.git
cd vitaliqapp
npm install
```

### Run

The Health Connect integration is native code, so it needs a **development build** of the app. Expo Go does not include this native module: the app's screens and demonstration modes may load there, but Health Connect will not work.

1. **Build and install a development build** once, and again whenever native dependencies or native configuration change. Either:

   ```bash
   # Cloud build (profile "development" in eas.json: internal APK with the dev client)
   npx eas-cli build --profile development --platform android
   ```

   or, with a local Android SDK:

   ```bash
   npx expo run:android
   ```

   `android/` and `ios/` are generated from `app.json` and config plugins and are git-ignored. Do not edit them by hand.

2. **Start Metro** and open the project from the development build:

   ```bash
   npx expo start --dev-client
   ```

   Changes to TypeScript and JavaScript are served by Metro, so no new APK is needed as long as native code and configuration are unchanged.

### Health Connect setup

1. Open the app (it starts in Live mode) and finish onboarding.
2. On Today, press **Grant read access** and choose which of the seven record types to share. You can grant some and not others, and revoke access at any time in Health Connect settings.
3. Data appears only if apps or devices have written it to Health Connect. Installing VITALIQ does not produce any measurements on its own.
4. Personal baselines need history: at least 14 days with valid observations in the 21-day window before deviations can be scored. Until then the app explains that no baseline exists yet.

To see findings without that history, switch to **Engine demonstration** from the data-source selector on Today.

## Testing

Self-tests are plain TypeScript run directly by Node (no test framework or extra dependencies):

```bash
node scripts/test-intelligence.mjs    # statistics engine
node scripts/test-interpretation.mjs  # interpretation layer and wording safety check
node scripts/test-integration.mjs     # pipeline, mode isolation, Coach, evidence
npx tsc --noEmit                      # type checking
npx expo lint                         # linting (also: npm run lint)
```

At the time of writing these reported 19, 20 and 24 passing tests (63 in total), with type checking and linting passing. Those counts describe the last run, not a guarantee for future changes. Bundling can also be checked with `npx expo export --platform android` (or `ios` / `web`).

Automated tests use synthetic fixtures and fake Health Connect functions. They do not replace testing on a physical device with real records.

## Privacy, safety and limitations

### Privacy

- Health records are read from Health Connect on the phone, and the statistics and interpretations are computed on the phone.
- Results are kept in memory only; the app does not store them.
- The app never sends raw health records to a server. Two optional AI paths send only the written finding summaries the person already sees: the backend's `/v1/coach/answer` route, and the demonstration rig's `/ai/v1` routes (paired VITALIQ Band only, generated data only). Both call Gemini from a server that holds the key; neither is used for Health Connect readings. There is no analytics SDK.
- Reference links open the published article in the browser.
- No encryption, compliance or audit claims are made for this prototype. The in-app disclosure shown in the diagnostics screen is a prototype and has not been reviewed as a production privacy policy.

### Health safety

- VITALIQ is not a medical device and does not diagnose, predict or treat any condition.
- Its thresholds are statistical heuristics, not medical thresholds. Personal baselines are not clinical reference ranges.
- Measurements that change on the same dates do not show that one caused another.
- Consumer wearable measurements have accuracy limits that vary by device and measure.
- The interpretations and their wording safety check have not been clinically validated.
- Anyone with a health concern should speak to a qualified healthcare professional.

### Current limitations

- Only Android Health Connect is implemented. iOS HealthKit is not; on iOS and web, live data is reported as unsupported.
- Records from Xiaomi wearables have not yet been verified end to end. Device verification so far has used Health Connect Toolbox test data.
- Baselines need weeks of history, and the engine's parameters have not been validated against long-term real-world data.
- Which measurements are available depends on the wearable and on the apps that write to Health Connect. Skin temperature requires Android 14 or later.
- The Coach assembles answers by rule; it is not an LLM.
- The wording safety check is a prototype pattern-matcher and can miss phrasings it was not designed for.
- When Health Connect's privacy-policy link opens the app, it lands on the normal start screen rather than a dedicated disclosure screen.
- Alerts, family sharing and the watch-face preview still use sample content.

## Project status and roadmap

VITALIQ is an ongoing hackathon prototype.

**Completed**

- Health Connect setup and a developer diagnostics screen
- Read permissions, record retrieval, normalization and provenance for seven record types
- On-device intelligence engine (baselines, deviations, persistence, co-occurrence)
- Evidence-grounded interpretation engine with a curated reference library and wording safety check
- App-wide integration: shared provider, live and demonstration modes, Today, Metrics, Coach and Evidence

**Planned**

- End-to-end verification with real Xiaomi wearable data
- Long-term validation of personal baselines
- Reliability testing across more devices and data sources
- A dedicated screen for Health Connect's privacy-policy link, and a production privacy disclosure
- Better detection of which measurements a device can provide
- iOS HealthKit integration
- UX polish and release hardening

## Companion watch application

A separate Xiaomi Vela watch app (JavaScript and `.ux`) lives at [github.com/FajiSource/vitaliq](https://github.com/FajiSource/vitaliq). It is a separate repository and not part of this app's source tree. Live synchronization between the watch app and this mobile app has not been verified.

## Screenshots

<!-- Screenshots to be added. Suggested captures (replace these placeholders with real images, e.g. docs/screenshots/today-live.png):
     1. Today in Live mode with the Health Connect status card
     2. Today in Engine demonstration mode with findings
     3. An interpretation card expanded, with research context
     4. The Coach answering a question
     5. The Evidence screen -->

Screenshots will be added. The repository does not yet contain app screenshots.

## License

The `LICENSE` file in this repository is the MIT license that came with the Expo project template (copyright 650 Industries, Inc.). Please check with the maintainers before relying on it as the project's license.
