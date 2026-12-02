/**
 * One collection from the paired watch, turned into a result the screens can render.
 *
 * It holds the last sync so a poll that brings nothing new costs nothing: the watch answers
 * "still revision 7" and the previous analysis is reused untouched, rather than the same
 * readings being re-analysed four times a minute.
 */
import { analyseRead, result, type LiveResult } from '@/health/pipeline';

import { acknowledge, sync, type LinkFailure, type LinkResult } from './link-client';
import type { WatchStatus, WatchSync } from './link-protocol';
import { permissionsFromWatch, readReportFromWatch } from './to-read-report';

export type DeviceState = {
  /** The analysed result, or null before the first successful collection. */
  live: LiveResult | null;
  /** What the watch last said about itself, kept even when a later poll fails. */
  device: WatchStatus | null;
  /** Revision of the readings currently analysed. */
  revision: number;
};

export const EMPTY_DEVICE: DeviceState = { live: null, device: null, revision: 0 };

/** The phase a link failure puts the device source into. */
function phaseFor(reason: LinkFailure) {
  switch (reason) {
    case 'unreachable':
      return 'out-of-range' as const;
    case 'pair-required':
      return 'not-paired' as const;
    default:
      return 'error' as const;
  }
}

const MESSAGES: Record<LinkFailure, string> = {
  'not-configured': 'This build has no device link.',
  unreachable: 'The watch did not answer. It may be out of range or switched off.',
  'not-a-watch': 'Something answered at that address, but it is not a VITALIQ Band.',
  'pair-required': 'This phone is no longer paired with the watch.',
  'wrong-code': 'That pairing code was not accepted.',
  'pairing-locked': 'Too many wrong codes. The watch has paused pairing for two minutes.',
  refused: 'The watch refused the request.',
};

export function failureMessage(reason: LinkFailure): string {
  return MESSAGES[reason];
}

/**
 * Collect once. `previous` is this phone's current state; when the watch reports the same
 * revision, the previous result is returned as-is apart from the refreshed device status.
 */
export async function collect(token: string, previous: DeviceState): Promise<DeviceState> {
  const response: LinkResult<WatchSync> = await sync(token, previous.revision);

  if (!response.ok) {
    return {
      ...previous,
      // The readings already collected are kept: a watch that walked out of range has not
      // unmeasured last night. The phase says the link is down, and the freshness line on
      // screen says how old the readings are.
      live: result('device', phaseFor(response.reason), {
        permissions: previous.live?.permissions ?? null,
        read: previous.live?.read ?? null,
        analysis: previous.live?.analysis ?? null,
        interpretation: previous.live?.interpretation ?? null,
        error: failureMessage(response.reason),
      }),
    };
  }

  const { value } = response;

  if (!value.changed) {
    // Nothing new. Keep the analysis; refresh only what the watch said about itself.
    return { ...previous, device: value.device, revision: value.revision };
  }

  // A watch that is not being worn has not measured anything. It reports no readings at all,
  // and the app says so rather than showing yesterday's numbers as though they were current.
  if (!value.device.worn && value.readings.length === 0) {
    const state: DeviceState = {
      live: result('device', 'not-worn', {
        error: 'The watch is not on a wrist, so it is not recording.',
      }),
      device: value.device,
      revision: value.revision,
    };
    void acknowledge(token, value.revision);
    return state;
  }

  const readAt = new Date().toISOString();
  const read = readReportFromWatch(value, readAt);
  const permissions = permissionsFromWatch(value.readings, readAt);
  const analysed = analyseRead('device', read, permissions);

  void acknowledge(token, value.revision);
  return { live: analysed, device: value.device, revision: value.revision };
}
