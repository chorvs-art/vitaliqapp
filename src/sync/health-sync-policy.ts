/**
 * Health-data sync policy: the single switch that says whether health data may leave the phone.
 *
 * Current state: DISABLED. Health readings and everything derived from them (daily metrics,
 * baselines, findings, co-occurrences, interpretations, health-change notification text) stay on
 * this device.
 *
 * Why: the direct phone-to-Supabase health upload added in the Supabase merge (src/sync/push.ts)
 * does not follow the system map. The intended path is wearable sources -> FastAPI ingestion API ->
 * PostgreSQL + pgvector -> server worker -> phone. That API does not exist yet and its request
 * contract has not been agreed, so no health upload path is active and none is built here.
 *
 * What still reaches the account server when signed in (none of it health data):
 * - the email address and session used to sign in (Supabase Auth),
 * - app preferences (exam mode, morning summary, research, family monitoring, onboarding done),
 * - this device's push-notification token,
 * - invite codes, shares and account-deletion requests the person starts themselves.
 *
 * Pure module: no React Native or Supabase imports, so the Node self-tests can load it.
 */

/** False until a FastAPI ingestion contract exists. Do not flip this to re-enable src/sync/push.ts. */
export const HEALTH_SYNC_ENABLED: boolean = false;

export const HEALTH_SYNC_DISABLED_REASON =
  'Health-data sync is disabled pending the server ingestion API. Health data stays on this device.';

/**
 * User-facing disclosure text. Screens import these so the copy cannot drift from the behaviour
 * above. Each one says what does leave the phone, not only what does not.
 */
export const DISCLOSURE = {
  /** Sign-in screen, while signed in. */
  signedIn:
    'Your health readings and the analysis of them stay on this phone; they are not uploaded. Your account keeps your email address, your app preferences and this phone’s notification token. Signing out stops that and does not delete anything on this phone.',
  /** Sign-in screen, before signing in. */
  signInSubtitle: 'Keeps your app preferences across phones and lets you use family invites.',
  /** Sign-in screen, when the build has no account server configured. */
  noServer:
    'Your readings, baselines and findings are all worked out on this phone, so the app works without one. In this build, signing in would keep only your email address, app preferences and family invites. Health readings stay on this phone either way.',
  /** Settings account row, signed out. */
  settingsSignedOut: 'Keeps your preferences on a new phone',
  /** Developer diagnostics screen. */
  devScreen:
    'In this build, health records are read on this phone and analysed in memory. Neither the records nor the analysis are uploaded to a VITALIQ server or any other service. If you are signed in, only account details and app preferences reach the account server.',
  /** Invite sheet: nothing new is uploaded, but rows from earlier builds may still be shared. */
  inviteNoData:
    'New readings and analysis are no longer uploaded from this phone. Anything an earlier version uploaded may still be visible to people you share with. Revoking a share ends that person’s access straight away, and so does asking to delete your account.',
  /** Settings account-deletion confirmation. */
  deleteAccount:
    'Family sharing, uploads and nightly analysis stop straight away. Your account and anything stored with it on the server are erased after a 30-day grace period; you can export it before then. Signing in again does not cancel this. Health readings on this phone and in Health Connect are not deleted by this request.',
  /** Settings, after deletion has been requested. Follows "Your account is erased on <date>." */
  deletionScheduledNote:
    'Sharing has already stopped. Signing in again does not cancel this. Health readings on this phone and in Health Connect are not deleted.',
} as const;
