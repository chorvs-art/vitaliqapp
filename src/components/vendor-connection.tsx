import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import {
  disconnectVendor,
  listConnections,
  openSignup,
  pullNow,
  startConnect,
  verifyConnection,
  type VendorProvider,
  type VendorStatus,
} from '@/api/connections';
import { apiConfigured } from '@/api/config';
import { AppText } from '@/components/ui/app-text';
import { radius, space } from '@/constants/theme';
import { useColors } from '@/state/theme';
import { metricName } from '@/sync/server-results-format';
import type { HealthMetricKey } from '@/health/health-data.types';

/**
 * Connect, verify and disconnect a vendor account (Google Health). Shown only after the person
 * agreed to the purpose for that source. "Connected" is shown only when the server has verified
 * the account (Google Health identity call), never because the browser came back.
 */

const ERROR_TEXT: Record<string, string> = {
  provider_not_configured: 'Not available yet: the VITALIQ server is not set up for Google Health.',
  consent_required: 'Agree to the purpose above first.',
  not_configured: 'This build is not connected to the VITALIQ server.',
  signed_out: 'Sign in first.',
  scopes_missing: 'No health permissions were granted on Google’s page, so nothing was connected.',
  declined: 'You cancelled on Google’s page. Nothing was connected.',
  invalid_state: 'That sign-in link expired or was already used. Try again.',
  vendor_error: 'Google did not accept the sign-in. Try again later.',
  reauthorize_required: 'Google no longer accepts the stored permission. Connect again.',
  rate_limited: 'Google is limiting requests right now. VITALIQ will try again later.',
};

const say = (code: string | null) => (code ? (ERROR_TEXT[code] ?? 'Something went wrong. Try again.') : null);

export function VendorConnection({ provider }: { provider: VendorProvider }) {
  const colors = useColors();
  const [state, setState] = useState<VendorStatus | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'connecting' | 'verifying' | 'pulling' | 'disconnecting'>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (!apiConfigured) return;
    let alive = true;
    listConnections().then((r) => {
      if (!alive) return;
      if (r.ok) {
        setState(r.value.find((c) => c.provider === provider) ?? null);
      } else {
        setMessage(say(r.error) ?? 'Could not reach the VITALIQ server.');
      }
    });
    return () => {
      alive = false;
    };
  }, [provider, attempt]);

  if (!apiConfigured) {
    return (
      <AppText variant="caption" color={colors.muted}>
        {say('not_configured')}
      </AppText>
    );
  }

  const connect = async () => {
    setBusy('connecting');
    setMessage(null);
    const r = await startConnect(provider);
    setBusy(null);
    if (!r.ok) setMessage(say(r.error));
    else if (r.value !== 'connected' && r.value !== 'account_not_linked' && r.value !== 'cancelled') setMessage(say(r.value));
    reload(); // the server's verified state decides what is shown, not the redirect
  };

  const verify = async () => {
    setBusy('verifying');
    const r = await verifyConnection(provider);
    setBusy(null);
    if (!r.ok) setMessage(say(r.error));
    reload();
  };

  const pull = async () => {
    setBusy('pulling');
    setMessage(null);
    const r = await pullNow(provider);
    setBusy(null);
    setMessage(r.ok ? `Checked Google Health. ${r.value} new readings stored.` : say(r.error));
    reload();
  };

  const disconnect = () =>
    Alert.alert(
      'Disconnect Google Health?',
      'VITALIQ stops fetching readings and asks Google to remove its permission. Readings already stored stay until you delete them with your account.',
      [
        { text: 'Keep connected', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () => {
            setBusy('disconnecting');
            void disconnectVendor(provider).then((r) => {
              setBusy(null);
              if (!r.ok) setMessage(say(r.error));
              reload();
            });
          },
        },
      ],
    );

  const button = (label: string, onPress: () => void, filled = true, disabled = false) => (
    <Pressable
      key={label}
      role="button"
      aria-label={label}
      disabled={disabled || busy !== null}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: colors.accent,
        backgroundColor: filled ? colors.accent : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled || busy !== null ? 0.4 : pressed ? 0.7 : 1,
      })}>
      <AppText variant="captionStrong" color={filled ? colors.onIndigo : colors.accentText}>
        {label}
      </AppText>
    </Pressable>
  );

  const status = state?.status ?? 'not_connected';
  return (
    <View style={{ gap: space.sm, marginTop: space.sm }}>
      {state && !state.configured ? (
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {say('provider_not_configured')}
        </AppText>
      ) : null}

      {status === 'not_connected' || status === 'pending' ? (
        <>
          <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
            You need a Google Health profile linked to your Google account (Fitbit and Pixel Watch owners get one when
            they move to Google). Google’s own page opens in your browser; you choose which permissions to grant.
          </AppText>
          {button(busy === 'connecting' ? 'Waiting for Google…' : 'Connect Google Health', () => void connect(), true, !state?.configured)}
        </>
      ) : null}

      {status === 'account_not_linked' ? (
        <>
          <AppText variant="captionStrong" color={colors.accentText} style={{ lineHeight: 19 }}>
            Signed in, but this Google account has no Google Health profile yet. Nothing is fetched until it does.
          </AppText>
          {state?.signupUrl ? button('Set up Google Health', () => void openSignup(state.signupUrl as string), false) : null}
          {button(busy === 'verifying' ? 'Checking…' : 'I have set it up: check again', () => void verify())}
        </>
      ) : null}

      {status === 'connected' && state ? (
        <>
          <AppText variant="captionStrong" color={colors.good}>
            Connected and verified with Google Health.
          </AppText>
          <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
            Covers: {state.metrics.length ? state.metrics.map((m) => metricName(m as HealthMetricKey)).join(', ') : 'nothing (no permissions granted)'}
          </AppText>
          <AppText variant="caption" color={colors.muted}>
            {state.lastSyncAt ? `Last stored ${new Date(state.lastSyncAt).toLocaleString()}.` : 'Nothing stored yet.'}
            {state.lastError ? ` Last attempt: ${say(state.lastError)}` : ''}
          </AppText>
          {button(busy === 'pulling' ? 'Fetching…' : 'Fetch now', () => void pull(), false)}
          {button(busy === 'disconnecting' ? 'Disconnecting…' : 'Disconnect', disconnect, false)}
        </>
      ) : null}

      {message ? (
        <AppText variant="caption" color={colors.accentText} style={{ lineHeight: 19 }} accessibilityLiveRegion="polite">
          {message}
        </AppText>
      ) : null}
    </View>
  );
}
