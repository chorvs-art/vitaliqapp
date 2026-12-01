import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { StreamCard } from '@/components/account-results';
import { AppText } from '@/components/ui/app-text';
import { Card, Divider } from '@/components/ui/screen';
import { PAGE_X, radius, space } from '@/constants/theme';
import type { MetricKey } from '@/lib/database.types';
import { useAuth } from '@/state/auth';
import { useColors } from '@/state/theme';
import { isLiveInvite, metricName, type StreamHistory } from '@/sync/server-results-format';
import {
  listInvites,
  listShares,
  prettyCode,
  readMyAuditLog,
  revokeInvite,
  readSharedStreams,
  revokeShare,
  setShareMetrics,
  type AuditEntry,
  type Invite,
  type Share,
} from '@/sync/sharing';

/**
 * Real family sharing on the account (FR-16, FR-25, NFR-12, NFR-14). People are shown by when
 * they joined, not by email: the server does not reveal one person's address to another.
 */

const SHAREABLE: MetricKey[] = ['restingHeartRate', 'hrvRmssd', 'respiratoryRate', 'skinTemperature', 'sleepSession', 'steps'];

const day = (iso: string) => new Date(iso).toLocaleDateString();

type Data = { byMe: Share[]; withMe: Share[]; views: AuditEntry[]; invites: Invite[] };

/** `refreshKey` changes when the screen issues a new invite, so the list reloads. */
export function AccountSharing({ refreshKey = 0 }: { refreshKey?: number }) {
  const colors = useColors();
  const { status, userId } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    Promise.all([listShares(userId), readMyAuditLog(100), listInvites()]).then(([shares, audit, invites]) => {
      if (!alive) return;
      if (!shares.ok) {
        setError(true);
        return;
      }
      setError(false);
      setData({
        byMe: shares.value.sharedByMe,
        withMe: shares.value.sharedWithMe,
        // Reads of my data by someone else (the owner-visible half of NFR-12).
        views: audit.ok ? audit.value.filter((a) => a.action.startsWith('shared.') && a.action.endsWith('.read') && a.actorId !== userId) : [],
        invites: invites.ok ? invites.value.filter((i) => isLiveInvite(i)) : [],
      });
    });
    return () => {
      alive = false;
    };
  }, [userId, attempt, refreshKey]);

  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl, gap: space.sm }}>
      <AppText variant="heading" role="heading" aria-level={2}>
        Sharing on your account
      </AppText>
      <Card style={{ gap: space.sm, padding: space.lg }}>
      {status !== 'signed-in' ? (
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          {status === 'unconfigured'
            ? 'This build has no account server, so nothing can be shared.'
            : 'Sign in to share chosen readings with family, or to see what they share with you.'}
        </AppText>
      ) : error ? (
        <View style={{ gap: space.xs }}>
          <AppText variant="caption" color={colors.danger}>
            Could not reach your account. Sharing cannot be shown or changed until it is reachable.
          </AppText>
          <Pressable role="button" aria-label="Try again" onPress={reload} style={{ minHeight: 44, justifyContent: 'center' }}>
            <AppText variant="captionStrong" color={colors.link}>
              Try again
            </AppText>
          </Pressable>
        </View>
      ) : !data ? (
        <AppText variant="caption" color={colors.muted}>
          Loading…
        </AppText>
      ) : (
        <>
          <AppText variant="bodyStrong">
            People who see your readings
          </AppText>
          {data.byMe.length === 0 ? (
            <AppText variant="caption" color={colors.muted}>
              Nobody. Invite someone with a code below; they see nothing until you choose.
            </AppText>
          ) : (
            data.byMe.map((s, i) => (
              <View key={s.id}>
                {i > 0 ? <Divider /> : null}
                <OutgoingShare share={s} onChanged={reload} />
              </View>
            ))
          )}

          <AppText variant="bodyStrong" style={{ marginTop: space.lg }}>
            Your invite codes
          </AppText>
          {data.invites.length === 0 ? (
            <AppText variant="caption" color={colors.muted}>
              No codes waiting to be used.
            </AppText>
          ) : (
            data.invites.map((i) => <InviteRow key={i.code} invite={i} onChanged={reload} />)
          )}

          <AppText variant="bodyStrong" style={{ marginTop: space.lg }}>
            Shared with you
          </AppText>
          {data.withMe.length === 0 ? (
            <AppText variant="caption" color={colors.muted}>
              Nobody shares readings with you yet.
            </AppText>
          ) : (
            data.withMe.map((s, i) => (
              <View key={s.id}>
                {i > 0 ? <Divider /> : null}
                <IncomingShare share={s} onChanged={reload} />
              </View>
            ))
          )}

          <AppText variant="bodyStrong" style={{ marginTop: space.lg }}>
            When your readings were viewed
          </AppText>
          {data.views.length === 0 ? (
            <AppText variant="caption" color={colors.muted}>
              No one has viewed your shared readings.
            </AppText>
          ) : (
            data.views.slice(0, 20).map((v) => (
              <AppText key={v.id} variant="caption" color={colors.muted}>
                A family member viewed your shared readings on {new Date(v.at).toLocaleString()}.
              </AppText>
            ))
          )}
        </>
      )}
      </Card>
    </View>
  );
}

function InviteRow({ invite, onChanged }: { invite: Invite; onChanged: () => void }) {
  const colors = useColors();
  const cancel = () =>
    Alert.alert('Cancel this code?', 'Nobody can use it after this. You can make a new one.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Cancel code',
        style: 'destructive',
        onPress: () => {
          void revokeInvite(invite.code).then((r) => {
            if (!r.ok) Alert.alert('Not cancelled', 'Could not reach your account. Try again.');
            onChanged();
          });
        },
      },
    ]);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="bodyStrong" style={{ letterSpacing: 1 }}>
          {prettyCode(invite.code)}
        </AppText>
        <AppText variant="caption" color={colors.muted}>
          {invite.label ? `${invite.label} · ` : ''}
          {invite.metrics.map(metricName).join(', ')} · works until {new Date(invite.expiresAt).toLocaleString()}, once
        </AppText>
      </View>
      <Pressable
        role="button"
        aria-label={`Cancel the code ${prettyCode(invite.code)}`}
        onPress={cancel}
        style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' }}>
        <AppText variant="captionStrong" color={colors.danger}>
          Cancel
        </AppText>
      </Pressable>
    </View>
  );
}

function OutgoingShare({ share, onChanged }: { share: Share; onChanged: () => void }) {
  const colors = useColors();
  const [metrics, setMetrics] = useState<MetricKey[]>(share.metrics);
  const [saving, setSaving] = useState(false);

  const toggle = async (m: MetricKey) => {
    const next = metrics.includes(m) ? metrics.filter((x) => x !== m) : [...metrics, m];
    setSaving(true);
    const r = await setShareMetrics(share.id, next);
    setSaving(false);
    if (r.ok) setMetrics(next);
    else Alert.alert('Not changed', 'Could not update what they see. Nothing was changed.');
  };

  const revoke = () =>
    Alert.alert('Stop sharing?', 'They lose access straight away. You can invite them again later.', [
      { text: 'Keep sharing', style: 'cancel' },
      {
        text: 'Stop sharing',
        style: 'destructive',
        onPress: () => {
          void revokeShare(share.id).then((r) => {
            if (!r.ok) Alert.alert('Not stopped', 'Could not reach your account. Try again.');
            onChanged();
          });
        },
      },
    ]);

  return (
    <View style={{ paddingVertical: space.md, gap: space.sm }}>
      <AppText variant="caption" color={colors.muted}>
        Joined {day(share.grantedAt)} · {metrics.length ? `sees ${metrics.map(metricName).join(', ').toLowerCase()}` : 'sees nothing'}
      </AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {SHAREABLE.map((m) => {
          const on = metrics.includes(m);
          return (
            <Pressable
              key={m}
              role="checkbox"
              aria-checked={on}
              aria-label={`Share ${metricName(m)}`}
              disabled={saving}
              onPress={() => void toggle(m)}
              style={{
                minHeight: 44,
                paddingHorizontal: space.md,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: on ? colors.accent : colors.outline,
                backgroundColor: on ? colors.accentSoft : 'transparent',
                justifyContent: 'center',
                opacity: saving ? 0.5 : 1,
              }}>
              <AppText variant="captionStrong" color={on ? colors.accentText : colors.ink}>
                {metricName(m)}
              </AppText>
            </Pressable>
          );
        })}
      </View>
      <Pressable role="button" aria-label="Stop sharing with this person" onPress={revoke} style={{ minHeight: 44, justifyContent: 'center' }}>
        <AppText variant="captionStrong" color={colors.danger}>
          Stop sharing
        </AppText>
      </Pressable>
    </View>
  );
}

function IncomingShare({ share, onChanged }: { share: Share; onChanged: () => void }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const [streams, setStreams] = useState<StreamHistory[] | null>(null);
  const [failed, setFailed] = useState(false);

  const view = async () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setFailed(false);
    const r = await readSharedStreams(share.ownerId, 30);
    if (r.ok) setStreams(r.value);
    else {
      setStreams(null);
      setFailed(true);
    }
  };

  const leave = () =>
    Alert.alert('Stop seeing their readings?', 'You lose access straight away. They can invite you again.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Stop',
        style: 'destructive',
        onPress: () => void revokeShare(share.id).then(() => onChanged()),
      },
    ]);

  return (
    <View style={{ paddingVertical: space.md, gap: space.sm }}>
      <AppText variant="caption" color={colors.muted}>
        Since {day(share.grantedAt)} · {share.metrics.length ? share.metrics.map(metricName).join(', ') : 'nothing shared right now'}
      </AppText>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        Each time you open this, they can see that you looked.
      </AppText>
      <View style={{ flexDirection: 'row', gap: space.lg }}>
        <Pressable role="button" aria-expanded={open} aria-label={open ? 'Hide their readings' : 'View their readings'} onPress={() => void view()} style={{ minHeight: 44, justifyContent: 'center' }}>
          <AppText variant="captionStrong" color={colors.link}>
            {open ? 'Hide' : 'View last 30 days'}
          </AppText>
        </Pressable>
        <Pressable role="button" aria-label="Stop seeing their readings" onPress={leave} style={{ minHeight: 44, justifyContent: 'center' }}>
          <AppText variant="captionStrong" color={colors.danger}>
            Stop seeing
          </AppText>
        </Pressable>
      </View>
      {open && failed ? (
        <AppText variant="caption" color={colors.danger}>
          Could not load their readings. The share may have ended.
        </AppText>
      ) : null}
      {open && streams ? (
        streams.length === 0 ? (
          <AppText variant="caption" color={colors.muted}>
            No readings stored for the shared measurements in the last 30 days.
          </AppText>
        ) : (
          streams.map((s) => <StreamCard key={s.seriesId} history={s} />)
        )
      ) : null}
    </View>
  );
}
