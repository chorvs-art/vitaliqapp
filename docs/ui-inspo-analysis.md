# VITALIQ UI/UX Reference Analysis and Design Specification

Status: analysis and proposal only. Nothing in this document has been implemented.
Date: 2026-12-02. Branch inspected: `feat/health-connect-integration`.
Inputs: `docs/ui-inspo/health-page-inspo.jpg`, `docs/ui-inspo/mascot-inspo.jpg`, `docs/ui-inspo/metrics-inspo.jpg`, the current app source under `src/`, and the UI UX Pro Max skill (v2.15.0) rules and search data.

Conventions used in this document:

- **Seen** means directly visible in a screenshot.
- **Inferred** means a reasonable reading of the design intent that the screenshot does not prove.
- **Recommend** means a proposal for VITALIQ.
- **Decision needed** marks something that must be confirmed before implementation (collected again in Section I).

---

## A. Executive Summary

The three references share one design language: an OLED-dark canvas, large rounded cards with no borders, one big number per block, small coloured icon badges as the only decoration, and almost no sentences. Each card answers one question ("how many steps", "how did I sleep") with a value, a qualifier, and a tiny visual. Everything else is behind a chevron.

VITALIQ already sits close to this direction. It is dark-first, uses Inter with tabular figures, has a strict token file (`src/constants/theme.ts`), and has a motion system. The main gaps are:

1. **Text density.** Current screens explain themselves in sentences: section labels, captions under every value, source lines, baseline sentences, and long banners. The references explain with layout and numbers.
2. **Flat list layout.** Current metrics are hairline-separated rows. The references use self-contained tiles in a grid, so each metric reads as an object you can tap.
3. **No visual anchor.** The Today screen opens with a banner and a status card. The references open with one large, recognisable graphic (the rings). For VITALIQ that anchor becomes the mascot.
4. **Five tabs.** Insights is its own tab. The new structure folds it into Health.

The translation for VITALIQ:

- **Health** (the current Today, `src/app/(tabs)/index.tsx`) becomes a stage: header, a compact data-source pill, the mascot centred in a hero area with an at-a-glance status of the user's measurements around it, a short summary-tile row, then a short list of findings. Detailed findings and the "Ask Vitaliq" coach live one tap away.
- **Metrics** becomes a two-column tile grid modelled on `metrics-inspo.jpg`. Each tile shows the icon, the name, the latest value, its date, and one mini-visual drawn from data the engine already produces. Tapping opens the detail that exists today, restyled into compact visual blocks with the full text behind disclosure.
- **Log** and **You** keep their content and get the same card, icon-badge, and spacing language.

The redesign is presentation-only. Every number, label, permission flow, sync, consent, sharing, and notification path stays as is. Some proposals touch screen composition in ways that border on behaviour (moving the coach out of the tab bar, a separate metric detail route, mascot states). Those are flagged and listed in Section I.

Two conflicts must be resolved before any work starts:

- **Mascot direction and IP.** The intended direction is a friendly purple dinosaur inspired closely by Barney, with the purple-and-green colour combination as a deliberate choice (confirmed by the product owner on 2026-12-02). Barney is a protected, licensed character. Using Barney himself, or a substantially similar character, needs a licence. A separate VITALIQ purple dinosaur can keep the purple dinosaur concept and the purple-and-green palette, but its specific expression must be original. Section B2.1 sets out both paths. Decided: Path 2, an original VITALIQ purple dinosaur, for a private prototype and hackathon demo. The design brief is in B2.1.
- **The Health reference is built around goal rings (calories/steps/activity versus a daily target).** VITALIQ has no goals, no calories, and no activity-minutes stream in live mode. Its engine compares each measurement to the person's own baseline. Copying the rings would mean inventing targets, which is new functionality. The hero must visualise baseline status instead.

---

## B. Screenshot Analysis

### B1. `health-page-inspo.jpg` (Health overview)

**Seen**

- Large page title "Health" in a light/regular weight, top left. A single outlined "+" action, top right. No subtitle.
- Pure black background. The hero sits on a very subtle radial lift (slightly lighter centre).
- Hero: three concentric, rounded-rectangle rings (orange, green, cyan), each with a small glyph (flame, shoe, clock) at the start and an arrow cap at the end. The rings take about 35% of the screen height. No numbers sit inside the rings.
- To the right of the rings: a small rounded tile with an illustration (ice cream) and "x5". This is a reward or streak token.
- A summary card: three columns (Calories, Steps, Activity), each with a coloured icon, a label, a chevron, a large bold number (322 / 7341 / 44), and a muted target ("/300 kcal"). The third label is truncated ("Activit…").
- Inside the same card, under a divider: a single row "Breaks (6 hrs)" with an icon and a chevron.
- A second card: an app-style icon, "Health summary", two neutral pill chips ("4 items need attention", "8 not bad"), and "Updated: 22:38".
- Cards: dark grey fill (about `#1C1C1E`), no border, no shadow, large radius (about 24–28pt). Wide inner padding (about 20–24pt). About 16pt between cards.
- Colour is used only for data identity: one hue per ring/metric, repeated on its icon. All chrome is grey and white.

**Inferred**

- The rings are the only "graphic"; everything below is a readout. Hierarchy is graphic, then numbers, then status chips.
- The "Health summary" chips are a counting summary of a longer report on a detail screen: progressive disclosure through counts.
- The screen holds about 25 words in total. Almost every word is a label or a unit.

**Strongest characteristics worth adapting**

- One dominant visual at the top, centred, with generous empty space around it.
- A multi-column number strip: icon, short label, big value, muted qualifier.
- Status as counts in chips ("4 need attention · 8 not bad") instead of sentences.
- A freshness stamp ("Updated: 22:38") as the only metadata.
- Borderless, large-radius cards on near-black.

**Do not adapt**

- **Goal rings and targets** ("/300 kcal", "/6000 steps"). VITALIQ has no goals, and the engine judges against a personal baseline, not a target. Recommend: a baseline-status visual (Section E1).
- **Calories and "Breaks"**. VITALIQ does not read these.
- **The "+" action.** VITALIQ has no manual-entry feature. A "+" would be a fake affordance. Keep the existing notifications bell.
- **Reward token ("x5" ice cream).** Gamification is new functionality and is out of scope.
- **Truncated labels** ("Activit…"). This is an accessibility and quality failure. VITALIQ labels must fit or wrap.
- **The gradient lift behind the hero.** The current design system forbids gradients and glow on UI surfaces (`theme.ts` brief). Section I asks whether to relax this.
- **Light title weight.** On Android, light weights at large size render thin and lower contrast. Keep the existing `title` variant (Inter Tight SemiBold).

### B2. `mascot-inspo.jpg` (Mascot)

**Seen**

- A purple dinosaur-like character, front-facing, standing. Large head with oversized glossy eyes (white highlights), small nostrils, an open smile with a row of teeth, blush tones on the cheeks.
- A green belly patch and green spots on the tail. Short arms, stubby legs, small tail visible to the right.
- Flat vector fills in two or three tones per colour (base, shadow, highlight). No outlines on the body. A dark outline only around the eyes.
- White background. Roughly 1:1 framing.

**Inferred**

- The intent is "friendly, approachable, a little childlike". It signals that health data does not have to feel clinical.
- Flat fills mean it can be drawn as SVG and tinted per theme.

**Inferred:** the reference is a chibi-style rendering of Barney, the purple dinosaur from the children's TV series *Barney & Friends*. It is most likely fan art, so it may also carry its illustrator's own copyright. It must not be traced or used as a production asset in any case.

### B2.1 Mascot direction, intellectual property and licensing

#### Intended direction (as stated by the product owner)

- The mascot is a **friendly purple dinosaur, inspired closely by Barney**. This is a deliberate creative choice, not a request for a generic friendly character.
- The **purple dinosaur appearance** and the **purple-and-green colour combination** are intentional and are to be kept.
- An owl, blob or other unrelated creature is **not** wanted.
- The existing pixel-art student (`PixelStudent`) is **not** to remain the main mascot.
- The mascot sits centred in the Health hero, inside the status orbit (Section E1).

The final mascot recommendation is on hold until the intended usage and licensing are confirmed (Section I, Q1).

#### Two different things: Barney himself, or a separate VITALIQ mascot

| | Path 1: Barney, or a substantially similar character | Path 2: a separate, original VITALIQ purple dinosaur |
| --- | --- | --- |
| What it is | The actual character, or one a reasonable viewer would take for Barney (same face, grin, body, belly, tail spots, proportions) | A new character that shares the broad concept (friendly purple dinosaur, purple and green) but whose specific design is VITALIQ's own |
| Rights needed | A licence from the rights holder | None from third parties, provided the design is original and the commissioned artwork's rights are assigned to the team |
| Main risks without a licence | Copyright infringement (the character's visual design), trademark infringement and passing off (implied endorsement or association), app-store takedown | Low, provided the specific expression is original and the app never references Barney |

#### Path 1: what using Barney, or a near-copy, involves

This is not legal advice. Before any public use, confirm the details with an IP lawyer or the hackathon organisers.

- **Ownership.** Barney is a commercially licensed character. As far as I know, the rights are currently held by Mattel, which acquired HIT Entertainment (the previous owner) in 2012. Confirm the current rights holder before contacting anyone.
- **What is protected.**
  - *Copyright* covers the character's specific visual design: the face, grin, body shape, belly and spot pattern, colouring as applied, and the drawn poses. A redraw, recolour or "chibi" restyle of that design is still a derivative work.
  - *Trademark* covers the name "Barney" and the character as a brand identifier. Using a look-alike in a product can imply sponsorship or endorsement.
  - *Fan art* such as the reference image does not give anyone the right to use the character. The fan artist may also hold copyright in that specific drawing.
- **A licence would typically need to cover:**
  - the media (mobile app, store listing screenshots, marketing, hackathon demo video);
  - the territory and duration;
  - fees or royalties;
  - approval rights over every pose and use;
  - brand guidelines.
- **Health context is a specific hurdle.** A children's entertainment brand is unlikely to approve use in a health-data app aimed at students. A licensor would also want control over any health messaging next to its character, and VITALIQ's safety rules already keep health judgements away from the mascot.
- **App stores.** Both the Apple App Store (guideline 5.2, Intellectual Property) and Google Play (IP and impersonation policies) require that you have rights to third-party characters. Reviewers and rights holders can remove an app for an unlicensed character.
- **Hackathon exposure.** Public judging, demo videos, a public repository and screenshots are all public uses. An unlicensed look-alike can still cause takedowns there, and it can affect judging if the rules require original or properly licensed assets. A purely private prototype that is never shown publicly carries lower practical risk, but it is still not licensed.
- **Practical consequence.** Path 1 is only realistic if a licence is obtained. Without one, a Barney look-alike should not appear in the app, the repository, the store listing or demo materials.

#### Path 2: what must be original for a separate VITALIQ mascot

Ideas are not protected. A purple dinosaur, a friendly dinosaur, and purple with green are all free to use. What must be original is the *specific expression*: anything that makes a viewer think "that's Barney".

**Can be kept**
- Dinosaur species and a friendly, upright, cuddly character.
- A purple body with green as the secondary colour.
- Big expressive eyes, rounded chunky forms, a flat vector style with 2–3 tones per colour.
- Warmth and approachability as the personality goal.

**Must be original**
1. **Name.** Not "Barney", nothing that echoes it, and nothing like "Baby Bop" or "BJ". A VITALIQ-specific name is recommended.
2. **Silhouette and proportions.** Barney's look is a pear-shaped body, a large rounded head with a long upper snout and wide jaw, short arms, and a thick tail. A distinct VITALIQ dinosaur should use a different head shape (for example a shorter, rounder snout, or a small crest or spines), a different head-to-body ratio, and a different stance.
3. **Face.** Barney's most recognisable feature is the broad, open, toothy grin across the snout, with a large upper lip. Use a different mouth (a small closed smile or a small open "o") and a different eye design (for example rounder eyes set further apart, with VITALIQ-specific highlights).
4. **Colour application.** Purple and green stay, but:
   - use VITALIQ's own purple (the iris/violet family around `#6650FF` / `#7A6BFF`), not Barney's magenta-purple;
   - do not reproduce the large green-yellow oval belly plus green tail-toe spots layout. Move the green to a different, distinctive place, for example back plates or spines, a crest, cheek marks, or a belly shape that is clearly different (a heart or pulse-line shape tied to VITALIQ).
5. **Distinctive VITALIQ features.** Add at least one or two features Barney does not have, so the character is clearly its own. Examples: a small smartwatch on the wrist (ties to the companion watch), back plates in the green accent shaped like a heartbeat line, a small crest.
6. **Persona and copy.** No catchphrases, songs or "I love you" references, no children's-TV setting, and no visual references to the show.
7. **Marketing language.** Never describe the mascot publicly as "Barney", "like Barney" or "Barney-inspired" in the app, store listing, README or demo. Internal design notes may record the inspiration; public materials should not.
8. **Artwork ownership.** If an illustrator draws it, use a written work-for-hire or assignment agreement so VITALIQ owns the design. Do not trace the reference image or other Barney artwork.

#### Decision and final mascot recommendation (2026-12-02)

- **Usage:** a private prototype plus hackathon demo and judging. No licence held or sought. **Path 2 is chosen:** an original VITALIQ purple dinosaur. Hackathon judging and demo videos are public exposure, which is why an original design is needed even without an app-store release.
- **Artwork:** the team drafts the character as an SVG in `react-native-svg`, for the team to review and refine. It starts only after this spec is approved for implementation.

**Design brief for the draft**

- **Species and personality:** a young, friendly, upright dinosaur. Curious and calm, a quiet night-time companion that fits the "nocturnal instrument" brand rather than a children's-TV host.
- **Body:** a compact, rounded, near-circular torso with a short, rounder head. The snout is short and soft, not long with a wide jaw. Stubby legs, short arms, and a short tapered tail curling to one side.
- **Purple:** VITALIQ violet, a base near `#6E5BFF`, with a darker shade for the far limbs and under-tail, and a lighter tint for the muzzle.
- **Green:** a leaf or yellow-green, clearly distinct from the `good` status mint. It sits on rounded back plates running from the crown down the tail, plus small matching cheek marks. **No oval belly patch and no tail-toe spots.** The belly is a lighter lilac tint of the body.
- **Face:** large round eyes set wide, each with two highlights, and a small closed smile. No teeth and no wide grin.
- **VITALIQ features:** a small watch on the left wrist (a nod to the companion watch app), and back plates arranged in the rhythm of a pulse line.
- **Poses** (data state only, see Q2): resting (eyes closed), attentive (eyes looking down toward the permission button), neutral (ready), and puzzled (error or unavailable).
- **Name:** to be chosen by the team (Q19). It must not echo "Barney".

**Brand-system note for either path:** VITALIQ uses mint/green (`good`) to mean "within your baseline". Mascot green must be a different green (for example a leaf or yellow-green, clearly separate from the `good` mint `#3FE0A8` / `#0E7A57`). It must never be used for status, or the mascot will read as a status indicator.

**Production for either path:** flat SVG drawn with `react-native-svg` (already installed and used by `PixelStudent` and `Sparkline`), so no new dependency and no raster image. Poses are separate layers for the eyes and mouth. On Path 1, the SVG must come from licensed source art and follow the licensor's guidelines.

### B3. `metrics-inspo.jpg` (Metrics grid)

**Seen**

- A 2×2 grid of equal tiles on black. Gutter about 16pt; each tile is about 45% of the screen width and roughly 1.15:1 (taller than wide).
- Each tile, top to bottom:
  1. A filled circular icon badge (about 44pt) in the metric's hue: purple bed (Sleep), red heart (Heart rate), red drop (Blood pressure), red O₂ (Blood oxygen).
  2. Metric name, regular weight, about 20pt.
  3. Value on its own line in the same size (`8 hrs 50 mins`, `77 BPM`).
  4. A muted qualifier: date and verdict (`1 December | Good`) or a timestamp (`12/01 22:20`).
  5. A mini-visual pinned to the bottom: for Sleep, a 4-segment scale with a triangle marker and end labels ("Poor" … "Excellent"); for Heart rate, a 24-hour strip of thin vertical tracks with red ticks and end labels "00:00" / "24:00".
- Empty tiles (Blood pressure, Blood oxygen) keep exactly the same structure. The value line is replaced by "Wear your device and measure" with a chevron. The mini-visual is an empty track (grey box or empty strip) with the same end labels. The grid does not reflow when data is missing.
- No borders, about 24pt radius, about 20pt padding.

**Inferred**

- Fixed tile anatomy is the point: the eye learns where the value and the visual live, so scanning eight tiles is fast.
- The mini-visuals are not charts to read precisely. They show where the value sits (scale + marker) or when it happened (strip).
- Empty states are first-class. A missing reading is shown as a ghost of the real tile, not removed.

**Strongest characteristics worth adapting**

- The fixed tile anatomy: badge, name, value, qualifier, mini-visual.
- Scale-with-marker for "where does today sit". VITALIQ already has the exact data for this: the modified Z-score against the personal baseline, with a configured threshold of ±3.5 (`INTELLIGENCE_CONFIG.modifiedZThreshold`).
- A ghost tile for streams with no value. VITALIQ's `metricRows()` already returns `latest: null` for these.
- Hue per metric on the icon badge only.

**Do not adapt**

- **"Poor" / "Excellent" / "Good" verdicts.** VITALIQ deliberately does not grade readings (see the safety rules in `src/health/interpretation/safety.ts` and the "not medical thresholds" comment in `config.ts`). End labels must describe position, for example "Usual" at the centre and "Outlier" at the ends, or "Below" / "Above".
- **"Wear your device and measure".** It invents an action VITALIQ does not support. Use the existing empty text ("No value") or the existing live phase message.
- **Blood pressure and blood oxygen.** VITALIQ does not read them. Do not show empty tiles for metrics the app cannot read.
- **The value set at the same size as the name.** In VITALIQ the value should dominate (use the existing `metric` or `value` variant). The name should be a smaller label.
- **Red heart icon.** Red is VITALIQ's `danger` colour. A permanently red heart reads as an alarm. See Section I (Q8).

---

## C. Proposed VITALIQ Design Direction

### C1. Identity in one line

"A calm night-time instrument with a friendly companion": the existing exact, dark, numeric identity, plus the mascot and tile-based composition from the references. Numbers stay precise. The mascot adds warmth. Nothing becomes cartoonish except the mascot itself.

### C2. Layout principles

1. **One anchor per screen.** Health: the mascot. Metrics: the tile grid. Log: the day summary. You: the profile header.
2. **One purpose per card.** A card answers one question. If it needs a second question, it becomes a second card or goes behind a tap.
3. **Fixed anatomy.** Every tile of a kind has the same slots in the same place, including when empty.
4. **Progressive disclosure, three levels.**
   - Level 1, glance: icon, name, value, one qualifier, one mini-visual.
   - Level 2, tap/expand: comparison, persistence, evaluation days.
   - Level 3, deep: limitations, data quality, sources, research references, coach.
   Nothing that exists today is deleted. Text moves down a level.
5. **Whitespace instead of rules.** Fewer `Divider`s and `SectionLabel` rules. Card gaps and section gaps separate content.
6. **Thumb-first.** Primary actions (Grant read access, Read again) stay full-width, at least 48pt tall, and within the lower two thirds when possible.

### C3. Text-light approach

The rule: **every visible sentence must earn its place, and every number must have a label.**

| Pattern today | Replace with | Where the full text goes |
| --- | --- | --- |
| Section label + rule above each block ("YOUR MEASUREMENTS") | A short title only where the block is not obvious. Most blocks need none. | Accessibility heading stays (`role="heading"`). |
| Caption under each value (baseline sentence, source line) | One qualifier: date, or a status word ("Usual", "Changed") | Detail screen; `accessibilityLabel` keeps the full sentence. |
| `SourceBanner` paragraph on every screen | A compact pill with the mode label, tappable to expand the note | Expanded pill, and the existing label text unchanged. |
| `LiveStatusCard` body when everything is ready | A one-line freshness stamp plus a "Read again" icon button | The full card returns whenever the phase is not `ready`. |
| Interpretation card showing title + summary + comparison + persistence | Kind badge + title (one line) + one status glyph | Tap: summary, comparison, persistence. "What this means and its limits" keeps all fields. |
| Metric detail: baseline sentence + MAD + window + reason + evaluation table + persistence text + day count | Big value; baseline gauge; 3-day status strip; one line of baseline status | "Details" disclosure holds every existing string unchanged. |
| Subtitles under screen titles ("A day of entries, shown as the design intends it.") | No subtitle | Remove only where the same fact is already shown (the Log banner says it). |

**Must not be reduced** (explicitly protected):

- Mode labelling: `ENGINE_DEMO_LABEL`, `SAMPLE_PREVIEW_LABEL`, the live label. They can be restyled smaller, never hidden.
- `SafetyNote` (short form on tab screens, long form wherever the coach is).
- Stale-data warnings from `readingFreshness` (`FreshnessLine`, currently `accessibilityRole="alert"`).
- Permission and consent copy in `connect.tsx` and `source-consent.tsx`.
- Withheld-interpretation notices ("Explanation unavailable").
- Limitations and data-quality fields (moved to Level 3, still present).
- All `accessibilityLabel` strings. When visible text is shortened, the label must still carry the full meaning.

**Crowding guard (Recommend):** Health shows at most one hero, one summary card, three findings and one family row before the safety note. Anything else is reached by tap.

### C4. Typography

Keep the family: Inter, with Inter Tight for display. It is already loaded in `src/app/_layout.tsx`, and the references use a neo-grotesque of the same kind. Changes are about use, not fonts:

| Role | Variant (existing) | Change |
| --- | --- | --- |
| Screen title ("Health") | `title` 26/31 Inter Tight SemiBold | Raise to about 30–32pt on tab roots. The header loses the logo mark on tab roots (see C6). |
| Hero number (sample readiness, if kept) | `display` 76 | Unchanged, but only on Health in sample mode. |
| Tile value | `metric` 34 / `value` 22 | Tiles use `value` (22) in 2-column tiles and `metric` (34) in the Health summary strip and the detail hero. |
| Tile name | `heading` 17 | Use `bodyStrong` 15 in tiles; the value dominates, not the name. |
| Qualifier, date | `stamp` 12 tabular | Unchanged. Already tabular and floored at 12pt. |
| Section label caps | `label` 11 caps | Use sparingly. Caps tracking is visually noisy when repeated. Prefer `heading` 17 for the few section titles left. |

Keep `maxFontSizeMultiplier={1.3}` and the 12pt floor. Tiles must be tested at 1.3× (two-column tiles are where Dynamic Type breaks first; see F12).

### C5. Colour

Keep the existing semantic palette. Its contrast work is already done (for example, `accentText #A79BFF` exists because `#6650FF` fails 4.5:1 on dark paper). Proposed changes:

1. **Surface step (dark).** The references separate cards from the page by fill, not by border. Today `paper #0A0A0F` and `elevated #121219` are about 1.1:1 apart, and the separation relies on the hairline. Recommend a new `card` token around `#17171F`–`#1A1A22` in dark, so tiles separate without a hairline. Light keeps `elevated #FFFFFF` on `paper #F7F7FA`, plus a hairline (fill contrast alone is too weak in light).
2. **Metric identity hues (new, Decision needed Q8).** One hue per measurement family, used only on icon badges and mini-visual fills, never for text or status:
   - Sleep: iris/lilac (stays inside the brand).
   - Heart (resting HR, HR series, HRV): rose or coral, chosen to be visibly different from `danger #FF7A6B`.
   - Breathing (respiratory rate): teal.
   - Temperature (skin temperature): amber-orange, distinct from `warn #E8B13C`.
   - Steps: blue or cyan.
   Each hue needs a dark and a light value, and icon glyphs on badges need 3:1 non-text contrast.
3. **Status colours stay semantic.** `accentText` for "changed from baseline" (as today), `good` for "within baseline", `muted` for missing or not scored. Status is never shown by colour alone: every status gets a glyph or a word (`color-not-only`).
4. **Page black.** The references use pure `#000000`. VITALIQ's `#0A0A0F` has an iris bias that matches the watch. Recommend keeping `#0A0A0F`. The difference is barely visible, and changing it shifts every contrast pair.

### C6. Component styling

- **Cards and tiles.** Radius 24 (new `radius.tile`; keep `radius.card` 16 for small inner containers). Padding 20. No border in dark; hairline in light. No shadow, ever (existing rule).
- **Icon badge.** A 36–40pt circle filled with the metric hue at full strength, glyph 20pt in a dark or white ink chosen for at least 3:1 contrast. Lucide icons only (already the house icon set). No emoji, consistent stroke 2.
- **Header.** On the four tab roots, the 44pt logo mark beside the title competes with the mascot. Recommend: title alone on tab roots, logo mark kept on pushed screens and the welcome flow. (Decision needed Q11, minor.)
- **Chips and pills.** Reuse `Chip` as is. A new `StatusPill` (count + word, neutral fill) for the Health summary ("2 changed · 5 usual").
- **Buttons.** `Button` unchanged. It is already pill, flat, single primary per screen. `LiveStatusCard`'s inline white pill button should move to `Button` styling so there is one button look.

### C7. Spacing

The token scale (`space` 4/8/12/16/24/32/48, `section` 40) is fine. Changes:

- `PAGE_X` 24 → 16 on tab roots when a 2-column grid is shown. 24pt margins plus a gutter leave tiles too narrow on a 360dp Android phone. Grid maths at 360dp: 16 + tile 156 + 16 + tile 156 + 16. At 24 margins the tiles would be 148, which is too tight for a 22pt value at 1.3× Dynamic Type. (Decision needed Q12, minor.)
- Card-to-card gap 12–16. Section gap 32 (not 40) because cards now carry their own padding.
- Inside tiles: 12 between badge and name, 4 between name and value, 12 above the mini-visual.

### C8. Visual hierarchy, top to bottom on any tab root

1. Title + one action (bell on Health only).
2. Mode pill (small, always present).
3. Anchor (mascot / grid / summary / profile).
4. Primary readouts (tiles).
5. Secondary lists (findings, rows).
6. Safety note and "What this is based on".

---

## D. Proposed Navigation Structure

### D1. Current state (inspected)

- `src/app/(tabs)/_layout.tsx` uses `Tabs` from `expo-router/js-tabs` with a custom `TabBar` (`src/components/tab-bar.tsx`).
- Five routes: `index` (Today), `metrics`, `insights`, `log`, `you` (nested stack: `you/index`, `you/family`).
- `TabBar` renders a hardcoded `TABS` array (label + Lucide icon), marks the active tab with a 2pt top rule and `accentText` tint, hides on keyboard, and lets a re-press of the active tab fall through to nested stacks.
- Pushed stack routes at the root: `alerts`, `connect`, `evidence`, `settings`, `sign-in`, `subscription`, `watch`, `welcome`, `dev/health-connect`.
- Links into Insights: `router.navigate('/insights')` twice in `index.tsx` (the "Ask the coach…" link and the sample `InsightCard`). `evidence.tsx` uses `fallback="/insights"` on its back control.
- Links into Metrics with a param: `router.navigate({ pathname: '/metrics', params: { metric } })` from the Today `MetricRow` and from `PatternCard`'s `ChangeRow` (sample mode).

### D2. Target: four destinations

| # | Tab | Route file | Icon (Lucide, Recommend) | Role |
| --- | --- | --- | --- | --- |
| 1 | **Health** | `(tabs)/index.tsx` (unchanged path `/`) | `HeartPulse` | Landing. Mascot, today's status, summary, findings, entry to coach and family. |
| 2 | **Metrics** | `(tabs)/metrics.tsx` | `ChartNoAxesColumn` (keep) | All measurement streams as tiles, then per-stream detail and account history. |
| 3 | **Log** | `(tabs)/log.tsx` | `List` (keep) or `NotebookPen` | Unchanged purpose (currently sample-only, see E3). |
| 4 | **You** | `(tabs)/you/*` | `UserRound` (keep) | Profile, Family, account links, watch. |

Keeping `index.tsx` as Health means `/` is still the landing route. `welcome.tsx`'s `router.replace('/')` and the onboarding redirect in `index.tsx` keep working with no change.

### D3. What happens to Insights

`insights.tsx` contains two different things:

1. **The interpretation list** (`InterpretationList` over all `interpretation.items`, or sample `INSIGHTS` in sample mode).
2. **"Ask Vitaliq", the coach**: suggestion chips, a message thread, and a text input with a send button. Answers come from `answerQuestion()` in `src/health/coach.ts` (live / engine-demo) or `ASK_REPLIES` (sample).

Proposal:

- The **top findings** (the existing `headline` filter in `HealthToday`: `co_occurrence`, `deviation`, `no_findings`, limit 4 → 3) render on Health as compact cards. This is already done today; it gets restyled.
- **"All findings + Ask Vitaliq"** stays as one screen, reachable from Health by an "All findings" / "Ask" entry on the findings section. It is no longer a tab.

Two implementation options (**Decision needed Q5**):

- **Option A (Recommend): move to a pushed route** (for example `src/app/insights.tsx` at the root stack, or rename to `coach.tsx`). It gets a back header like every other pushed page, and the tab bar is hidden while typing anyway. Existing `router.navigate('/insights')` calls keep working if the file name stays `insights`. The `evidence.tsx` fallback also still resolves. The screen's own `KeyboardAvoidingView` and safe-area handling stay as they are; only a `SubScreenHeader` replaces its `ScreenHeader`.
- **Option B: keep the file in `(tabs)` and remove it from `TABS`.** Least code, but navigating to it shows a tab screen with no tab highlighted and no back control. That is a confusing state (`bottom-nav-top-level`). Not recommended.

Expo Router behaviour for either option must be checked against the SDK 58 docs (`https://docs.expo.dev/versions/v58.0.0/`) at implementation time, as `AGENTS.md` requires.

### D4. Tab bar styling

- Four items instead of five give each item about 90dp of width on a 360dp screen, so labels never truncate.
- Keep icon + label on every item (`nav-label-icon`), the 56pt minimum height, `role="tab"` / `aria-selected`, keyboard hiding, and the re-press behaviour.
- Restyle (Recommend): keep the active top rule (it is distinctive and already accessible through `aria-selected`), use a filled icon variant or heavier stroke for the active item, and use the dark `card` token for the bar fill so it reads as one surface with the tiles.

---

## E. Screen-by-Screen Redesign Specification

All screens keep the three experience modes: `live`, `engine-demo`, `sample-preview` (`ExperienceMode` in `src/health/pipeline.ts`). Each section notes how each mode renders.

### E1. Health (replaces Today)

**Current composition** (`src/app/(tabs)/index.tsx`): header with logo + bell, `SourceBanner` (with a "Change" button that opens `DemoSheet`), then either the sample composition (`ReadinessBlock` with `PixelStudent`, `WeekBars`, `PatternCard`, `MetricList`, sample `InsightCard`) or `HealthToday` (`LiveStatusCard`, engine-demo fixture caption, Findings `InterpretationList` limit 4, `HealthMetricList`, "Ask the coach" link). Then `FamilyRow` and `SafetyNote`. The onboarding redirect and the `loading` guard come first.

**Proposed layout (top to bottom)**

```
┌──────────────────────────────────────┐
│ Health                         [bell]│  title 30pt, bell 44pt target
│ (●) Live data · Read 22:38    [⌄]    │  mode pill + freshness; tap = expand note / Change
│                                      │
│              ·   ●   ·               │
│          ●               ○           │  status orbit: one dot per stream
│        ·     [ MASCOT ]     ·        │  mascot ~160–180pt, centred
│          ●               ●           │
│              ·   ●   ·               │
│                                      │
│        2 changed  ·  5 usual         │  StatusPill counts (tappable → Metrics)
│                                      │
│ ┌──────────────────────────────────┐ │
│ │ [☾] Sleep   [♥] Rest HR [👣] Steps│ │  summary strip: 3 columns
│ │ 7h 12m      58 bpm      8,214    │ │  value = metric 34 / value 22
│ │ 1 Dec       1 Dec       1 Dec    │ │  date stamp
│ └──────────────────────────────────┘ │
│                                      │
│ Findings                     All  ›  │  → insights/coach screen
│ ┌──────────────────────────────────┐ │
│ │ CHANGE FROM BASELINE             │ │  kind badge
│ │ Resting heart rate above usual ⌄ │ │  title, expand
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ SAME-DAY CHANGE … ⌄              │ │
│ └──────────────────────────────────┘ │
│ [ Ask Vitaliq ]                      │  quiet button → coach
│                                      │
│ (o) Family Circle · 2 sharing     ›  │
│ ──────────────────────────────────── │
│ Safety note (short) · What this is…  │
└──────────────────────────────────────┘
```

(The glyphs above are layout placeholders. Real icons are Lucide SVGs, never emoji.)

**Hero: mascot + status orbit**

- The mascot sits centred in a square stage about 260–300pt tall. That is about 35% of a 800dp viewport, matching the rings' share in the reference.
- **Status orbit (Recommend, Decision needed Q3):** around the mascot, one small marker per measurement stream from `metricRows(analysis)`, evenly spaced on a circle. Each marker's state comes only from existing engine output for that stream's latest evaluated day:
  - `deviation`: filled `accentText` dot with an outward tick (shape + colour).
  - `within_baseline`: filled `good` dot.
  - `missing` / `not_scored` / no baseline yet: hollow ring in `muted`.
  - Descriptive-only streams (`descriptiveOnly: true`, for example the HR series): small square, `muted`.
  This replaces the reference's goal rings with VITALIQ's real concept: each measurement against its own normal. It needs no new data. It is a layout of `analysis.streams[].evaluation` and `baseline.status`.
- **Accessibility:** the orbit is one accessible element with a label built from the same data, for example "7 measurements. Resting heart rate changed from baseline. Sleep, steps … within baseline. Skin temperature, no baseline yet." The mascot itself is decorative (`aria-hidden`).
- **Counts below the hero:** `StatusPill`s with counts derived from the same evaluation statuses ("2 changed", "5 usual", "1 no baseline"). This is the reference's "4 items need attention · 8 not bad" pattern, with neutral wording and no grading. Tap goes to Metrics.
- Alternative if the orbit is rejected: the mascot alone, plus the count pills.

**Mascot behaviour (Decision needed Q2)**

- Recommend a small fixed set of **data-state** poses, never health-judgement expressions:
  - Waiting (no read yet or `loading`): eyes closed or sleepy.
  - Needs permission (`permission-required`): looking at the button below.
  - Ready: neutral friendly.
  - Error / unavailable: a neutral, puzzled look.
- **Do not** make the mascot sad, ill or worried when a deviation exists. A sad face on a statistical outlier implies a medical judgement the engine and safety rules refuse to make.
- Motion: a single entrance (existing `Reveal`), optionally one slow blink. Nothing loops. Respect reduced motion. This matches the motion brief in `src/constants/motion.ts` ("nothing loops, nothing bounces").

**Summary strip**

- Three columns, modelled on the reference's Calories/Steps/Activity card.
- Content: three streams from `metricRows()` with `latest` values. Recommend Sleep (`sleepSession`), Resting heart rate (`restingHeartRate`), Steps (`steps`), in that order, falling back to the next available stream when one is missing. **Decision needed Q13.**
- Each column: icon badge, short label (must fit: "Sleep", "Rest HR" with the full name in `accessibilityLabel`, "Steps"), value, date stamp. No target ("/6000"). Tap goes to Metrics with that stream selected.
- Each column is a `Pressable` with `role="link"`, at least 44pt high, and an accessible label carrying the existing full `MetricRowView` label text.

**Live status**

- `LiveStatusCard` in full (title, body, Grant read access / Read again) whenever `phase !== 'ready'`. This card is the only place permissions are requested, from a button press. It must stay prominent in those phases and sit directly under the mascot, with the mascot's "needs permission" pose pointing to it.
- When `phase === 'ready'`, Recommend: collapse into the mode pill row as "Read 22:38" plus a 44pt "Read again" icon button. The stale warning from `readingFreshness` must still show as a visible line with `role="alert"` when `f.stale` is true. **Decision needed Q10**, because this changes which elements render in the ready phase (presentation only; the `refresh` and `requestAccess` calls are unchanged).

**Findings (insights section)**

- Source: the existing `headline` filter (`co_occurrence`, `deviation`, `no_findings`) from `activeInterpretation(active)`. Keep the filter and its order. Show 3 instead of 4 (**Decision needed Q14**, minor), with "All" → the insights/coach screen.
- Compact card: kind badge (`KIND` labels: "Change from baseline", "Same-day change", "No findings"), the `title` on one or two lines, and a chevron to expand. Expanded: `summary`, `comparison`, `persistenceText`, then the existing "What this means and its limits" disclosure and the research link. This is the existing `InterpretationCard` with its first level shortened. Withheld items keep their "Explanation unavailable" rendering.
- Section title: "Findings" (existing word). **Do not call this "AI insights"** (see Section I, Q6).
- "Ask Vitaliq" quiet `Button` under the findings (replaces the "Ask the coach about these results →" text link).

**Engine-demo mode**

- Same layout, fed by the demo report. The fixture-date caption ("Historical demonstration fixture date: … Evaluated days: …") moves into the expanded mode pill. The pill label is `ENGINE_DEMO_LABEL` and stays visibly different (accent outline) from live.

**Sample-preview mode**

- Today the sample composition is different (readiness score, week bars, pattern card, 8-metric list, sample insight). Recommend the same new layout fed by the sample:
  - Orbit and counts from `metricsFor(scenario)` notes (sample only).
  - Hero number: show `scenario.readiness.score` under the mascot only in this mode. The live engine has no readiness score and must not appear to have one. **Decision needed Q4.**
  - `WeekBars` become a slim 7-bar strip inside the hero card, or move off Health. `PatternCard` stays as one card in the findings position (it is already compact, with its own disclosure).
  - The `DemoSheet` "Change" action stays reachable from the mode pill.
- The `SAMPLE_PREVIEW_LABEL` and note ("These readings are made up…") must stay visible. The pill can be compact, but the note must be visible without a tap in sample mode, because made-up health numbers must not be mistaken for real ones. Recommend: one line under the pill, `stamp` size.

**Family row**

- Keep `FamilyRow` and `useFamilySummary` as they are. Restyle as a single card row: avatar stack or icon, "Family Circle", one-line summary, chevron.

**Safety**

- Keep `SafetyNote` (short) at the bottom, restyled with less top margin (it no longer needs a 40pt section gap plus a divider).

**Why this stays visually engaging without text:** the mascot and orbit carry state; numbers carry values; counts carry the summary; three short titles carry findings. Visible sentences in the ready state: zero, apart from finding titles and the safety note.

### E2. Metrics

**Current composition** (`src/app/(tabs)/metrics.tsx`):

- `HealthMetrics` (live, engine-demo): `SourceBanner`, `LiveStatusCard` when not ready, a horizontal chip row selecting a stream (`role="radiogroup"`), then the selected stream's detail as text: label, source, latest value, latest date, "Personal baseline" sentence, MAD, baseline window + reason, a "Last completed days" table (date · value · status · modified Z), persistence explanation, day count. Then `AccountHistory` (server-stored history with 7/30/90 range, live only), then `SafetyNote`.
- `SampleMetrics`: chip row over 8 sample metrics, hero text, 7D/30D/90D `RangeSwitch`, animated `BarChart` with a "Your normal" band, `StatStrip` (avg/low/high), `ReliabilityNote`, "What moves it" factors list, `SafetyNote`. It reads `?metric=` from the URL for deep links.

**Proposed layout**

Level 1, the grid (replaces the chip row as the selector):

```
Metrics
(●) Live data · Read 22:38
┌───────────────┐ ┌───────────────┐
│ (☾)           │ │ (♥)           │
│ Sleep         │ │ Resting HR    │
│ 7h 12m        │ │ 58 bpm        │
│ 1 Dec · Usual │ │ 1 Dec · Changed│
│ ├──┼──▲──┼──┤ │ │ ├──┼──┼──▲─┤ │  baseline gauge (modified Z)
│ Below   Above │ │ Below   Above │
└───────────────┘ └───────────────┘
┌───────────────┐ ┌───────────────┐
│ (~) HRV       │ │ (♥) HR series │
│ 42 ms         │ │ 3 series ·    │
│ 30 Nov · Usual│ │ 412 samples   │
│ ╱╲_╱‾ spark   │ │ Descriptive   │
└───────────────┘ └───────────────┘
┌───────────────┐
│ (🌡) Skin temp │
│ No value      │  ghost tile: same anatomy, empty track
│ ─────────────  │
└───────────────┘
History stored with your account   (AccountHistory, live only)
Safety note
```

Tile anatomy (fixed for every stream):

1. Icon badge in the metric hue (keyed by `row.metric`, a `HealthMetricKey`).
2. Name: `row.label` (it already distinguishes streams such as per-device ones). Two lines maximum, never truncated with an ellipsis. Wrap instead.
3. Value: `row.latest.text` or "No value" (existing strings). For `hr_series` the existing text ("N series · M samples") is kept; it is not a bpm value and must not be presented as one.
4. Qualifier: `row.latest.date` · one status word from the latest evaluation (`EVAL_LABEL` mapping shortened for display, with the full label in the accessible name): "Usual" (within baseline), "Changed" (deviation), "No reading" (missing), "Not scored".
5. Mini-visual, chosen by data availability:
   - Baseline ready and the latest evaluation has `modifiedZ`: **baseline gauge**. A horizontal track from −3.5 to +3.5 (`INTELLIGENCE_CONFIG.modifiedZThreshold`), a centre tick, and a marker at the clamped Z. End labels "Below" / "Above". This is the reference's Sleep scale, with VITALIQ's real statistic and no verdict.
   - Trend available (`row.trend.length >= 2`) but no Z: the existing `Sparkline`, widened to the tile.
   - Descriptive only or insufficient baseline: a muted track with the existing short status ("No baseline yet: 9 of 14 days").
   - No value: an empty track (ghost tile).

Level 2, detail (when a tile is tapped):

- Hero: icon + name, big value (`metric` 34), date.
- Baseline block: gauge at full width plus one line, `row.baselineText` (existing).
- Last completed days: a **3-day status strip**. Three cells, one per `a.evaluation` day: day label, value, status glyph and word. This replaces the dense table at a glance.
- **"Details" disclosure** containing every existing string unchanged: source text, MAD, baseline window and reason, the full evaluation table with modified Z values, the persistence explanation, the day count sentence. Nothing is removed. It is folded.
- `AccountHistory` stays below (live only). Restyle its 7D/30D/90D control to match the `RangeSwitch` look and its `StreamCard`s to tile styling.

How the detail is presented (**Decision needed Q7**):

- **Option A (Recommend, lowest risk): same screen.** The grid replaces the chip row, tapping a tile sets the existing `picked` state, and the detail renders below the grid (scrolling to it) or the grid collapses to a compact selected-tile header. No new route, no navigation change, and the `?metric=` deep link keeps working unchanged.
- **Option B: pushed detail route** (for example `src/app/metric/[id].tsx`). Cleaner and closer to the reference, but it adds a route, needs back behaviour and deep-link handling, and moves `SampleMetrics`' param logic. That is a navigation change and needs approval.

Sample-preview mode:

- Same grid over the 8 sample metrics (`METRIC_ORDER`), using sample values, `TODAY_METRICS` notes and the sample baseline band for the gauge (the sample has `baseline.low/high`, not Z; the gauge shows the latest value against that band).
- Detail keeps `RangeSwitch`, the animated `BarChart` with the "Your normal" band (already close to the reference's style), `StatStrip`, `ReliabilityNote`, and "What moves it". Restyle `StatStrip` from an indigo bar into three small stat tiles, and fold "What moves it" into a disclosure.

**Why this stays visual:** a screen of 6–8 tiles shows every measurement's value, date, status and position with no sentences. Text-heavy statistics are one tap deeper, unchanged.

### E3. Log

**Current state** (`src/app/(tabs)/log.tsx`): entirely sample content (`LOG_ENTRIES`, `LOG_SUMMARY`, `LOG_FILTERS` from `src/data/sample.ts`). It is labelled on every render with a `SourceBanner` in sample-preview mode and a note saying Vitaliq does not record a log yet. It has a summary row of three values, filter chips, and a timeline (time · rail with category dot · title, detail, category caps label).

**Important:** the Log is not a working feature. The redesign must keep its "sample" banner visible, and must not make it look more real than it is.

**Proposed layout**

- Title "Log", no subtitle (the banner already says what it is).
- Mode pill (sample, with its note visible, same rule as Health sample mode).
- **Day summary card:** the three `LOG_SUMMARY` values as a three-column strip, matching the Health summary strip (icon badge per category, big value, label).
- Filter chips: unchanged `Chip` component and behaviour.
- **Timeline:** keep the rail, but put each entry in a light card (or keep the open layout with more spacing):
  - Left: time (`stamp`).
  - Rail dot becomes a small category icon badge (sleep, movement, study, stress), using the category hue plus an icon, so the category no longer depends on colour or the caps label.
  - Title (`bodyStrong`) and detail (`caption`, one line, wraps if needed).
  - Drop the caps category label under each entry. The badge carries it, and the accessible label already includes the category.
- Empty filter state: keep the existing sentence; add a muted icon.
- Motion: keep the existing `Reveal`, `LinearTransition` and `FadeOut`.

### E4. You (Profile + Family)

**Current state:** `ProfileHeader` (avatar + email or "Not signed in" + a one-sentence detail), `YouSwitch` (Profile | Family segmented control), `WatchCard` (indigo card → `/watch`), "Your account" list of `LinkRow`s (Settings, Subscription, Your data sources, Notifications, What this is based on, each with a right-side detail text and chevron), `FamilyCard` (link + sample-only `Toggle`). The Family screen (`you/family.tsx`) has `AccountSharing` (real invites and shares), a sample circle under its own sample `SourceBanner`, member rows, and "Invite or join with a code".

**Proposed layout (Profile)**

- **Profile header card:** avatar 64, name/email on one line. The detail sentence shortens to a status chip ("Signed in" / "On this phone only" / "No account server"), with the existing sentence in the accessible label. **Decision needed Q15:** the current sentences explain privacy (what stays on the phone). Recommend keeping them reachable through a tap on the chip rather than deleting them.
- `YouSwitch`: unchanged behaviour, restyled to match the new segmented style used by `RangeSwitch`.
- **Device card:** `WatchCard` restyled as a tile with the watch-face preview thumbnail (the `watch-faces.tsx` components already render faces) instead of the logo mark. Keep the "not connected" status text exactly, as it prevents a false sync claim.
- **Grouped settings card:** one rounded card containing the five `LinkRow`s, each with a leading Lucide icon badge (Settings, CreditCard, Database, Bell, BookOpen), title, and short trailing value. Keep the trailing values, which are already short and are real status ("Free plan", `liveStatusShort(active.live)`, "3 unread"). Remove the long "Appearance, units, preferences" detail; the icon and title carry it.
- **Family card:** a tile with an avatar stack (sample) or `Users` icon, "Family Health Monitoring", and the chevron or sample `Toggle`. Keep both branches exactly.

**Family screen:** same card language. `AccountSharing`'s invite and share rows become rows inside one card; the sample circle keeps its own sample banner above it. Invite button: `Button` quiet tone with a `Plus` icon. Do not change `InviteSheet` behaviour.

### E5. Pushed screens (light pass only)

`settings`, `connect`, `alerts`, `evidence`, `subscription`, `watch`, `sign-in`, `welcome`, and the relocated insights/coach screen should get the token-level changes (card radius, card fill, grouped rows, icon badges) so the app does not feel like two apps. Their content and flows are out of scope for this redesign. `connect.tsx` and `source-consent.tsx` copy is consent text and must not be shortened.

---

## F. Component and Design-System Recommendations

### F1. Inventory: restyle, reuse, or new

| Component | File | Action |
| --- | --- | --- |
| `TabBar` | `src/components/tab-bar.tsx` | Restyle; `TABS` array 5 → 4, rename Today → Health, icon change. Keep all behaviour. |
| Tabs layout | `src/app/(tabs)/_layout.tsx` | Remove the `insights` screen entry, rename the `index` title. (Navigation change; agreed in the brief.) |
| `Screen` | `src/components/ui/screen.tsx` | Reuse. |
| `ScreenHeader` | `src/components/ui/screen.tsx` | Restyle: larger title, optional logo (off on tab roots). |
| `SubScreenHeader` | same | Reuse (coach screen gets it if moved). |
| `Panel` | same | Extend into the shared `Card` (tones: raised, panel, quiet; new radius and dark fill). |
| `SectionLabel` | same | Reuse less; offer a `SectionTitle` (heading + optional trailing "All ›" link). |
| `Divider` | same | Reuse inside grouped cards only. |
| `AppText` | `src/components/ui/app-text.tsx` | Reuse. Possibly one new variant `screenTitle` (30–32). |
| `Button` | `src/components/ui/button.tsx` | Reuse. Its header comment says "no icons"; adding an optional leading icon would change that rule (minor, ask if needed). |
| `Chip` | `src/components/ui/chip.tsx` | Reuse as is. |
| `Toggle`, `Avatar` | `src/components/ui/` | Reuse. |
| `Sparkline` | `src/components/ui/sparkline.tsx` | Reuse; allow a width that fills the tile and an optional hue for the stroke. |
| `Reveal` | `src/components/ui/motion.tsx` | Reuse for all entrances. |
| `PixelStudent` | `src/components/ui/pixel-student.tsx` | Retired as the main mascot (decided). Whether the file is deleted or kept for another use is decided at implementation time. |
| `SourceBanner` | `src/components/health-ui.tsx` | Restyle into a compact `ModePill` (same label, note and `onChange`), with an expanded state. Same props. |
| `LiveStatusCard` | same | Restyle (card + `Button`). Optional collapsed ready state (Q10). |
| `InterpretationCard` / `InterpretationList` | same | Restyle: compact first level, existing fields at levels 2 and 3. |
| `HealthMetricList` / `MetricRowView` | same | Replaced on Health by the summary strip, and on Metrics by `MetricTile`. Keep the `metricRows()` model as the only data source. |
| `PatternCard` | `src/components/pattern-card.tsx` | Restyle (sample only). |
| `SafetyNote`, `ReliabilityNote` | `src/components/safety-note.tsx` | Restyle spacing only. Text untouched. |
| `ProfileHeader`, `YouSwitch` | `src/components/` | Restyle. |
| `AccountHistory`, `StreamCard` | `src/components/account-results.tsx` | Restyle to tiles and the shared range control. |
| `AccountSharing`, `InviteSheet` | `src/components/` | Restyle only. |
| **New `Mascot`** | `src/components/ui/mascot.tsx` | SVG character, `pose` prop (data-state only), size prop, `aria-hidden`. |
| **New `IconBadge`** | `src/components/ui/icon-badge.tsx` | Circle + Lucide glyph + hue token; decorative by default. |
| **New `MetricTile`** | `src/components/metric-tile.tsx` | Fixed anatomy, ghost state, pressable, full accessible label. |
| **New `BaselineGauge`** | `src/components/ui/baseline-gauge.tsx` | Track −T…+T with centre tick and marker, end labels. Pure SVG/View. |
| **New `StatusOrbit`** | `src/components/status-orbit.tsx` | Markers around the mascot, one accessible summary. |
| **New `DayStrip`** | `src/components/ui/day-strip.tsx` | 3 evaluation days, glyph + word per status. |
| **New `StatusPill`** | `src/components/ui/status-pill.tsx` | Count + word, neutral fill. |
| **New `Disclosure`** | `src/components/ui/disclosure.tsx` | The expand pattern already used in `InterpretationCard` and `PatternCard`, extracted so all "Details" folds behave the same (`aria-expanded`). |

New components only receive props computed from existing models (`MetricRowModel`, `StreamAnalysis`, `Interpretation`, sample types). None of them fetch or compute health data.

### F2. Typography

See C4. Add at most one variant (`screenTitle`). Keep tabular figures on all numeric variants. Keep the 12pt floor and the 1.3× cap.

### F3. Colours and theme

- New tokens in `theme.ts`, in both `light` and `dark`: `card` (tile fill), metric hues (`hueSleep`, `hueHeart`, `hueBreath`, `hueTemp`, `hueSteps`), and `onHue` for badge glyphs. Each pair must be checked: badge glyph ≥ 3:1 on badge, badge ≥ 3:1 on card (non-text contrast), and every text pair ≥ 4.5:1.
- No new status colours. No gradients unless Q9 relaxes the rule.
- Components keep reading colours through `useColors()`. No hex in components (existing rule).

### F4. Cards and surfaces

- `radius.tile = 24` for tiles and cards. Keep `radius.card = 16` for inner blocks and `radius.sheet = 28` for sheets.
- Dark: fill only. Light: fill + hairline. No shadows.
- At most one level of nesting (`Panel` rule: never a card in a card). The summary strip is one card with three columns, not three nested cards.

### F5. Buttons

- `Button` stays the only button. One `primary` per screen: on Health in a non-ready live phase, that is "Grant read access" or "Read again"; in the ready state, no primary (the "Ask Vitaliq" button is `quiet`).
- Icon buttons (bell, read again, expand): 44pt hit area, `aria-label`, pressed feedback at `duration.fast`.

### F6. Navigation

See D2–D4.

### F7. Icons

- Lucide only (`lucide-react-native`, already used everywhere). One stroke weight (2) per layer; filled badges hold outline glyphs.
- Proposed metric glyphs: Sleep `Moon` or `BedDouble`, resting HR and HR series `HeartPulse`, HRV `Activity`, respiratory rate `Wind`, skin temperature `Thermometer`, steps `Footprints`.
- Icon sizes as tokens: `icon.sm 16`, `icon.md 20`, `icon.lg 24`, badge 36–40.
- Decorative icons beside text are `aria-hidden`.

### F8. Spacing

See C7. Add `GRID_GAP = 12` and a `PAGE_X_GRID = 16` token rather than writing numbers in screens.

### F9. Borders and radii

Hairline only in light mode and inside grouped rows. No mixed border + shadow (existing rule). Radii: 24 tiles, 16 inner, 28 sheets, pill for chips/buttons, 2 for chart bars (existing).

### F10. Mascot presentation

- A friendly purple dinosaur with purple and green, per the confirmed direction (B2.1). Whether it is licensed Barney artwork or an original VITALIQ dinosaur depends on Q1. Flat SVG, 2–3 tones per colour. The mascot green is kept distinct from the `good` status mint.
- Sizes: 168–180pt on Health; about 64pt for empty states (for example an empty Log filter, or no findings) if wanted.
- Poses: data-state only (Q2). Decorative to assistive tech. The state is announced by the orbit and status text, not by the drawing.
- Placement: centred in the Health hero. No mascot on Metrics, Log or You headers, so it keeps its meaning as "your overview".
- Asset production: needs an illustrator or a commissioned vector. This is a creative dependency, not code (see H, phase 0).

### F11. Charts and metric visualisations

| Visual | Data | Rules |
| --- | --- | --- |
| Status orbit | latest evaluation status per stream | Shape + colour; one aggregated accessible label. |
| Baseline gauge | `modifiedZ`, threshold ±3.5 | Marker clamped to the ends; end labels in words; Z value in the accessible label and in Details. |
| Sparkline | `row.trend` (≤ 7 observed values, gaps left out) | Unchanged maths; no x-axis implied, because missing days are skipped. |
| Day strip | `a.evaluation` (3 days) | Glyph + word per day; the full table stays in Details. |
| Sample bar chart | sample series + band | Existing; already respects reduced motion. |

All chart animation keeps `ReduceMotion.System`. Data must be readable at the first frame (`animation-optional`).

### F12. Text density, responsive behaviour, accessibility

- Density targets: a tab root in its ready state shows ≤ 3 visible sentences above the safety note.
- **Two-column grid:** at 1.3× text, or under about 340dp width, tiles switch to one column (measure with `useWindowDimensions` and the font scale). The tile name wraps; it is never truncated.
- Tablet or landscape: grid goes to 3–4 columns with a max content width, so tiles do not stretch.
- Touch: every tile, pill and icon button ≥ 44pt. Tile press feedback uses opacity or scale with no layout shift.
- Screen-reader order: title → mode → hero summary → summary strip → findings → family → safety. Each tile is one focus stop with a full label.
- Contrast is checked in both themes separately.

---

## G. Existing Functionality Preservation Map

| Screen / component | Functionality that must not change | Risk from proposed visuals |
| --- | --- | --- |
| `(tabs)/index.tsx` → Health | `loading` guard, onboarding `Redirect` to `/welcome`, mode switch between sample and `HealthToday`, `DemoSheet` open/close | Low. Keep the guard order. The `DemoSheet` trigger moves into the mode pill and must stay reachable. |
| `SourceBanner` → mode pill | Always-visible mode label, the note, `onChange` | **Medium.** Compacting could hide the sample/demo note. Rule: the label is always visible, and the sample note is visible without a tap. |
| `LiveStatusCard` | `requestAccess` only from a button press; `refresh`; `busy` disable; phase messages; freshness and stale alert | **Medium** if collapsed in the ready state (Q10). Rule: never collapse unless `phase === 'ready'`, and always show the stale alert. |
| `HealthToday` findings | `headline` filter and order; `InterpretationCard` withheld handling; evidence links via `evidenceHref` | Low. The limit change 4 → 3 needs approval (Q14). |
| Today `MetricRow` / `PatternCard` deep link | `router.navigate({ pathname: '/metrics', params: { metric } })` | Low with Metrics Option A. Option B must re-implement the param. |
| `FamilyRow` / `useFamilySummary` | Server-confirmed counts, auth states | None (restyle only). |
| `(tabs)/insights.tsx` | Coach thread keyed by mode, `answerQuestion` / `ASK_REPLIES`, keyboard handling, suggestion chips, long `SafetyNote` | **Medium.** Moving the route (Q5) must keep the `key={mode}` reset, `KeyboardAvoidingView`, and links from Health and `evidence.tsx`. |
| `TabBar` | Keyboard hide, `tabPress` event, re-press to nested stack | Low. Only the `TABS` array and styling change. |
| `(tabs)/metrics.tsx` `HealthMetrics` | `metricRows`, stream selection, every baseline/evaluation string, `AccountHistory` gating (live only) | Low. All strings move into Details unchanged. The grid replaces chips as the selector (same state). |
| `SampleMetrics` | `?metric=` link handling, range switch, chart, stats, reliability, factors | Low with Option A. |
| `AccountHistory` / `StreamCard` | `readStreamHistory` loading, `AccountGate`, retry, freshness | None (restyle only). |
| `(tabs)/log.tsx` | Filters, entries, sample banner | **Medium.** It must stay labelled as sample; no styling may make it look like recorded data. |
| `(tabs)/you/index.tsx` | Link targets, live data-source status, notifications status, watch "not connected" text, sample-only `Toggle` | Low. Shortening `ProfileHeader` text needs approval (Q15). |
| `(tabs)/you/family.tsx`, `AccountSharing`, `InviteSheet` | Invite/join codes, share accept/revoke, refresh key | None (restyle only). |
| `connect.tsx`, `SourceConsentSection`, `VendorConnection` | Consent capture, provider connection | None, provided consent text is not shortened. |
| `settings.tsx` | Appearance, preferences, account deletion, sign-in/out | None (token-level styling only). |
| Notifications / push (`src/notify/notify.ts`, `alerts.tsx`) | Registration, alert list | None. |
| `useReadingSync`, `HealthDataProvider`, `AuthProvider`, `AppStateProvider` | All data flow | Untouched. No new consumers beyond reading existing context values. |
| `theme.ts` tokens | Every component reads them | **Medium.** Changing `radius.card`, `PAGE_X` or dark `elevated` globally restyles every screen at once, including pushed screens. Add new tokens instead of changing old ones where possible. |
| Mascot poses | n/a (new) | **Medium.** Any mapping from findings to emotion would be a new health judgement. Poses come from data state only (Q2). |

Visual changes that could affect functionality, in summary: compacting `SourceBanner` (mode labelling), collapsing `LiveStatusCard` (permission entry point), moving Insights (routes and links), the Metrics detail route (deep link), and changing global tokens (every screen).

---

## H. Recommended Implementation Plan

Every phase ends with `npx expo lint`, `npx tsc --noEmit`, the existing self-tests (`runHealthSyncSelfTests`, `src/health/integration-self-test.ts`, `src/health/interpretation/self-test.ts`), and a manual pass in all three modes and both themes. Expo Router or SDK APIs touched in phase 2 must be checked against `https://docs.expo.dev/versions/v58.0.0/` first.

**Phase 0: decisions and assets**

- Answer the questions in Section I.
- Settle the mascot path (Q1). Then either obtain licensed source art (Path 1) or commission an original purple dinosaur meeting B2.1 (Path 2), as SVG layers (body, green accents, eyes, mouth per pose). Approve it before phase 4. Phases 1–3 and 5–8 do not depend on the mascot and can go ahead first.

**Phase 1: tokens (no visual change on its own)**

- Add `card`, metric hues, `onHue`, `radius.tile`, icon sizes, `GRID_GAP`, `PAGE_X_GRID`, and an optional `screenTitle` variant. Verify contrast pairs in both themes.
- Do not change existing token values yet, so the app keeps rendering as it does.

**Phase 2: shared primitives** (depends on 1)

- `Card` (from `Panel`), `IconBadge`, `StatusPill`, `Disclosure`, `BaselineGauge`, `DayStrip`, `MetricTile`, compact `ModePill` (as the new look of `SourceBanner`), restyled `LiveStatusCard`, compact `InterpretationCard`.
- Build them against existing types, and check them in the dev route or on the screens behind no flag (they are unused until phase 4).

**Phase 3: navigation shell** (depends on 1)

- `TabBar`: 4 items, Health label and icon, restyle.
- Tabs layout: remove `insights` from tabs and move it per Q5. Update its header to `SubScreenHeader`. Verify `/insights` links from Health and the `evidence.tsx` fallback.
- `ScreenHeader` restyle for tab roots.

**Phase 4: Health** (depends on 2, 3, mascot asset)

- `Mascot` + `StatusOrbit` + counts, summary strip, findings section, family row, safety.
- Live phases first (permission, loading, error, no-data, insufficient-history, ready), then engine-demo, then sample.

**Phase 5: Metrics** (depends on 2)

- Grid with `MetricTile`; detail per Q7; Details disclosure holding all existing strings; `AccountHistory` restyle; sample detail restyle.

**Phase 6: Log** (depends on 2)

**Phase 7: You and Family** (depends on 2)

**Phase 8: pushed screens and global token switch**

- Now change global values (card fill, radius) so pushed screens match, and walk every pushed screen.

**Phase 9: QA**

- Pro Max pre-delivery checklist (`references/pro-rules.md`): 360dp and small-phone widths, landscape, 1.3× text, reduced motion, TalkBack / VoiceOver order, both themes, touch targets, no truncation.
- Regression: permission grant from Health, Read again, mode switching through `DemoSheet`, deep links into Metrics, family invite flow, sign-in/out, account deletion entry, notification list.

---

## I. Open Questions and Decisions

### Decided (2026-12-02)

- **Mascot concept:** a friendly purple dinosaur, inspired closely by Barney, with purple and green kept. Not an owl, blob or other creature. `PixelStudent` is no longer the main mascot.
- **Q1, mascot path:** Path 2, an original VITALIQ purple dinosaur. Used for a private prototype and hackathon demo; no licence. The SVG is drafted in-house to the brief in B2.1.
- **Q3, hero visual:** status orbit around the mascot, plus count pills.
- **Q5, Insights / coach home:** a pushed screen opened from the Health findings section, with a back header. `/insights` links are kept.
- **Q7, Metrics detail:** shown on the same screen. The tile grid replaces the chip row, and the detail renders for the selected tile. No new route.

- **Q2, Q4, Q6, Q8–Q18:** the recommendation stated in each question below is accepted as the decision (product owner, 2026-12-02). In short:
  - Q2: mascot poses follow data state only.
  - Q4: no readiness score in the hero.
  - Q6: "Insights" for the screen, "Findings" for the Health section, never "AI".
  - Q8: per-metric hues on icon badges only, with rose for heart.
  - Q9: no gradient; a flat stage behind the mascot.
  - Q10: the live status card collapses only when ready, and the stale alert always shows.
  - Q11: no logo mark on tab roots.
  - Q12: 16pt margins on grid screens.
  - Q13: Sleep, Resting HR and Steps in the summary strip, falling back to the next available stream.
  - Q14: 3 findings on Health.
  - Q15: copy moves behind taps rather than being deleted; the deterministic statement is kept once on Insights.
  - Q16: Log is restyled and keeps its sample banner.
  - Q17: keep `#0A0A0F`.
  - Q18: sample preview uses the new layout.
- **Still open:** Q19, the mascot name. This does not block implementation; the component is named `Mascot` in code.

### Question record (kept for rationale)

**Q19. Mascot name.** The team chooses it. It must not echo "Barney".

**Q2. Mascot reactivity.** Static, or poses tied to data state (waiting / needs permission / ready / error)? Recommend data-state poses only, never moods tied to findings.

**Q3. Hero visual around the mascot.** Status orbit (one marker per stream, from existing evaluation statuses), or the mascot alone with count pills? Goal rings are ruled out because VITALIQ has no goals. Recommend the orbit.

**Q4. Readiness score in sample preview.** Sample mode has a readiness score; live and engine-demo do not. Show it under the mascot in sample mode only, or drop it from Health so all modes look alike? Recommend dropping it from the hero and keeping it as one sample summary value, so the sample does not suggest a feature the engine lacks.

**Q5. Where "Ask Vitaliq" / all findings live.** Option A: a pushed route with a back header, reached from the Health findings section (Recommend). Option B: hidden tab route. Also: should the coach input be embedded directly on Health? Recommend no; a text field on the landing screen adds weight and keyboard complexity.

**Q6. Terminology.** The current insights are deterministic templates (`interpret.ts`: "Deterministic templates only: no LLM"; `coach.ts`: "No LLM"). They must not be labelled "AI". Proposed labels: section "Findings" (existing), entry button "Ask Vitaliq" (existing), screen title "Findings & questions" or keep "Insights". Is "Insights" acceptable as a screen name, given it does not imply AI? Recommend keeping "Insights" for the screen and "Findings" for the Health section.

**Q7. Metrics detail presentation.** Same-screen detail under the grid (Recommend, no route change), or a new pushed detail route (closer to the reference, needs a new route and deep-link work)?

**Q8. Per-metric colour hues.** The current system has one signal colour and semantic status colours only. The references use a hue per metric. Introduce identity hues on icon badges only? And should the heart family avoid red so it does not read as `danger`? Recommend yes to hues on badges only, and rose/coral for heart, distinct from `danger`.

**Q9. Gradients and glow.** The reference's hero sits on a soft radial lift. The current brief forbids gradients and glow on UI surfaces. Keep the rule (Recommend: a flat, slightly lighter circular stage behind the mascot instead), or allow one subtle gradient for the hero only?

**Q10. Collapsing the live status card when ready.** Fold `LiveStatusCard` into a one-line "Read 22:38 · Read again" row in the `ready` phase, keeping the full card in every other phase and always showing the stale alert? Recommend yes.

**Q11. Logo mark on tab roots.** Remove the VQ mark beside the title on the four tab roots (the mascot is the anchor), keeping it on pushed screens and onboarding? Recommend yes.

**Q12. Page margins with the grid.** Reduce horizontal margins from 24 to 16 on screens with a 2-column grid? Recommend yes, for tile width on 360dp Android phones.

**Q13. Health summary strip metrics.** Which three streams lead: Sleep, Resting heart rate, Steps (Recommend), or something else (HRV)? And should the strip follow availability (show the next stream when one has no value), or show a ghost column?

**Q14. Number of findings on Health.** Show 3 (Recommend) or keep 4?

**Q15. Shortening explanatory copy.** `ProfileHeader`'s privacy sentence, the screen subtitles, and the Insights subtitle ("Explanations of your analysed results. Deterministic, on this phone.") would become chips or move behind a tap. Approve moving them rather than deleting? The deterministic/on-device statement is a trust message; recommend keeping it, once, on the Insights screen.

**Q16. Log status.** The Log is sample-only and not a real feature. Restyle it as specified and keep the banner (Recommend)? Or hold the Log redesign until a real log exists?

**Q17. Pure black versus current dark paper.** Move the page to `#000000` to match the reference, or keep `#0A0A0F` (Recommend keep)?

**Q18. Sample-preview parity.** Should sample preview use the new tile and orbit layout (Recommend, so the demo shows the real design), or keep its current bespoke composition?

---

## Appendix: UI UX Pro Max usage

- Rules applied: `bottom-nav-limit`, `nav-label-icon`, `bottom-nav-top-level`, `content-priority`, `visual-hierarchy`, `whitespace-balance`, `progressive-disclosure`, `number-tabular`, `color-not-only`, `dynamic-type`, `reduced-motion`, `animation-optional`, `data-density`, `empty-states`, and the native-app pre-delivery checklist in `references/pro-rules.md`.
- The `--design-system` search for a health/wellness tracker returned an off-target result (an enterprise landing pattern with serif fonts). It was **not** used. A narrower `--domain product` search matched "Fitness/Gym App: Vibrant & Block-based + Dark Mode (OLED)", which agrees with the references and the existing dark-first brief. The `--domain chart` search for goal progress recommended a gauge or bullet chart with visible value and threshold text, which informed the baseline gauge.
- No packages were installed and no source files were changed.
