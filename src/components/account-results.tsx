import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Divider, SectionLabel } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { useAuth } from '@/state/auth';
import { useColors } from '@/state/theme';
import {
  markNotificationRead,
  readLastRun,
  readNotifications,
  readServerFindings,
  readStreamHistory,
  type Result,
  type ServerFinding,
  type ServerNotification,
} from '@/sync/server-results';
import {
  findingLabel,
  findingTitle,
  freshness,
  metricName,
  type HistoryRange,
  type StreamHistory,
} from '@/sync/server-results-format';

/**
 * Results the nightly server worker stored with the account. Every state is shown honestly:
 * signed out, loading, could not reach the account, nothing stored yet, and out of date.
 * Health readings are not uploaded from this build, so for most people this section is empty
 * and says why.
 */

type Load<T> = { state: 'idle' | 'loading' } | { state: 'error'; error: string } | { state: 'ready'; value: T };

function useAccountLoad<T>(loader: ((userId: string) => Promise<Result<T>>) | null): [Load<T>, () => void] {
  const { userId } = useAuth();
  const [load, setLoad] = useState<Load<T>>({ state: 'idle' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!userId || !loader) return;
    let alive = true;
    loader(userId).then((r) => {
      if (!alive) return;
      setLoad(r.ok ? { state: 'ready', value: r.value } : { state: 'error', error: r.error });
    });
    return () => {
      alive = false;
    };
  }, [userId, loader, attempt]);
  const retry = useCallback(() => {
    setLoad({ state: 'loading' });
    setAttempt((n) => n + 1);
  }, []);
  return [userId ? (load.state === 'idle' ? { state: 'loading' } : load) : { state: 'idle' }, retry];
}

function AccountGate({ children }: { children: ReactNode }) {
  const colors = useColors();
  const { status } = useAuth();
  if (status === 'signed-in') return <>{children}</>;
  const text =
    status === 'unconfigured'
      ? 'This build has no account server, so only the results worked out on this phone are shown.'
      : status === 'loading'
        ? 'Checking your account…'
        : 'Sign in to see results stored with your account. Everything above is worked out on this phone.';
  return (
    <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
      {text}
    </AppText>
  );
}

function StateLine({ load, empty, onRetry }: { load: Load<unknown>; empty: string; onRetry: () => void }) {
  const colors = useColors();
  if (load.state === 'loading') {
    return (
      <AppText variant="caption" color={colors.muted}>
        Loading from your account…
      </AppText>
    );
  }
  if (load.state === 'error') {
    return (
      <View style={{ gap: space.xs }}>
        <AppText variant="caption" color={colors.danger} style={{ lineHeight: 19 }}>
          Could not reach your account. Nothing is shown in place of it. Check your connection.
        </AppText>
        <Pressable role="button" aria-label="Try again" onPress={onRetry} style={{ minHeight: 44, justifyContent: 'center' }}>
          <AppText variant="captionStrong" color={colors.link}>
            Try again
          </AppText>
        </Pressable>
      </View>
    );
  }
  if (load.state === 'ready' && Array.isArray(load.value) && load.value.length === 0) {
    return (
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        {empty}
      </AppText>
    );
  }
  return null;
}

const NOTHING_STORED =
  'Nothing is stored with your account yet. Health readings are not uploaded from this phone in this build, so the server has nothing to analyse.';

function Freshness({ lastRunAt }: { lastRunAt?: string | null }) {
  const colors = useColors();
  // The findings view already has the run time; other views ask for it.
  const [run] = useAccountLoad(lastRunAt === undefined ? readLastRun : null);
  const at = lastRunAt !== undefined ? lastRunAt : run.state === 'ready' ? run.value : undefined;
  if (at === undefined) return null;
  const f = freshness(at, new Date());
  return (
    <AppText variant="caption" color={f.stale ? colors.warn : colors.muted}>
      {f.text}
    </AppText>
  );
}

// ------------------------------------------------------------------ history (Metrics)

const RANGES: HistoryRange[] = [7, 30, 90];

export function AccountHistory() {
  const colors = useColors();
  const [range, setRange] = useState<HistoryRange>(30);
  const loader = useCallback(() => readStreamHistory(range), [range]);
  const [load, retry] = useAccountLoad(loader);
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section, gap: space.sm }}>
      <SectionLabel>History stored with your account</SectionLabel>
      <AccountGate>
        <View role="radiogroup" aria-label="History range" style={{ flexDirection: 'row', gap: space.sm }}>
          {RANGES.map((r) => (
            <Pressable
              key={r}
              role="radio"
              aria-checked={r === range}
              aria-label={`${r} days`}
              onPress={() => setRange(r)}
              style={{
                minHeight: 44,
                paddingHorizontal: space.lg,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: r === range ? colors.accent : colors.outline,
                backgroundColor: r === range ? colors.accentSoft : 'transparent',
                justifyContent: 'center',
              }}>
              <AppText variant="captionStrong" color={r === range ? colors.accentText : colors.ink}>
                {r}D
              </AppText>
            </Pressable>
          ))}
        </View>
        <Freshness />
        <StateLine load={load} empty={NOTHING_STORED} onRetry={retry} />
        {load.state === 'ready' ? load.value.map((s) => <StreamCard key={s.seriesId} history={s} />) : null}
      </AccountGate>
    </View>
  );
}

function fmt(v: number): string {
  return Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1);
}

export function StreamCard({ history: h }: { history: StreamHistory }) {
  const colors = useColors();
  const values = h.points.flatMap((p) => (p.value === null ? [] : [p.value]));
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const latest = [...h.points].reverse().find((p) => p.value !== null);
  return (
    <View style={{ padding: space.lg, borderRadius: radius.tile, borderWidth: 1, borderColor: colors.hairline, backgroundColor: colors.card, gap: 4 }}>
      <AppText variant="bodyStrong">
        {metricName(h.metric)}
        {h.basis === 'sleep_asleep_min' ? ' (asleep)' : ''}
      </AppText>
      <AppText variant="caption" color={colors.muted}>
        {h.source}
      </AppText>
      <AppText variant="captionStrong">
        {latest ? `${fmt(latest.value as number)} ${h.unit} on ${latest.day}` : 'No value in this range'}
      </AppText>
      <View
        accessible
        accessibilityLabel={`${h.observed} days with a value, ${h.missing} days without. Missing days are left empty.`}
        style={{ flexDirection: 'row', alignItems: 'flex-end', height: 48, gap: 1, marginTop: space.sm }}>
        {h.points.map((p) => (
          <View
            key={p.day}
            style={{
              flex: 1,
              height: p.value === null ? 2 : 6 + ((p.value - min) / (max - min || 1)) * 42,
              backgroundColor: p.value === null ? colors.hairline : colors.accent,
              borderRadius: 1,
            }}
          />
        ))}
      </View>
      <AppText variant="caption" color={colors.muted}>
        {h.observed} days with a value · {h.missing} without (left empty, never filled in)
      </AppText>
    </View>
  );
}

// ------------------------------------------------------------------ findings and notifications (Alerts)

export function AccountFindings() {
  const [load, retry] = useAccountLoad(readServerFindings);
  // StateLine judges "empty" on the list itself, not on the response wrapper.
  const list: Load<ServerFinding[]> = load.state === 'ready' ? { state: 'ready', value: load.value.findings } : load;
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section, gap: space.sm }}>
      <SectionLabel>Findings from your account</SectionLabel>
      <AccountGate>
        {load.state === 'ready' ? <Freshness lastRunAt={load.value.lastRunAt} /> : null}
        <StateLine load={list} empty={NOTHING_STORED} onRetry={retry} />
        {list.state === 'ready' ? list.value.map((f) => <FindingCard key={f.id} finding={f} />) : null}
      </AccountGate>
    </View>
  );
}

function FindingCard({ finding: f }: { finding: ServerFinding }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  return (
    <View
      style={{
        padding: space.lg,
        borderRadius: radius.tile,
        borderWidth: 1,
        borderColor: colors.hairline,
        backgroundColor: colors.card,
        gap: 4,
        opacity: f.status === 'ended' ? 0.75 : 1,
      }}>
      <AppText variant="label" caps color={colors.muted}>
        {findingLabel(f)}
      </AppText>
      <AppText variant="bodyStrong">{findingTitle(f)}</AppText>
      <AppText variant="caption" color={colors.muted}>
        {f.metrics.map(metricName).join(', ')}
      </AppText>
      {f.explanation ? (
        <>
          <Pressable
            role="button"
            aria-expanded={open}
            aria-label={open ? 'Hide explanation' : 'Show explanation'}
            onPress={() => setOpen((v) => !v)}
            style={{ minHeight: 44, justifyContent: 'center' }}>
            <AppText variant="captionStrong" color={colors.link}>
              {open ? 'Hide explanation' : 'Show explanation'}
            </AppText>
          </Pressable>
          {open ? (
            <AppText variant="caption" style={{ lineHeight: 19 }}>
              {f.explanation}
            </AppText>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

export function AccountNotifications() {
  const colors = useColors();
  const [load, retry] = useAccountLoad(readNotifications);
  const [read, setRead] = useState<Set<string>>(new Set());
  const open = (n: ServerNotification) => {
    if (n.readAt || read.has(n.id)) return;
    setRead((s) => new Set(s).add(n.id));
    void markNotificationRead(n.id);
  };
  return (
    <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl, gap: space.sm }}>
      <SectionLabel>Sent to you</SectionLabel>
      <AccountGate>
        <StateLine load={load} empty="No notifications have been sent to your account." onRetry={retry} />
        {load.state === 'ready'
          ? load.value.map((n, i) => {
              const unread = !n.readAt && !read.has(n.id);
              return (
                <View key={n.id}>
                  {i > 0 ? <Divider /> : null}
                  <Pressable
                    role="button"
                    aria-label={`${unread ? 'Unread. ' : ''}${n.title}. ${n.body}`}
                    onPress={() => open(n)}
                    style={{ paddingVertical: space.lg, gap: 4, minHeight: 72 }}>
                    <AppText variant="caption" color={colors.muted} style={{ fontSize: 12 }}>
                      {new Date(n.createdAt).toLocaleString()}
                    </AppText>
                    <AppText variant="heading" style={{ fontFamily: unread ? fonts.semibold : fonts.medium }}>
                      {n.title}
                    </AppText>
                    <AppText variant="body" color={colors.muted} style={{ lineHeight: 22 }}>
                      {n.body}
                    </AppText>
                  </Pressable>
                </View>
              );
            })
          : null}
      </AccountGate>
    </View>
  );
}
