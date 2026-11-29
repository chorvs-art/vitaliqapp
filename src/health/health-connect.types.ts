/**
 * Shared shape of the Health Connect integration status. Both platform files return this,
 * so screens never need to know which implementation they were bundled with.
 *
 * Nothing here reads health records or requests permissions. It only answers: is the
 * Health Connect provider on this device, and did the native client start?
 */

export type HealthConnectAvailability =
  /** The provider is installed and up to date. */
  | 'available'
  /** The provider is installed but too old, or must be updated from the Play Store. */
  | 'update-required'
  /** No usable provider on this device. */
  | 'unavailable'
  /** iOS or web: Health Connect is Android only. */
  | 'unsupported-platform'
  /** The status call failed, so availability could not be determined. */
  | 'unknown';

export type HealthConnectStatus = {
  platform: string;
  availability: HealthConnectAvailability;
  /** The raw value from getSdkStatus(), or null when it was never returned. */
  sdkStatus: number | null;
  /** Readable name for sdkStatus. */
  sdkStatusLabel: string;
  /** True only when the native initialize() call itself returned true. */
  initialized: boolean;
  /** Message from the step that failed, if any. */
  error: string | null;
  /** ISO time the check finished. */
  checkedAt: string;
};

export const AVAILABILITY_LABEL: Record<HealthConnectAvailability, string> = {
  available: 'Available',
  'update-required': 'Provider update required',
  unavailable: 'Not available on this device',
  'unsupported-platform': 'Not supported on this platform',
  unknown: 'Could not be determined',
};

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return typeof e === 'string' ? e : 'Unknown error';
}
