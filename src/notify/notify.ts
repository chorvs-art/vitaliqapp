/**
 * Notification delivery (FR-14, NFR-29).
 *
 * Design decision worth stating: health-change alerts are delivered as LOCAL
 * notifications, not push.
 *
 * The engine runs on this phone. It already knows, the moment a read finishes,
 * whether something moved against the student's baseline. Routing that through
 * a server so the server can push it back would add an account requirement, a
 * network dependency and a delay to the one feature that must never be
 * unavailable. A local notification fires offline, with no account, in Expo Go,
 * and cannot be lost by a push service.
 *
 * Push token registration is still here, because a future server-side finding
 * (a vendor nightly pull, a family alert) has no other way in. But nothing in
 * the health-change path depends on it.
 *
 * FR-14 says these cannot be switched off or paywalled. There is therefore no
 * preference consulted here and no subscription check - and no column in the
 * database to hold one.
 */
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
// Named import: the enum is re-exported from the package root, but through a
// chain the linter's namespace resolution cannot follow.
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { registerDeviceToken, removeDeviceToken } from '@/api/account';
import type { IntelligenceReport } from '@/health/intelligence/types';
import type { InterpretationReport } from '@/health/interpretation/types';
import { supabase } from '@/lib/supabase';
import { HEALTH_SYNC_ENABLED } from '@/sync/health-sync-policy';

/** Android channel for findings. Created before any token request (Android 13+). */
const CHANNEL_ID = 'health-changes';

/**
 * How a notification behaves when it arrives while the app is open.
 * `shouldShowAlert` is deprecated in SDK 58; banner and list replaced it.
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export type NotifyPermission = 'granted' | 'denied' | 'undetermined';

export async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Health changes',
    importance: AndroidImportance.DEFAULT,
    // No vibration pattern and no sound: a reading that moved is not an
    // emergency, and a buzz at 3am over a heart-rate drift would be wrong.
    vibrationPattern: [0, 120],
    enableVibrate: true,
  });
}

export async function getPermission(): Promise<NotifyPermission> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
}

/** Only call from an explicit user action, never on launch. */
export async function requestPermission(): Promise<NotifyPermission> {
  await ensureChannel();
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
}

/**
 * Fire a local notification now. Returns the identifier, or null when
 * permission is missing - it never asks for permission as a side effect.
 */
export async function notifyNow(title: string, body: string): Promise<string | null> {
  if ((await getPermission()) !== 'granted') return null;
  await ensureChannel();
  return Notifications.scheduleNotificationAsync({
    content: { title, body, ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}) },
    // null trigger = deliver immediately.
    trigger: null,
  });
}

/**
 * Turns a finished analysis into at most one notification.
 *
 * One, not one per finding: five metrics drifting together is a single thing
 * that happened, and five separate buzzes would train the student to swipe them
 * all away. The co-occurrence wins when there is one, because it is the finding
 * the product exists to surface.
 *
 * Only interpretations that passed the safety gate are used for the text, so a
 * withheld explanation can never reach a notification.
 */
export function summariseForNotification(
  analysis: IntelligenceReport,
  interpretation: InterpretationReport | null,
): { title: string; body: string } | null {
  const passed = interpretation?.items.filter((i) => i.status === 'ok') ?? [];

  const co = passed.find((i) => i.kind === 'co_occurrence');
  if (co) {
    return {
      title: `${co.metrics.length} readings moved together`,
      body: co.whatChanged ?? co.summary,
    };
  }

  // There is no 'persistence' interpretation kind. A repeated change is a
  // deviation whose engine persistence classification says so, which is why
  // this reads derivedFrom rather than the kind.
  const repeated = passed.find(
    (i) => i.kind === 'deviation' && i.derivedFrom.persistence?.classification === 'repeated',
  );
  if (repeated) {
    return {
      title: 'A change has repeated',
      body: repeated.persistenceText ?? repeated.whatChanged ?? repeated.summary,
    };
  }

  const deviation = passed.find((i) => i.kind === 'deviation');
  if (deviation) {
    return {
      title: 'One reading moved from your normal',
      body: deviation.whatChanged ?? deviation.summary,
    };
  }

  // No findings is not news. Nothing is sent.
  if (analysis.deviations.length === 0) return null;

  // Deviations exist but every interpretation was withheld: say only what is
  // certain, and never guess at what it meant.
  return {
    title: 'Something changed in your readings',
    body: 'Open VitaliQ to see which measurement moved and what it does and does not mean.',
  };
}

/**
 * DEPRECATED - disabled pending the server ingestion API (see src/sync/health-sync-policy.ts).
 *
 * Mirrored a delivered notification into the account. A health_change notification's text is
 * derived from the person's findings, so it is health data and must not leave the phone while
 * health sync is disabled. No caller remains; the guard keeps any new caller inert.
 */
export async function recordNotification(title: string, body: string): Promise<void> {
  if (!HEALTH_SYNC_ENABLED) return;
  if (!supabase) return;
  try {
    await supabase.rpc('enqueue_notification', {
      p_kind: 'health_change',
      p_title: title,
      p_body: body,
    });
  } catch {
    // Intentionally silent: see above.
  }
}

/**
 * Registers this device for server-sent notifications. Safe to call when
 * signed out - it simply does nothing.
 */
export async function registerPushToken(userId: string | null): Promise<void> {
  if (!userId || !supabase) return;
  // A simulator has no push token to give.
  if (!Device.isDevice) return;
  if ((await getPermission()) !== 'granted') return;

  try {
    // Must come before the token request on Android 13+.
    await ensureChannel();

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return; // Without it the call rejects; nothing to do.

    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;

    // Through the API (0026): the server ties the token to the signed-in account, and moves it
    // from any account previously signed in on this phone.
    await registerDeviceToken(token.data, Platform.OS);
  } catch {
    // Offline, no network permission, or a service outage. Local notifications
    // are unaffected, which is why this is not surfaced.
  }
}

/**
 * Stops server notifications on this device for the signed-in account. Called before signing
 * out, so the next person on this phone never receives the previous account's alerts.
 */
export async function unregisterPushToken(): Promise<void> {
  if (!supabase || !Device.isDevice) return;
  try {
    if ((await getPermission()) !== 'granted') return;
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return;
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    await removeDeviceToken(token.data);
  } catch {
    // Offline: the token moves to the next account that signs in on this phone anyway.
  }
}
