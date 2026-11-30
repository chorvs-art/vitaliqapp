import { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Divider, SectionLabel } from '@/components/ui/screen';
import { PAGE_X, radius, space } from '@/constants/theme';
import { useAuth } from '@/state/auth';
import { useColors } from '@/state/theme';
import { grantConsent, readConsents, withdrawConsent, type ConsentState } from '@/sync/consent';
import { providers, purposeText, type ConsentProvider, type ProviderInfo } from '@/sync/consent-text';
import { HEALTH_SYNC_ENABLED } from '@/sync/health-sync-policy';

import { VendorConnection } from './vendor-connection';

/**
 * Per-source consent and sync status (FR-1, FR-23, NFR-13). Each source says whether the person
 * has agreed to store its readings with their account, for what purpose, and when it last
 * synced. Agreeing does not by itself upload anything: uploads also need health sync to be
 * switched on in the build, and the screen says so.
 */
export function SourceConsentSection() {
  const colors = useColors();
  const { status, userId } = useAuth();
  const [states, setStates] = useState<Partial<Record<ConsentProvider, ConsentState>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ConsentProvider | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    readConsents(userId).then((r) => {
      if (!alive) return;
      if (r.ok) {
        setStates(r.value);
        setError(null);
      } else {
        setError('Could not reach your account. Consent choices cannot be shown or changed until it is reachable.');
      }
    });
    return () => {
      alive = false;
    };
  }, [userId, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  const act = async (p: ProviderInfo, action: 'grant' | 'withdraw' | 'renew') => {
    if (!userId) return;
    setBusy(p.provider);
    if (action !== 'grant') {
      const w = await withdrawConsent(userId, p.provider);
      if (!w.ok) setError('Could not withdraw. Nothing was changed. Try again.');
    }
    if (action !== 'withdraw') {
      const g = await grantConsent(userId, p.provider, p.metrics);
      if (!g.ok) setError('Could not record your agreement. Nothing was stored. Try again.');
    }
    setBusy(null);
    reload();
  };

  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section, gap: space.sm }}>
      <SectionLabel>Storing readings with your account</SectionLabel>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        {HEALTH_SYNC_ENABLED
          ? 'Readings from a source are stored with your account only after you agree below.'
          : 'Uploads are switched off in this build, so nothing is stored with your account yet, whatever you choose here. Your choice is kept for when they are switched on.'}
      </AppText>
      {status !== 'signed-in' ? (
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {status === 'unconfigured'
            ? 'This build has no account server. Readings stay on this phone.'
            : 'Sign in to choose which sources may store readings with your account. Readings stay on this phone until then.'}
        </AppText>
      ) : error ? (
        <View style={{ gap: space.xs }}>
          <AppText variant="caption" color={colors.accentText} style={{ lineHeight: 19 }}>
            {error}
          </AppText>
          <Pressable role="button" aria-label="Try again" onPress={reload} style={{ minHeight: 44, justifyContent: 'center' }}>
            <AppText variant="captionStrong" color={colors.indigo}>
              Try again
            </AppText>
          </Pressable>
        </View>
      ) : !states ? (
        <AppText variant="caption" color={colors.muted}>
          Loading your choices…
        </AppText>
      ) : null}
      {providers(Platform.OS).map((p, i) => (
        <View key={p.provider}>
          {i > 0 ? <Divider /> : null}
          <ProviderRow
            info={p}
            state={states?.[p.provider] ?? null}
            canAct={status === 'signed-in' && !!states && !error && busy === null}
            busy={busy === p.provider}
            onAct={(a) => void act(p, a)}
          />
        </View>
      ))}
    </View>
  );
}

function ProviderRow({
  info,
  state,
  canAct,
  busy,
  onAct,
}: {
  info: ProviderInfo;
  state: ConsentState | null;
  canAct: boolean;
  busy: boolean;
  onAct: (action: 'grant' | 'withdraw' | 'renew') => void;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const active = !!state?.active;
  const synced = state?.lastSyncAt
    ? `Last synced ${new Date(state.lastSyncAt).toLocaleString()}.`
    : 'Never synced with your account.';
  return (
    <View style={{ paddingVertical: space.lg, gap: space.xs }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
        <AppText variant="bodyStrong">{info.name}</AppText>
        <AppText variant="captionStrong" color={active ? colors.good : colors.muted}>
          {info.unavailable ? 'Not available' : active ? 'Agreed' : 'Not agreed'}
        </AppText>
      </View>
      {info.unavailable ? (
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {info.unavailable}
        </AppText>
      ) : (
        <>
          <AppText variant="caption" color={colors.muted}>
            {active && state?.grantedAt ? `Agreed ${new Date(state.grantedAt).toLocaleDateString()}. ` : ''}
            {synced}
          </AppText>
          {state?.outdated ? (
            <AppText variant="caption" color={colors.accentText} style={{ lineHeight: 19 }}>
              The wording has changed since you agreed. Nothing new is stored until you read and agree again.
            </AppText>
          ) : null}
          <Pressable
            role="button"
            aria-expanded={open}
            aria-label={open ? 'Hide what you are agreeing to' : 'Read what you are agreeing to'}
            onPress={() => setOpen((v) => !v)}
            style={{ minHeight: 44, justifyContent: 'center' }}>
            <AppText variant="captionStrong" color={colors.indigo}>
              {open ? 'Hide what you are agreeing to' : 'Read what you are agreeing to'}
            </AppText>
          </Pressable>
          {open
            ? purposeText(info.name, info.provider).map((t) => (
                <AppText key={t} variant="caption" style={{ lineHeight: 19 }}>
                  {t}
                </AppText>
              ))
            : null}
          {canAct || busy ? (
            <View style={{ gap: space.sm }}>
              {(active ? (state?.outdated ? (['renew', 'withdraw'] as const) : (['withdraw'] as const)) : (['grant'] as const)).map(
                (action) => {
                  const needsReading = action !== 'withdraw' && !open;
                  const filled = action !== 'withdraw';
                  const label =
                    action === 'withdraw' ? 'Withdraw' : action === 'renew' ? 'Agree to the new wording' : 'I agree';
                  return (
                    <Pressable
                      key={action}
                      role="button"
                      aria-label={action === 'withdraw' ? `Withdraw agreement for ${info.name}` : `${label}: store ${info.name} readings`}
                      disabled={busy || needsReading}
                      onPress={() => onAct(action)}
                      style={({ pressed }) => ({
                        minHeight: 48,
                        borderRadius: radius.pill,
                        borderWidth: 1,
                        borderColor: colors.indigo,
                        backgroundColor: filled ? colors.indigo : 'transparent',
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: busy || needsReading ? 0.4 : pressed ? 0.7 : 1,
                      })}>
                      <AppText variant="captionStrong" color={filled ? colors.onIndigo : colors.indigo}>
                        {busy ? 'Saving…' : label}
                      </AppText>
                    </Pressable>
                  );
                },
              )}
            </View>
          ) : null}
          {info.provider === 'google_health' && active && !state?.outdated ? <VendorConnection provider="google_health" /> : null}
          {(!active || state?.outdated) && canAct && !open ? (
            <AppText variant="caption" color={colors.muted}>
              Read what you are agreeing to before you can agree.
            </AppText>
          ) : null}
        </>
      )}
    </View>
  );
}
