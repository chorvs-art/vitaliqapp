/**
 * SAMPLE DATA. Plausible values for one student on Mon 23 Nov, matching the supplied mockups.
 * Replace with Health Connect / watch data when the sync layer exists.
 *
 * The metric set follows the eight indicators in the product concept: resting heart rate, HRV,
 * respiratory rate, skin temperature, sleep duration, sleep consistency, steps, active minutes.
 */

export type MetricKey =
  | 'sleep'
  | 'consistency'
  | 'hrv'
  | 'rhr'
  | 'respiratory'
  | 'temperature'
  | 'steps'
  | 'active';

export type Range = '7D' | '30D' | '90D';

/** The three groups the metrics are read in. */
export type MetricGroup = 'body' | 'sleep' | 'activity';

export const GROUP_LABEL: Record<MetricGroup, string> = {
  body: 'Body',
  sleep: 'Sleep and recovery',
  activity: 'Movement',
};

export const WEEK_LABELS = ['T', 'W', 'T', 'F', 'S', 'S', 'M'] as const;
/** Readiness for the last seven days, oldest first. Today (Mon) is the last value. */
export const READINESS_WEEK = [62, 70, 54, 74, 86, 68, 78] as const;

export const READINESS = {
  score: 78,
  summary: 'Readings sit close to their usual range. Deep sleep ran 18 minutes above average.',
  date: 'Mon 23 Nov',
  /** Sample-preview label only. Health data is not synced in this build. */
  synced: 'Sample data · not synced',
} as const;

/**
 * How far a reading can be trusted. Consumer wearables measure heart rate well, sleep
 * duration loosely and activity intensity worst of all, so the number is shown with that
 * caveat rather than on its own.
 */
export type Reliability = {
  level: 'high' | 'medium' | 'low';
  /** Plain sentence shown under the chart. */
  note: string;
};

export const RELIABILITY_LABEL: Record<Reliability['level'], string> = {
  high: 'Measured well',
  medium: 'Measured roughly',
  low: 'Estimated only',
};

export type MetricSummary = {
  key: MetricKey;
  group: MetricGroup;
  label: string;
  value: string;
  note: string;
  trend: readonly number[];
};

export const TODAY_METRICS: readonly MetricSummary[] = [
  {
    key: 'rhr',
    group: 'body',
    label: 'Resting heart rate',
    value: '58 bpm',
    note: '2 bpm below your normal',
    trend: [62, 57, 60, 56, 59, 58, 58],
  },
  {
    key: 'hrv',
    group: 'body',
    label: 'HRV',
    value: '64 ms',
    note: '6 ms above your normal',
    trend: [52, 58, 60, 63, 62, 57, 64],
  },
  {
    key: 'respiratory',
    group: 'body',
    label: 'Respiratory rate',
    value: '14.2 br/min',
    note: 'Inside your normal range',
    trend: [14.0, 14.4, 14.9, 14.3, 14.6, 14.1, 14.2],
  },
  {
    key: 'temperature',
    group: 'body',
    label: 'Skin temperature',
    value: '-0.1 °C',
    note: 'From your overnight normal',
    trend: [0.1, 0.3, 0.6, 0.2, -0.1, 0.0, -0.1],
  },
  {
    key: 'sleep',
    group: 'sleep',
    label: 'Sleep',
    value: '7h 12m',
    note: '38m above your normal',
    trend: [6.9, 7.3, 6.6, 7.45, 7.0, 7.15, 7.2],
  },
  {
    key: 'consistency',
    group: 'sleep',
    label: 'Sleep consistency',
    value: '±48m',
    note: 'Bed and wake times drift',
    trend: [72, 94, 61, 55, 88, 52, 48],
  },
  {
    key: 'steps',
    group: 'activity',
    label: 'Steps',
    value: '6,420',
    note: '6,420 of 8,000',
    trend: [7200, 7000, 7600, 6900, 7400, 6200, 6420],
  },
  {
    key: 'active',
    group: 'activity',
    label: 'Active minutes',
    value: '95 min',
    note: '13 min above your normal',
    trend: [74, 96, 52, 88, 61, 70, 95],
  },
];

export type Factor = { label: string; effect: string; tone: 'bad' | 'good' };

export type MetricDetail = {
  key: MetricKey;
  group: MetricGroup;
  label: string;
  caption: string;
  hero: string;
  /** Bars start at `floor`, not zero, so day to day change is visible. The axis gutter says so. */
  floor: number;
  format: (v: number) => string;
  /** The learned personal normal and the band around it. Every reading is judged against this. */
  baseline: { value: number; low: number; high: number; learnedFrom: string };
  reliability: Reliability;
  /** Where the number comes from, so the reading can be weighed. */
  source: string;
  series: Record<Range, readonly number[]>;
  factors: readonly Factor[];
  /** True when a lower reading is the better one (resting HR, schedule drift). */
  lowerIsBetter?: boolean;
};

/** Small deterministic generator so the 30D and 90D sample series are stable between renders. */
function wave(n: number, base: number, amp: number, seed: number, last: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const t = Math.sin((i + seed) * 1.7) * 0.6 + Math.cos((i + seed) * 0.63) * 0.4;
    out.push(Number((base + t * amp).toFixed(2)));
  }
  out.push(last);
  return out;
}

const hm = (h: number) => {
  const total = Math.round(h * 60);
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`;
};

const mins = (v: number) => `${Math.round(v)} min`;
const drift = (v: number) => `±${Math.round(v)}m`;
const breaths = (v: number) => `${v.toFixed(1)} br/min`;
const degrees = (v: number) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toFixed(1)} °C`;

export const METRIC_DETAIL: Record<MetricKey, MetricDetail> = {
  rhr: {
    key: 'rhr',
    group: 'body',
    label: 'Resting heart rate',
    caption: 'This morning',
    hero: '58 bpm',
    floor: 50,
    format: (v) => `${Math.round(v)} bpm`,
    baseline: { value: 60, low: 56, high: 64, learnedFrom: '42 nights' },
    reliability: {
      level: 'high',
      note: 'Heart rate is the best measured reading on a consumer watch, so trust the shape of this one.',
    },
    source: 'Watch, overnight optical sensor',
    lowerIsBetter: true,
    series: {
      '7D': [62, 57, 60, 56, 59, 58, 58],
      '30D': wave(30, 59, 3, 4, 58),
      '90D': wave(13, 59, 2.5, 2, 58),
    },
    factors: [
      { label: 'Short sleep, under 6h', effect: '+4 bpm', tone: 'bad' },
      { label: 'Late meal', effect: '+2 bpm', tone: 'bad' },
      { label: 'Zone 2 cardio, 3x a week', effect: '-3 bpm', tone: 'good' },
      { label: 'Hydration above 2L', effect: '-1 bpm', tone: 'good' },
    ],
  },
  hrv: {
    key: 'hrv',
    group: 'body',
    label: 'HRV',
    caption: 'This morning',
    hero: '64 ms',
    floor: 40,
    format: (v) => `${Math.round(v)} ms`,
    baseline: { value: 58, low: 51, high: 66, learnedFrom: '42 nights' },
    reliability: {
      level: 'medium',
      note: 'HRV moves with how snugly the watch sat overnight. One low morning on its own means little.',
    },
    source: 'Watch, overnight optical sensor',
    series: {
      '7D': [52, 58, 60, 63, 62, 57, 64],
      '30D': wave(30, 58, 7, 1, 64),
      '90D': wave(13, 57, 5, 3, 64),
    },
    factors: [
      { label: 'Exam week stress', effect: '-11 ms', tone: 'bad' },
      { label: 'Alcohol the night before', effect: '-8 ms', tone: 'bad' },
      { label: 'Asleep before midnight', effect: '+6 ms', tone: 'good' },
      { label: 'Easy walk after lectures', effect: '+4 ms', tone: 'good' },
    ],
  },
  respiratory: {
    key: 'respiratory',
    group: 'body',
    label: 'Respiratory rate',
    caption: 'While you slept',
    hero: '14.2 br/min',
    floor: 12,
    format: breaths,
    baseline: { value: 14.3, low: 13.4, high: 15.2, learnedFrom: '42 nights' },
    reliability: {
      level: 'medium',
      note: 'Worked out from your pulse overnight rather than measured directly. Under 1 breath of change is noise.',
    },
    source: 'Watch, estimated overnight',
    series: {
      '7D': [14.0, 14.4, 14.9, 14.3, 14.6, 14.1, 14.2],
      '30D': wave(30, 14.3, 0.6, 8, 14.2),
      '90D': wave(13, 14.2, 0.45, 4, 14.2),
    },
    factors: [
      { label: 'Hypothetical: a change in routine', effect: '+1.4 br/min', tone: 'bad' },
      { label: 'Alcohol the night before', effect: '+0.8 br/min', tone: 'bad' },
      { label: 'Warm room', effect: '+0.5 br/min', tone: 'bad' },
      { label: 'A full night of sleep', effect: '-0.4 br/min', tone: 'good' },
    ],
  },
  temperature: {
    key: 'temperature',
    group: 'body',
    label: 'Skin temperature',
    caption: 'Overnight, against your normal',
    hero: '-0.1 °C',
    floor: -1,
    format: degrees,
    baseline: { value: 0, low: -0.4, high: 0.4, learnedFrom: '42 nights' },
    reliability: {
      level: 'medium',
      note: 'This is wrist skin temperature, not a body temperature reading. Bedding and room heat move it.',
    },
    source: 'Watch, wrist sensor',
    series: {
      '7D': [0.1, 0.3, 0.6, 0.2, -0.1, 0.0, -0.1],
      '30D': wave(30, 0.05, 0.3, 6, -0.1),
      '90D': wave(13, 0.04, 0.22, 11, -0.1),
    },
    factors: [
      { label: 'Fighting an infection', effect: '+0.9 °C', tone: 'bad' },
      { label: 'Alcohol the night before', effect: '+0.4 °C', tone: 'bad' },
      { label: 'Warm room, heavy duvet', effect: '+0.3 °C', tone: 'bad' },
      { label: 'A settled sleep schedule', effect: 'Back to normal', tone: 'good' },
    ],
  },
  sleep: {
    key: 'sleep',
    group: 'sleep',
    label: 'Sleep',
    caption: 'Last night',
    hero: '7h 12m',
    floor: 5,
    format: hm,
    baseline: { value: 6.57, low: 6.2, high: 7.6, learnedFrom: '42 nights' },
    reliability: {
      level: 'medium',
      note: 'Watches tend to count more sleep than a lab would. Read the trend rather than the exact minutes.',
    },
    source: 'Watch, sleep staging',
    series: {
      '7D': [6.63, 7.45, 7.0, 7.22, 7.05, 7.15, 7.2],
      '30D': wave(30, 7.05, 0.45, 2, 7.2),
      '90D': wave(13, 7.0, 0.3, 5, 7.2),
    },
    factors: [
      { label: 'Asleep after 1am', effect: '-31% deep sleep', tone: 'bad' },
      { label: '9am lecture next day', effect: '-42 min', tone: 'bad' },
      { label: 'Caffeine after 4pm', effect: '-18 min', tone: 'bad' },
      { label: 'Training before 7pm', effect: '+22 min', tone: 'good' },
    ],
  },
  consistency: {
    key: 'consistency',
    group: 'sleep',
    label: 'Sleep consistency',
    caption: 'How much your schedule moves',
    hero: '±48m',
    floor: 0,
    format: drift,
    baseline: { value: 67, low: 40, high: 95, learnedFrom: '42 nights' },
    reliability: {
      level: 'high',
      note: 'Worked out from the clock times your watch recorded, so this reading is a solid one.',
    },
    source: 'Watch, sleep and wake times',
    lowerIsBetter: true,
    series: {
      '7D': [72, 94, 61, 55, 88, 52, 48],
      '30D': wave(30, 68, 22, 7, 48),
      '90D': wave(13, 71, 16, 9, 48),
    },
    factors: [
      { label: 'Weekend lie-ins', effect: '+71 min drift', tone: 'bad' },
      { label: 'Late group study', effect: '+38 min drift', tone: 'bad' },
      { label: 'Same alarm every day', effect: '-29 min drift', tone: 'good' },
      { label: 'No 8am classes this week', effect: '-18 min drift', tone: 'good' },
    ],
  },
  steps: {
    key: 'steps',
    group: 'activity',
    label: 'Steps',
    caption: 'Today so far',
    hero: '6,420',
    floor: 0,
    format: (v) => Math.round(v).toLocaleString('en-US'),
    baseline: { value: 7050, low: 5800, high: 8300, learnedFrom: '42 days' },
    reliability: {
      level: 'high',
      note: 'Step counts land close on a wrist device. Pushing a trolley or holding a rail undercounts them.',
    },
    source: 'Watch, accelerometer',
    series: {
      '7D': [7200, 7000, 7600, 6900, 7400, 6200, 6420],
      '30D': wave(30, 7000, 1800, 3, 6420),
      '90D': wave(13, 7100, 1200, 6, 6420),
    },
    factors: [
      { label: 'Lecture days', effect: '-1,900 steps', tone: 'bad' },
      { label: 'Walk to campus', effect: '+2,140 steps', tone: 'good' },
      { label: 'Evening walk', effect: '+2,980 steps', tone: 'good' },
      { label: 'Exam week', effect: '-1,100 steps', tone: 'bad' },
    ],
  },
  active: {
    key: 'active',
    group: 'activity',
    label: 'Active minutes',
    caption: 'Today so far',
    hero: '95 min',
    floor: 0,
    format: mins,
    baseline: { value: 82, low: 55, high: 110, learnedFrom: '42 days' },
    reliability: {
      level: 'low',
      note: 'How hard an activity counts as is the weakest reading any wearable makes. Treat it as a rough band.',
    },
    source: 'Watch, intensity estimated',
    series: {
      '7D': [74, 96, 52, 88, 61, 70, 95],
      '30D': wave(30, 80, 26, 5, 95),
      '90D': wave(13, 79, 18, 8, 95),
    },
    factors: [
      { label: 'Exam week', effect: '-24 min', tone: 'bad' },
      { label: 'Rain, stayed in halls', effect: '-31 min', tone: 'bad' },
      { label: 'Gym before 7pm', effect: '+48 min', tone: 'good' },
      { label: 'Walking to campus', effect: '+21 min', tone: 'good' },
    ],
  },
};

export const METRIC_ORDER: readonly MetricKey[] = [
  'rhr',
  'hrv',
  'respiratory',
  'temperature',
  'sleep',
  'consistency',
  'steps',
  'active',
];

export const GROUP_ORDER: readonly MetricGroup[] = ['body', 'sleep', 'activity'];

/** Metric keys bucketed into the three groups, in display order. */
export const METRICS_BY_GROUP = GROUP_ORDER.map((group) => ({
  group,
  label: GROUP_LABEL[group],
  keys: METRIC_ORDER.filter((k) => METRIC_DETAIL[k].group === group),
}));

/**
 * The multi-metric pattern: several readings drifting together over several days.
 * This is the thing a single-metric app cannot show, so it leads the Today screen
 * whenever it is open.
 */
export type PatternChange = {
  key: MetricKey;
  label: string;
  change: string;
  /** Away from the personal normal, or back towards it. */
  direction: 'away' | 'toward';
  /** How far outside the normal band it sits, 0 to 1, for the deviation rail. */
  magnitude: number;
};

export type Pattern = {
  id: string;
  title: string;
  window: string;
  changes: readonly PatternChange[];
  reading: string;
  couldBe: readonly string[];
  suggested: readonly string[];
  /** Named so no one mistakes the pattern for a diagnosis. */
  caution: string;
};

export const PATTERN: Pattern = {
  id: 'nov-23-cluster',
  title: 'Five readings moved together',
  window: 'Over the last 3 days',
  changes: [
    { key: 'rhr', label: 'Resting heart rate', change: '+9 bpm', direction: 'away', magnitude: 0.92 },
    { key: 'hrv', label: 'HRV', change: '-16%', direction: 'away', magnitude: 0.74 },
    { key: 'sleep', label: 'Sleep', change: '-22%', direction: 'away', magnitude: 0.81 },
    { key: 'respiratory', label: 'Respiratory rate', change: '+2 br/min', direction: 'away', magnitude: 0.58 },
    { key: 'active', label: 'Active minutes', change: '-18%', direction: 'away', magnitude: 0.44 },
  ],
  reading:
    'Separately none of these would stand out. Together, and held for three days, several sample readings moved away from their usual range at the same time. The readings alone cannot say why.',
  couldBe: ['Hypothetical: shorter sleep', 'Hypothetical: a busy week', 'Hypothetical: harder exercise', 'Hypothetical: a change in routine'],
  suggested: [
    'See whether the pattern continues for another day or two',
    'Note anything unusual about the past few days in the log',
    'For any health concern, speak to a health professional',
  ],
  caution:
    'These readings describe a change from your own normal. They cannot tell you why it happened, and they are not a diagnosis.',
};

/** Text that must appear anywhere VitaliQ interprets a reading. */
export const SAFETY = {
  short: 'VitaliQ explains your readings. It does not diagnose.',
  long: 'VitaliQ is a wellbeing tool, not a medical device. It compares your readings against your own history and explains what changed. It cannot tell you why a change happened or identify a condition. If you feel unwell, or a change keeps up, speak to a health professional.',
  urgent: 'If you feel faint, breathless or have chest pain, do not wait for a trend. Get medical help.',
} as const;

export type Insight = {
  id: string;
  category: string;
  confidence: string;
  title: string;
  body: string;
  tryThis?: string;
  /** Which of your readings this was drawn from, and the study behind the link. */
  basedOn: readonly MetricKey[];
  evidence?: string;
};

export const INSIGHTS: readonly Insight[] = [
  {
    id: 'late-nights',
    category: 'Sleep',
    confidence: 'Strong · 21 nights',
    title: 'Late nights and deep sleep',
    body: 'On nights after 1am, deep sleep was 31% lower. That happened 4 times in 2 weeks. This shows timing, not a cause.',
    basedOn: ['sleep', 'consistency'],
    evidence: 'Bloomfield et al. 2024',
  },
  {
    id: 'exam-week',
    category: 'Heart',
    confidence: 'Emerging · 4 days',
    title: 'HRV and resting heart rate moved during exam week',
    body: 'HRV is down to 52 ms from 63 ms since Monday, and your resting heart rate is up 9 bpm.',
    basedOn: ['hrv', 'rhr', 'sleep'],
    evidence: 'Bloomfield et al. 2024',
  },
  {
    id: 'training',
    category: 'Activity',
    confidence: 'Moderate · 12 sessions',
    title: 'Training days and sleep',
    body: 'You slept 22 minutes longer on days you trained before 7pm. This shows timing, not a cause.',
    basedOn: ['sleep', 'active'],
  },
];

/** The studies the insight copy leans on, shown in full on the Evidence screen. */
export type Reference = {
  id: string;
  authors: string;
  year: string;
  title: string;
  journal: string;
  doi: string;
  url: string;
  supports: string;
};

export const REFERENCES: readonly Reference[] = [
  {
    id: 'bloomfield-2024',
    authors: 'Bloomfield et al.',
    year: '2024',
    title: 'Predicting stress in first-year college students using sleep data from wearable devices',
    journal: 'PLOS Digital Health, 3(4), e0000473',
    doi: '10.1371/journal.pdig.0000473',
    url: 'https://doi.org/10.1371/journal.pdig.0000473',
    supports:
      'Across 525 first-year students, sleep duration, resting heart rate, HRV and respiratory rate were each associated with perceived stress. An association, not a cause.',
  },
  {
    id: 'doherty-2024',
    authors: 'Doherty et al.',
    year: '2024',
    title: 'Keeping pace with wearables: a living umbrella review of the accuracy of consumer wearable technologies',
    journal: 'Sports Medicine, 54, 2907–2926',
    doi: '10.1007/s40279-024-02077-2',
    url: 'https://doi.org/10.1007/s40279-024-02077-2',
    supports:
      'Across 24 reviews and 430,465 people: heart rate measures well, sleep duration is overcounted, activity intensity carries large errors, and only about 11% of 310 devices were validated for any one reading.',
  },
];

export const ASK_SUGGESTIONS = [
  'Why was Wednesday’s sleep short?',
  'What changed in the last three days?',
  'Am I ready for a hard workout?',
] as const;

/** Sample replies for the suggested questions. A real build streams these from the coach service. */
export const ASK_REPLIES: Record<string, string> = {
  'Why was Wednesday’s sleep short?':
    'You fell asleep at 01:42 before a 9am lecture, and the log shows coffee at 4:40pm. I can tell you what happened, not why.',
  'What changed in the last three days?':
    'Five readings drifted from your normal together: resting heart rate up 9 bpm, HRV down 16%, sleep down 22%, respiratory rate up 2 br/min, activity down 18%. I can tell you what moved, not why.',
  'Am I ready for a hard workout?':
    'VitaliQ does not judge readiness for exercise. In this sample, readiness is 78 and HRV sits above its average.',
  'How is exam week affecting me?':
    'HRV is down 11 ms since Monday. You are falling asleep 40 minutes later.',
};
export const ASK_FALLBACK = 'I can answer from your last 30 days. Try asking about a specific night.';

export type LogCategory = 'sleep' | 'movement' | 'study' | 'stress';

export type LogEntry = {
  id: string;
  time: string;
  title: string;
  detail: string;
  category: LogCategory;
};

export const LOG_SUMMARY = [
  { value: '1h 35m', label: 'Active' },
  { value: '4h 10m', label: 'Study' },
  { value: '7h 12m', label: 'Sleep' },
] as const;

export const LOG_ENTRIES: readonly LogEntry[] = [
  {
    id: 'l1',
    time: '07:48',
    title: 'Woke up',
    detail: '7h 12m asleep · 1h 34m deep',
    category: 'sleep',
  },
  {
    id: 'l2',
    time: '08:32',
    title: 'Walk to campus',
    detail: '21 min · 2,140 steps',
    category: 'movement',
  },
  {
    id: 'l3',
    time: '09:00',
    title: 'Lecture',
    detail: 'From timetable · 1h 50m',
    category: 'study',
  },
  {
    id: 'l4',
    time: '11:15',
    title: 'Raised heart rate at rest',
    detail: '92 bpm for 14 min, no movement',
    category: 'stress',
  },
  {
    id: 'l5',
    time: '13:05',
    title: 'Focused study, library',
    detail: '2h 20m low movement',
    category: 'study',
  },
  {
    id: 'l6',
    time: '16:10',
    title: 'Strength training',
    detail: '48 min · avg 128 bpm',
    category: 'movement',
  },
  {
    id: 'l7',
    time: '18:40',
    title: 'Walk',
    detail: '26 min · 2,980 steps',
    category: 'movement',
  },
];

export const LOG_FILTERS = ['All', 'Movement', 'Study', 'Stress', 'Sleep'] as const;

export const PROFILE = {
  initials: 'AO',
  name: 'Erich Owen',
  program: 'BS Information Technology · Year 3',
} as const;

export const WATCH = {
  name: 'VitaliQ Watch',
  status: 'Synced 2 min ago · 64% battery',
} as const;

/**
 * Where readings can come from. Only one source needs to work for the app to be useful,
 * and no student should have to buy a watch for VitaliQ.
 */
export type SourceState = 'connected' | 'available' | 'unavailable';

export type DataSource = {
  id: string;
  name: string;
  via: string;
  state: SourceState;
  detail: string;
  /** Which of the eight readings this source can supply. */
  provides: readonly MetricKey[];
};

export const SOURCES: readonly DataSource[] = [
  {
    id: 'vitaliq-watch',
    name: 'VitaliQ Watch',
    via: 'Paired directly',
    state: 'connected',
    detail: 'Supplying all eight readings. Last sync 2 min ago.',
    provides: ['rhr', 'hrv', 'respiratory', 'temperature', 'sleep', 'consistency', 'steps', 'active'],
  },
  {
    id: 'health-connect',
    name: 'Health Connect',
    via: 'Android',
    state: 'connected',
    detail: 'Picks up anything else on your phone, including Mi Fitness.',
    provides: ['rhr', 'sleep', 'steps', 'active'],
  },
  {
    id: 'apple-health',
    name: 'Apple Health',
    via: 'Apple Watch',
    state: 'available',
    detail: 'Grant access and your Apple Watch readings flow in.',
    provides: ['rhr', 'hrv', 'respiratory', 'temperature', 'sleep', 'steps', 'active'],
  },
  {
    id: 'fitbit',
    name: 'Fitbit',
    via: 'Fitbit account',
    state: 'available',
    detail: 'Sign in to Fitbit to pull sleep and heart readings.',
    provides: ['rhr', 'hrv', 'respiratory', 'temperature', 'sleep', 'steps', 'active'],
  },
  {
    id: 'garmin',
    name: 'Garmin',
    via: 'Garmin Health',
    state: 'available',
    detail: 'Sign in to Garmin Connect.',
    provides: ['rhr', 'hrv', 'respiratory', 'sleep', 'steps', 'active'],
  },
  {
    id: 'oura',
    name: 'Oura',
    via: 'Oura account',
    state: 'available',
    detail: 'Sign in to Oura to pull ring readings.',
    provides: ['rhr', 'hrv', 'respiratory', 'temperature', 'sleep', 'consistency'],
  },
  {
    id: 'phone',
    name: 'This phone',
    via: 'Built-in sensors',
    state: 'connected',
    detail: 'Steps only. A phone cannot read heart rate, sleep or temperature.',
    provides: ['steps'],
  },
];

/** What you still get with no wearable at all, spelled out rather than hidden. */
export const WITHOUT_WEARABLE = [
  { label: 'Steps and rough activity', available: true },
  { label: 'Study and movement log', available: true },
  { label: 'Sleep, HRV, heart and temperature readings', available: false },
  { label: 'Readiness and multi-metric patterns', available: false },
];

export const DATA_ROWS = [
  { label: 'Units', value: 'Metric' },
  { label: 'Export my data', value: 'CSV' },
] as const;

export type FamilyMember = {
  id: string;
  initials: string;
  nickname: string;
  name: string;
  sees: string;
  /** Latest reading the member shares with you, if any. */
  shared?: { note: string; reading: string };
};

export const FAMILY: readonly FamilyMember[] = [
  {
    id: 'mama',
    initials: 'LS',
    nickname: 'Mama',
    name: 'Lourdes',
    sees: 'Sees readiness, sleep, alerts',
  },
  {
    id: 'papa',
    initials: 'RS',
    nickname: 'Papa',
    name: 'Ramon',
    sees: 'Sees readiness, alerts',
    shared: {
      note: 'Shares heart with you',
      reading: 'Resting HR 66',
    },
  },
  {
    id: 'bea',
    initials: 'BS',
    nickname: 'Ate Bea',
    name: 'Bea',
    sees: 'Sees sleep',
  },
];

export const SHARE_OPTIONS = ['Readiness', 'Sleep', 'Heart', 'Alerts'] as const;

/* ---------------------------------------------------------------------------
 * Notifications
 * ------------------------------------------------------------------------- */

export type AlertKind = 'pattern' | 'summary' | 'data' | 'family';

export type AlertItem = {
  id: string;
  kind: AlertKind;
  time: string;
  title: string;
  body: string;
  unread: boolean;
  /** True when the alert is about a health change rather than an app event. */
  safety?: boolean;
};

export const ALERT_KIND_LABEL: Record<AlertKind, string> = {
  pattern: 'Health change',
  summary: 'Morning summary',
  data: 'Your data',
  family: 'Family',
};

export const ALERTS: readonly AlertItem[] = [
  {
    id: 'a1',
    kind: 'pattern',
    time: '07:52',
    title: 'Five readings moved together',
    body: 'Resting heart rate, HRV, sleep, respiratory rate and activity all drifted from your normal over 3 days.',
    unread: true,
    safety: true,
  },
  {
    id: 'a2',
    kind: 'summary',
    time: '07:48',
    title: 'Readiness 78 this morning',
    body: 'Readings sit close to their usual range. Deep sleep ran 18 minutes above average.',
    unread: true,
  },
  {
    id: 'a3',
    kind: 'data',
    time: 'Yesterday 23:10',
    title: 'No heart readings for 4 hours',
    body: 'Your watch was off your wrist between 18:40 and 22:40. That gap is left out of your baseline rather than guessed at.',
    unread: false,
  },
  {
    id: 'a4',
    kind: 'pattern',
    time: 'Yesterday 11:29',
    title: 'Heart rate raised at rest',
    body: '92 bpm for 14 minutes with no movement, during your 11:15 lecture.',
    unread: false,
    safety: true,
  },
  {
    id: 'a5',
    kind: 'family',
    time: 'Sat 21 Nov',
    title: 'Papa shared his resting heart rate',
    body: 'Ramon is now sharing heart readings with you. You can stop seeing them at any time.',
    unread: false,
  },
  {
    id: 'a6',
    kind: 'summary',
    time: 'Sat 21 Nov',
    title: 'Readiness 86 this morning',
    body: 'Your best night in two weeks. Asleep by 23:40.',
    unread: false,
  },
];

export type AlertPref = {
  kind: AlertKind;
  title: string;
  detail: string;
  /** Health-change alerts stay on. They are never a paid feature and never silenced. */
  locked?: boolean;
};

export const ALERT_PREFS: readonly AlertPref[] = [
  {
    kind: 'pattern',
    title: 'Health changes',
    detail: 'When several readings drift together. Always on, and never behind a subscription.',
    locked: true,
  },
  { kind: 'summary', title: 'Morning summary', detail: 'One notification at wake-up.' },
  { kind: 'data', title: 'Data gaps', detail: 'When your watch stops sending readings.' },
  { kind: 'family', title: 'Family', detail: 'When someone in your circle changes what they share.' },
];

/* ---------------------------------------------------------------------------
 * Demo scenarios
 *
 * The point of VitaliQ is that it spots a change, so a demo has to be able to
 * cause one. Switching scenario rewrites today's readings and the pattern,
 * which is how the app gets shown rather than described.
 * ------------------------------------------------------------------------- */

export type ScenarioId = 'normal' | 'onenight' | 'training' | 'illness' | 'exam' | 'recovery';

export type Scenario = {
  id: ScenarioId;
  label: string;
  blurb: string;
  readiness: { score: number; summary: string };
  /** Seven days of readiness, oldest first, ending on today. */
  week: readonly number[];
  /** Replaces the matching row in TODAY_METRICS. */
  metrics: Partial<Record<MetricKey, { value: string; note: string }>>;
  /** Null when nothing is drifting: the ordinary, and most common, case. */
  pattern: Pattern | null;
};

const ILLNESS_PATTERN: Pattern = {
  id: 'illness-cluster',
  title: 'Four readings moved together',
  window: 'Since yesterday',
  changes: [
    { key: 'temperature', label: 'Skin temperature', change: '+0.9 °C', direction: 'away', magnitude: 0.95 },
    { key: 'respiratory', label: 'Respiratory rate', change: '+1.4 br/min', direction: 'away', magnitude: 0.88 },
    { key: 'rhr', label: 'Resting heart rate', change: '+7 bpm', direction: 'away', magnitude: 0.72 },
    { key: 'hrv', label: 'HRV', change: '-14%', direction: 'away', magnitude: 0.66 },
  ],
  reading:
    'Skin temperature change and respiratory rate rose together overnight, alongside resting heart rate. These sample readings moved at the same time; they do not show why.',
  couldBe: ['Hypothetical: a very warm room', 'Hypothetical: alcohol the night before', 'Hypothetical: hard exercise the day before', 'Hypothetical: the watch worn differently'],
  suggested: [
    'See whether the readings return towards their usual range',
    'Note anything unusual about the past day in the log',
    'For any health concern, speak to a health professional',
  ],
  caution:
    'VitaliQ cannot tell why these readings changed. Skin temperature here is a change from the device baseline, not body temperature, and none of this is a clinical test.',
};

/**
 * Hard training, not illness. Resting heart rate and HRV move the same way they would in the
 * illness scenario, and the readings alone cannot separate the two: the difference is that
 * active minutes run far above normal and sleep is untouched. The reading text says what moved
 * and leaves the cause open, exactly as the engine does.
 */
const TRAINING_PATTERN: Pattern = {
  id: 'training-cluster',
  title: 'Two readings moved together',
  window: 'Over the last 3 days',
  changes: [
    { key: 'rhr', label: 'Resting heart rate', change: '+5 bpm', direction: 'away', magnitude: 0.61 },
    { key: 'hrv', label: 'HRV', change: '-11%', direction: 'away', magnitude: 0.54 },
  ],
  reading:
    'Resting heart rate rose and HRV fell over the same three days, while sleep stayed inside its usual range and active minutes ran well above it. These sample readings moved together; they do not show why.',
  couldBe: [
    'Hypothetical: a heavier training week than usual',
    'Hypothetical: not enough recovery between sessions',
    'Hypothetical: a warm sleeping room',
    'Hypothetical: the watch worn more tightly',
  ],
  suggested: [
    'See whether the readings settle back after an easier day',
    'Note training sessions in the log so the week has context',
    'For any health concern, speak to a health professional',
  ],
  caution:
    'VitaliQ cannot tell why these readings changed. A rise in resting heart rate with a fall in HRV looks the same after hard training as it does for several other reasons, and this is not a clinical test.',
};

/**
 * Readings returning towards the personal baseline. The only scenario whose changes are
 * `direction: 'toward'`, so the deviation rail reads the other way. It exists because an app that
 * only ever reports what went wrong teaches people to dread opening it.
 */
const RECOVERY_PATTERN: Pattern = {
  id: 'recovery-cluster',
  title: 'Three readings moved back',
  window: 'Over the last 3 days',
  changes: [
    { key: 'sleep', label: 'Sleep duration', change: '+1h 24m', direction: 'toward', magnitude: 0.28 },
    { key: 'rhr', label: 'Resting heart rate', change: '-6 bpm', direction: 'toward', magnitude: 0.22 },
    { key: 'hrv', label: 'HRV', change: '+13%', direction: 'toward', magnitude: 0.19 },
  ],
  reading:
    'Sleep duration, resting heart rate and HRV all moved back towards their usual range over three days, after the drift earlier in this sample week.',
  couldBe: [
    'Hypothetical: the earlier week ended and routine returned',
    'Hypothetical: more consistent bed times',
    'Hypothetical: lighter days than the week before',
  ],
  suggested: [
    'Nothing is being flagged. The readings are back inside their usual range',
    'Keep the bed times that worked',
  ],
  caution:
    'VitaliQ cannot tell why these readings changed, in either direction. Returning to a personal range is not a sign of health, only of readings close to their own recent history.',
};

export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'normal',
    label: 'Ordinary week',
    blurb: 'Everything sits inside your normal range.',
    readiness: { score: 78, summary: 'Readings sit close to their usual range. Deep sleep ran 18 minutes above average.' },
    week: READINESS_WEEK,
    metrics: {},
    pattern: null,
  },
  {
    // The restraint case. One reading leaves the range and nothing else does, so the
    // persistence rule (2 of the 3 evaluated days) is not met and `pattern` stays null.
    // This is the most common real result after a late night, and the app says so plainly
    // rather than raising something.
    id: 'onenight',
    label: 'One short night',
    blurb: 'A single late night. Nothing is flagged.',
    readiness: { score: 66, summary: 'One short night, and the other readings stayed inside their usual range. One night on its own is treated as noise.' },
    week: [74, 71, 76, 70, 73, 58, 66],
    metrics: {
      sleep: { value: '5h 41m', note: 'Below your normal, for one night' },
      consistency: { value: '±71m', note: 'One late bed time' },
    },
    pattern: null,
  },
  {
    id: 'training',
    label: 'Hard training block',
    blurb: 'Two readings drift while activity runs high.',
    readiness: { score: 61, summary: 'Resting heart rate and HRV drifted while active minutes ran well above their usual range.' },
    week: [79, 76, 72, 68, 65, 63, 61],
    metrics: {
      rhr: { value: '65 bpm', note: '5 bpm above your normal' },
      hrv: { value: '52 ms', note: '11% below your normal' },
      active: { value: '142 min', note: 'Well above your normal' },
      steps: { value: '14,280', note: 'Above your normal' },
    },
    pattern: TRAINING_PATTERN,
  },
  {
    id: 'exam',
    label: 'Exam week',
    blurb: 'Five readings drift together over three days.',
    readiness: { score: 54, summary: 'Three short nights in a row in this sample.' },
    week: [70, 66, 72, 58, 53, 51, 54],
    metrics: {
      rhr: { value: '69 bpm', note: '9 bpm above your normal' },
      hrv: { value: '49 ms', note: '16% below your normal' },
      respiratory: { value: '16.3 br/min', note: 'Above your normal range' },
      sleep: { value: '5h 08m', note: '22% below your normal' },
      consistency: { value: '±94m', note: 'Bed times all over the place' },
      active: { value: '67 min', note: '18% below your normal' },
    },
    pattern: PATTERN,
  },
  {
    id: 'illness',
    label: 'Temperature and breathing shift',
    blurb: 'Temperature and breathing rise together overnight.',
    readiness: { score: 41, summary: 'Several readings moved away from their usual range at rest.' },
    week: [74, 78, 72, 69, 64, 52, 41],
    metrics: {
      rhr: { value: '67 bpm', note: '7 bpm above your normal' },
      hrv: { value: '50 ms', note: '14% below your normal' },
      respiratory: { value: '15.6 br/min', note: '1.4 br/min above your normal' },
      temperature: { value: '+0.9 °C', note: 'Well above your overnight normal' },
      active: { value: '22 min', note: 'Far below your normal' },
    },
    pattern: ILLNESS_PATTERN,
  },
  {
    // Movement back towards the baseline. Follows the exam week, so the two read as one
    // story when shown in order.
    id: 'recovery',
    label: 'Settling back',
    blurb: 'Readings move back towards your usual range.',
    readiness: { score: 81, summary: 'Sleep, resting heart rate and HRV all moved back towards their usual range over three days.' },
    week: [54, 51, 58, 64, 71, 77, 81],
    metrics: {
      rhr: { value: '61 bpm', note: 'Back inside your normal range' },
      hrv: { value: '63 ms', note: 'Back inside your normal range' },
      sleep: { value: '7h 26m', note: 'Back inside your normal range' },
      consistency: { value: '±38m', note: 'Steadier bed times' },
    },
    pattern: RECOVERY_PATTERN,
  },
];

export const scenarioById = (id: ScenarioId): Scenario =>
  SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0];

/** Today's rows with the active scenario applied over them. */
export function metricsFor(scenario: Scenario): readonly MetricSummary[] {
  return TODAY_METRICS.map((m) => {
    const override = scenario.metrics[m.key];
    return override ? { ...m, ...override } : m;
  });
}

/* ---------------------------------------------------------------------------
 * Onboarding
 * ------------------------------------------------------------------------- */

export const WELCOME_STEPS = [
  {
    id: 'what',
    title: 'You wear the watch. VitaliQ does the reading.',
    body: 'No food diary, no mood slider, no daily questionnaire. VitaliQ takes the eight readings your watch already records and tells you what changed.',
    points: [
      'Nothing to log by hand',
      'Eight readings, looked at together',
      'Written in plain language, not charts you have to decode',
    ],
  },
  {
    id: 'baseline',
    title: 'Against your normal, not anyone else’s.',
    body: 'VitaliQ spends your first two weeks learning what is ordinary for you. After that, a reading only counts as a change when it leaves your own range and stays out.',
    points: [
      'Your range is learned from your own history',
      'One odd morning is treated as noise',
      'A pattern needs several readings moving together',
    ],
  },
  {
    id: 'limits',
    title: 'VitaliQ explains. It does not diagnose.',
    body: 'A watch is not a medical device. VitaliQ tells you what moved and how well that reading is measured, then leaves the rest to you and a professional.',
    points: [
      'Every reading shows how reliable it is',
      'Health alerts are always on, never behind a subscription',
      'If you feel unwell, see someone. Do not wait for a trend.',
    ],
  },
] as const;

/* ---------------------------------------------------------------------------
 * Plans
 *
 * Proposed pricing in pesos for Philippine students. The rule that outranks all
 * of it: essential health information and safety notifications are never behind
 * a paywall, so nothing in SAFETY_ALWAYS_FREE can appear in a paid tier.
 * ------------------------------------------------------------------------- */

export type PlanId = 'free' | 'monthly' | 'annual' | 'institutional';

export type Plan = {
  id: PlanId;
  kicker: string;
  name: string;
  price: string;
  period: string;
  blurb: string;
  features: readonly string[];
  cta: string;
  /** The one a student is steered toward. */
  featured?: boolean;
  /** Shown under the features, for the annual maths. */
  note?: string;
};

export const PLANS: readonly Plan[] = [
  {
    id: 'free',
    kicker: 'Start here',
    name: 'Free',
    price: '₱0',
    period: 'always',
    blurb: 'A useful starting point for students exploring their available health information.',
    features: [
      'Basic health overview',
      'One basic connection where supported',
      'Limited history and basic insights',
    ],
    cta: 'Start free',
  },
  {
    id: 'monthly',
    kicker: 'More personal context',
    name: 'Monthly',
    price: '₱129',
    period: 'month',
    blurb: 'More depth for students who want longer history and more detailed explanations.',
    features: ['Premium analysis', 'Personal baseline', 'Longer history', 'Configurable pattern notices'],
    cta: 'Choose Monthly',
    featured: true,
  },
  {
    id: 'annual',
    kicker: 'Yearly access',
    name: 'Annual',
    price: '₱899',
    period: 'year',
    blurb: 'A proposed annual option for students who prefer yearly access.',
    features: ['Premium features for one year', 'Longer personal history', 'Detailed explanations'],
    note: 'About ₱74.92 a month · about 42% less than 12 monthly payments',
    cta: 'Choose Annual',
  },
  {
    id: 'institutional',
    kicker: 'Institutional access',
    name: 'Campus',
    price: '₱79',
    period: 'student / month',
    blurb: 'A proposed institution-funded route with separate privacy and governance safeguards.',
    features: ['Negotiated campus access', 'Student onboarding', 'Aggregate reporting only if separately governed'],
    cta: 'Talk to us',
  },
];

/** Never behind a paywall, on any tier. The product concept states this outright. */
export const SAFETY_ALWAYS_FREE = [
  'Health-change notifications',
  'The limits on every reading',
  'Advice to see a professional',
  'Export and delete your data',
] as const;
