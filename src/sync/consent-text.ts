/**
 * Purpose statement shown before a person agrees to store a source's readings with their account
 * (NFR-13, RA 10173: consent per source, stated purpose, export and deletion). The version is
 * stored with every grant, so a later wording change can ask again instead of silently relying
 * on agreement to different words. Any change to the text below needs a new version.
 *
 * Prototype wording: it has not been reviewed by a lawyer or a data protection officer.
 * Pure module, so the Node self-tests can check it.
 */
import type { HealthMetricKey } from '../health/health-data.types';

export const CONSENT_PURPOSE_VERSION = '2026-11-30.2';

export type ConsentProvider = 'health_connect' | 'healthkit' | 'google_health' | 'garmin' | 'oura';

export type ProviderInfo = {
  provider: ConsentProvider;
  name: string;
  /** null when the source can be offered in this build; otherwise why it cannot. */
  unavailable: string | null;
  metrics: HealthMetricKey[];
};

const HC_METRICS: HealthMetricKey[] = [
  'restingHeartRate',
  'heartRate',
  'hrvRmssd',
  'respiratoryRate',
  'skinTemperature',
  'sleepSession',
  'steps',
];

export function providers(platform: string): ProviderInfo[] {
  return [
    {
      provider: 'health_connect',
      name: 'Health Connect',
      unavailable: platform === 'android' ? null : 'Health Connect is on Android phones only.',
      metrics: HC_METRICS,
    },
    {
      provider: 'healthkit',
      name: 'Apple Health',
      unavailable: 'Not available in this build. Reading Apple Health needs the iOS app, which is not built yet.',
      metrics: HC_METRICS,
    },
    {
      // Fitbit and Pixel Watch data. The old Fitbit Web API was turned off on 2 November 2026.
      provider: 'google_health',
      name: 'Google Health (Fitbit, Pixel Watch)',
      unavailable: null,
      metrics: ['restingHeartRate', 'hrvRmssd', 'respiratoryRate', 'skinTemperature', 'sleepSession', 'steps'],
    },
    {
      provider: 'garmin',
      name: 'Garmin',
      unavailable: 'Not available yet. Garmin has to approve VITALIQ as a developer app first.',
      metrics: [],
    },
    {
      provider: 'oura',
      name: 'Oura',
      unavailable: 'Not available yet. Oura has to approve VITALIQ as a developer app first.',
      metrics: [],
    },
  ];
}

/** The purpose statement, as paragraphs. */
export function purposeText(name: string, provider: ConsentProvider = 'health_connect'): string[] {
  const what =
    provider === 'google_health'
      ? `What: readings from your ${name} account - resting heart rate, heart rate variability, breathing rate, nightly skin temperature change, sleep and steps - with the app and device that recorded each one. The VITALIQ server fetches them from Google with the permissions you grant on Google's own sign-in page; your Google sign-in is kept on our server and never on this phone.`
      : `What: the ${name} readings you have allowed VITALIQ to read on this phone - heart rate, resting heart rate, heart rate variability, breathing rate, skin temperature change, sleep and steps - with the app and device that recorded each one.`;
  return [
    what,
    'Why: to build your personal baselines over the last 42 days, notice when several readings change together for several days, and tell you. Only for you, and for family members you choose to share with.',
    'Where: stored with your VITALIQ account on our server. It is not sold, not used for advertising and not shared with anyone you have not invited.',
    'How long: detailed readings are kept for 90 days, then reduced to hourly values. Daily values are kept while your account exists.',
    'Your choice: you can withdraw this at any time. Withdrawing stops new uploads and nightly analysis straight away. It does not delete what is already stored; you can export it, or delete your account to erase it.',
  ];
}
