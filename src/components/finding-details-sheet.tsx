import { ArrowDown, ArrowUp, X } from 'lucide-react-native';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { Divider } from '@/components/ui/screen';
import { PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import type { HealthMetricKey } from '@/health/health-data.types';
import type { Baseline, CoOccurrence, Deviation, MeasurementBasis, Persistence, PersistenceClass } from '@/health/intelligence/types';
import { friendlyDate } from '@/health/interpretation/interpret';
import type { Interpretation } from '@/health/interpretation/types';
import { useColors } from '@/state/theme';

/**
 * The numbers behind one finding: how it compares with the person's usual, and whether it
 * repeated. Drawn from the engine objects the finding points at (derivedFrom), as rows and
 * chips rather than paragraphs. Findings without those objects fall back to their text.
 * Same sheet shape as the reading-source sheet.
 */
export function FindingDetailsSheet({ visible, onClose, item }: { visible: boolean; onClose: () => void; item: Interpretation }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { baseline, deviations, persistence, coOccurrence } = item.derivedFrom;
  const hasCompare = deviations.length > 0 || Boolean(item.comparison);
  const hasRepeat = Boolean(item.persistenceText);
  const hint = item.metrics.length === 1 ? METRIC_HINT[item.metrics[0]] : null;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable aria-label="Close" onPress={onClose} style={{ flex: 1, backgroundColor: colors.scrim }} />
      <View
        style={{
          backgroundColor: colors.card,
          borderTopLeftRadius: radius.sheet,
          borderTopRightRadius: radius.sheet,
          maxHeight: '75%',
          paddingBottom: insets.bottom + space.lg,
        }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: PAGE_X, paddingTop: space.xl, gap: space.md }}>
          <AppText variant="title" role="heading" aria-level={1} style={{ flex: 1, fontSize: 20, lineHeight: 26 }}>
            {item.title}
          </AppText>
          <Pressable
            role="button"
            aria-label="Close"
            onPress={onClose}
            style={({ pressed }) => ({
              width: TOUCH,
              height: TOUCH,
              marginTop: -6,
              marginRight: -10,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.6 : 1,
            })}>
            <X size={20} color={colors.ink} />
          </Pressable>
        </View>
        {hint ? (
          <AppText variant="caption" color={colors.muted} style={{ paddingHorizontal: PAGE_X, marginTop: space.xs, lineHeight: 19 }}>
            {hint}
          </AppText>
        ) : null}
        <ScrollView style={{ marginTop: space.md }} contentContainerStyle={{ paddingHorizontal: PAGE_X }}>
          {hasCompare ? (
            <Section label="Compared with your usual">
              {deviations.length ? (
                <CompareRows deviations={deviations} usualDays={baseline?.validDays ?? null} />
              ) : baseline && baseline.status !== 'not_baseline_eligible' ? (
                <UsualSummary b={baseline} />
              ) : (
                <Lines text={item.comparison ?? ''} />
              )}
            </Section>
          ) : null}
          {hasCompare && hasRepeat ? <Divider /> : null}
          {hasRepeat ? (
            <Section label="Does it keep happening?">
              {persistence ? (
                <RepeatSummary p={persistence} />
              ) : coOccurrence ? (
                <TogetherSummary c={coOccurrence} />
              ) : (
                <Lines text={item.persistenceText ?? ''} />
              )}
            </Section>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ paddingVertical: space.lg, gap: space.md }}>
      <AppText variant="bodyStrong">{label}</AppText>
      {children}
    </View>
  );
}

/** One row per flagged day: date (and measurement when several are involved), value, and the gap. */
function CompareRows({ deviations, usualDays }: { deviations: Deviation[]; usualDays: number | null }) {
  const colors = useColors();
  const several = new Set(deviations.map((d) => d.streamId)).size > 1;
  const rows = [...deviations].sort((a, b) => (several ? a.label.localeCompare(b.label) : 0) || a.date.localeCompare(b.date));
  return (
    <View style={{ gap: space.sm }}>
      {rows.map((d) => {
        const Arrow = d.direction === 'above' ? ArrowUp : ArrowDown;
        const temp = d.basis === 'skin_temp_delta_c';
        const day = friendlyDate(d.date);
        const usual = temp ? 'vs your usual' : `usual ${readable(d.basis, d.baselineMedian)}`;
        return (
          <View
            key={`${d.streamId}:${d.date}`}
            accessible
            accessibilityLabel={`${several ? `${d.label}, ` : ''}${day}: ${temp ? '' : `${readable(d.basis, d.observed)}, ${usual}, `}${gapWords(d.basis, d.difference)}.`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.card, backgroundColor: colors.paper }}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="captionStrong">{several ? d.label : day}</AppText>
              <AppText variant="caption" color={colors.muted}>
                {several ? `${day} · ${usual}` : usual}
              </AppText>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 2 }}>
              {temp ? null : <AppText variant="bodyStrong">{readable(d.basis, d.observed)}</AppText>}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                <Arrow size={12} color={colors.accentText} strokeWidth={2.5} />
                <AppText variant={temp ? 'bodyStrong' : 'captionStrong'} color={colors.accentText}>
                  {gapWords(d.basis, d.difference)}
                </AppText>
              </View>
            </View>
          </View>
        );
      })}
      {usualDays ? (
        <AppText variant="caption" color={colors.muted}>
          {`Your usual comes from ${usualDays} days of readings.`}
        </AppText>
      ) : null}
    </View>
  );
}

/** One plain line under the title saying what the measurement is. */
const METRIC_HINT: Record<HealthMetricKey, string> = {
  restingHeartRate: 'Heartbeats per minute while you are resting.',
  heartRate: 'Heartbeats per minute.',
  hrvRmssd: 'How much the time between heartbeats varies. Measured in milliseconds.',
  respiratoryRate: 'Breaths per minute, measured while you sleep.',
  skinTemperature: "How much warmer or cooler your skin is than usual overnight. Not your body temperature.",
  sleepSession: 'How long you slept in one night.',
  steps: 'Steps counted in one day.',
};

const thousands = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const hoursMin = (m: number) => {
  const r = Math.round(Math.abs(m));
  return r >= 60 ? `${Math.floor(r / 60)} h${r % 60 ? ` ${r % 60} min` : ''}` : `${r} min`;
};

/** A value as people say it: whole beats, hours and minutes, thousands separated, one decimal. */
function readable(basis: MeasurementBasis, v: number): string {
  switch (basis) {
    case 'skin_temp_delta_c':
      return `${v > 0 ? '+' : ''}${v.toFixed(1)} °C`;
    case 'sleep_session_min':
    case 'sleep_asleep_min':
      return hoursMin(v);
    case 'daily_steps':
      return `${thousands(v)} steps`;
    case 'rmssd_ms':
      return `${Math.round(v)} ms`;
    case 'breaths_per_min':
      return `${v.toFixed(1)} breaths/min`;
    default:
      return `${Math.round(v)} bpm`;
  }
}

/** The gap in everyday words: "0.4 °C warmer", "48 min less", "1,200 fewer steps". */
function gapWords(basis: MeasurementBasis, d: number): string {
  const up = d > 0;
  const a = Math.abs(d);
  switch (basis) {
    case 'skin_temp_delta_c':
      return `${a.toFixed(1)} °C ${up ? 'warmer' : 'cooler'}`;
    case 'sleep_session_min':
    case 'sleep_asleep_min':
      return `${hoursMin(a)} ${up ? 'more' : 'less'}`;
    case 'daily_steps':
      return `${thousands(a)} ${up ? 'more' : 'fewer'} steps`;
    case 'breaths_per_min':
      return `${a.toFixed(1)} ${up ? 'faster' : 'slower'}`;
    default:
      return `${readable(basis, a)} ${up ? 'higher' : 'lower'}`;
  }
}

const REPEAT_WORD: Record<PersistenceClass, string> = {
  repeated: 'Happened again',
  single_day: 'Once only',
  mixed_directions: 'Mixed',
  no_deviation: 'No change',
  insufficient_observations: 'Too few readings',
  not_scored: 'Not checked yet',
};

function RepeatSummary({ p }: { p: Persistence }) {
  const n = p.evaluationDays;
  const count =
    p.classification === 'no_deviation'
      ? `${p.observedDays} recent days checked`
      : p.classification === 'insufficient_observations'
        ? `Only ${p.observedDays} of the last ${n} days have a reading`
        : p.classification === 'not_scored'
          ? 'Your usual is not set up yet'
          : `${p.dates.length} of the last ${n} days${p.classification === 'mixed_directions' ? ', higher and lower' : ''}`;
  const missing = p.missingDays
    ? `${p.missingDays} ${p.missingDays === 1 ? 'day' : 'days'} had no reading and ${p.missingDays === 1 ? 'is' : 'are'} left out.`
    : null;
  return <Verdict word={REPEAT_WORD[p.classification]} count={count} dates={p.dates} note={missing} />;
}

/** Several readings that changed on the same days. */
function TogetherSummary({ c }: { c: CoOccurrence }) {
  const repeated = c.kind === 'repeated';
  return (
    <Verdict
      word={repeated ? 'Happened again' : 'Once only'}
      count={repeated ? `On ${c.dates.length} days` : 'On one day'}
      dates={c.dates}
      note="Same days only. This cannot show a cause."
    />
  );
}

/** No flagged day: the usual itself, or how far along learning it is. */
function UsualSummary({ b }: { b: Baseline }) {
  const colors = useColors();
  if (b.status === 'insufficient_data') {
    return (
      <View style={{ gap: space.sm }}>
        <Verdict word="Still learning" count={`${b.validDays} of ${b.requiredDays} days so far`} dates={[]} note={null} />
        <View aria-hidden style={{ height: 6, borderRadius: 3, backgroundColor: colors.track, overflow: 'hidden' }}>
          <View style={{ width: `${Math.min(100, (b.validDays / b.requiredDays) * 100)}%`, height: 6, backgroundColor: colors.accent }} />
        </View>
      </View>
    );
  }
  const temp = b.basis === 'skin_temp_delta_c';
  return (
    <View
      accessible
      accessibilityLabel={`Your usual${temp || b.median === null ? '' : ` ${readable(b.basis, b.median)}`}, from ${b.validDays} days.`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.card, backgroundColor: colors.paper }}>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="captionStrong">Your usual</AppText>
        <AppText variant="caption" color={colors.muted}>
          {`from ${b.validDays} days of readings`}
        </AppText>
      </View>
      <AppText variant="bodyStrong">
        {b.status === 'unscorable_baseline' ? 'Very steady' : temp || b.median === null ? 'Set' : readable(b.basis, b.median)}
      </AppText>
    </View>
  );
}

/** A headline pill, one count line, the dates as chips, and an optional note. */
function Verdict({ word, count, dates, note }: { word: string; count: string; dates: readonly string[]; note: string | null }) {
  const colors = useColors();
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
        <View style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: colors.accentSoft }}>
          <AppText variant="captionStrong" color={colors.accentText}>
            {word}
          </AppText>
        </View>
        <AppText variant="caption" color={colors.muted} style={{ flexShrink: 1 }}>
          {count}
        </AppText>
      </View>
      {dates.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {dates.map((d) => (
            <View key={d} style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.tag, borderWidth: 1, borderColor: colors.outline }}>
              <AppText variant="caption">{friendlyDate(d)}</AppText>
            </View>
          ))}
        </View>
      ) : null}
      {note ? (
        <AppText variant="caption" color={colors.muted}>
          {note}
        </AppText>
      ) : null}
    </View>
  );
}

/** Fallback for findings without engine objects: one sentence per line instead of a paragraph. */
function Lines({ text }: { text: string }) {
  const colors = useColors();
  const sentences = text.split(/(?<=\.)\s+(?=[A-Z0-9])/).filter(Boolean);
  return (
    <View style={{ gap: 6 }}>
      {sentences.map((s, k) => (
        <AppText key={k} variant="body" color={colors.muted} selectable style={{ lineHeight: 22 }}>
          {s}
        </AppText>
      ))}
    </View>
  );
}
