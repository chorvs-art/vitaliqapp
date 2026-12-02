import { X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { shortDay } from '@/components/ui/day-strip';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { useColors } from '@/state/theme';

type PickMode = 'day' | 'range';
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const CELL = 40;

const keyOf = (d: Date) => d.toISOString().slice(0, 10);
const atNoon = (key: string) => new Date(`${key}T12:00:00Z`);

/** Every month from `first` to `last`, each as weeks of date keys (null pads the grid). */
function monthsBetween(first: string, last: string): { label: string; weeks: (string | null)[][] }[] {
  const out: { label: string; weeks: (string | null)[][] }[] = [];
  const cursor = atNoon(`${first.slice(0, 7)}-01`);
  const end = last.slice(0, 7);
  while (keyOf(cursor).slice(0, 7) <= end) {
    const y = cursor.getUTCFullYear();
    const m = cursor.getUTCMonth();
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7; // Monday first
    const cells: (string | null)[] = Array(lead).fill(null);
    for (let d = 1; d <= days; d++) cells.push(keyOf(new Date(Date.UTC(y, m, d, 12))));
    while (cells.length % 7) cells.push(null);
    const weeks: (string | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    out.push({ label: cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }), weeks });
    cursor.setUTCMonth(m + 1, 1);
  }
  return out;
}

/**
 * Pick one day, or a from–to range to average. Only days from the oldest reading the source
 * returned up to today can be chosen; days without readings stay tappable but are dimmed.
 */
export function LogDateSheet({
  visible,
  onClose,
  first,
  today,
  withData,
  onPickDay,
  onPickRange,
}: {
  visible: boolean;
  onClose: () => void;
  first: string;
  today: string;
  withData: ReadonlySet<string>;
  onPickDay: (date: string) => void;
  onPickRange: (from: string, to: string) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<PickMode>('day');
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const months = useMemo(() => monthsBetween(first, today), [first, today]);

  // Each opening starts a fresh pick.
  const close = () => {
    setStart(null);
    setEnd(null);
    onClose();
  };

  const tap = (d: string) => {
    if (mode === 'day') {
      onPickDay(d);
      close();
      return;
    }
    if (!start || end) {
      setStart(d);
      setEnd(null);
    } else setEnd(d);
  };

  const [lo, hi] = start && end ? (start <= end ? [start, end] : [end, start]) : [start, start];
  const hint =
    mode === 'day'
      ? 'Tap a day to see its log.'
      : !start
        ? 'Tap the first day.'
        : !end
          ? 'Now tap the last day.'
          : `${shortDay(lo!)} – ${shortDay(hi!)}`;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable aria-label="Close" onPress={close} style={{ flex: 1, backgroundColor: colors.scrim }} />
      <View
        style={{
          maxHeight: '85%',
          backgroundColor: colors.card,
          borderTopLeftRadius: radius.sheet,
          borderTopRightRadius: radius.sheet,
          paddingBottom: insets.bottom + space.lg,
        }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: PAGE_X, paddingTop: space.xl }}>
          <AppText variant="title" role="heading" aria-level={1} style={{ flex: 1, fontSize: 20, lineHeight: 26 }}>
            Choose dates
          </AppText>
          <Pressable
            role="button"
            aria-label="Close"
            onPress={close}
            style={({ pressed }) => ({
              width: TOUCH,
              height: TOUCH,
              marginRight: -10,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.6 : 1,
            })}>
            <X size={20} color={colors.ink} />
          </Pressable>
        </View>

        <View role="radiogroup" aria-label="Pick" style={{ flexDirection: 'row', gap: 8, paddingHorizontal: PAGE_X }}>
          <Chip label="One day" selected={mode === 'day'} onPress={() => setMode('day')} />
          <Chip
            label="From – to"
            selected={mode === 'range'}
            onPress={() => {
              setMode('range');
              setStart(null);
              setEnd(null);
            }}
          />
        </View>
        <AppText
          variant="captionStrong"
          color={colors.muted}
          accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: PAGE_X, marginTop: space.sm }}>
          {hint}
        </AppText>

        <ScrollView contentContainerStyle={{ paddingHorizontal: PAGE_X, paddingVertical: space.md, gap: space.lg }}>
          {months.map((month) => (
            <View key={month.label} style={{ gap: 4 }}>
              <AppText variant="bodyStrong" style={{ fontFamily: fonts.semibold, marginBottom: 4 }}>
                {month.label}
              </AppText>
              <View style={{ flexDirection: 'row' }}>
                {WEEKDAYS.map((w, i) => (
                  <AppText key={i} variant="stamp" color={colors.muted} style={{ flex: 1, textAlign: 'center' }}>
                    {w}
                  </AppText>
                ))}
              </View>
              {month.weeks.map((week, wi) => (
                <View key={wi} style={{ flexDirection: 'row' }}>
                  {week.map((d, di) => {
                    if (!d) return <View key={di} style={{ flex: 1, height: CELL }} />;
                    const enabled = d >= first && d <= today;
                    const edge = d === lo || d === hi;
                    const inside = !!lo && !!hi && d > lo && d < hi;
                    const has = withData.has(d);
                    return (
                      <Pressable
                        key={di}
                        role="button"
                        aria-label={`${shortDay(d)}${has ? '' : ', no readings'}${d === today ? ', today' : ''}`}
                        aria-selected={edge || inside}
                        disabled={!enabled}
                        onPress={() => tap(d)}
                        style={{ flex: 1, height: CELL, alignItems: 'center', justifyContent: 'center' }}>
                        {inside ? (
                          <View style={{ position: 'absolute', left: 0, right: 0, top: 4, bottom: 4, backgroundColor: colors.accentSoft }} />
                        ) : null}
                        <View
                          style={{
                            width: CELL - 6,
                            height: CELL - 6,
                            borderRadius: radius.pill,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: edge ? colors.accent : 'transparent',
                            borderWidth: d === today && !edge ? 1 : 0,
                            borderColor: colors.accent,
                          }}>
                          <AppText
                            variant="captionStrong"
                            color={edge ? colors.onIndigo : !enabled ? colors.outline : has ? colors.ink : colors.muted}>
                            {Number(d.slice(8))}
                          </AppText>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          ))}
        </ScrollView>

        {mode === 'range' ? (
          <View style={{ paddingHorizontal: PAGE_X }}>
            <Button
              label="Show average"
              disabled={!start || !end}
              onPress={() => {
                if (!lo || !hi) return;
                onPickRange(lo, hi);
                close();
              }}
            />
          </View>
        ) : null}
      </View>
    </Modal>
  );
}
