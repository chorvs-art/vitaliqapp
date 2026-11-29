import { router } from 'expo-router';
import {
  Bell,
  ChevronRight,
  CircleUserRound,
  Contrast,
  Download,
  FileText,
  Globe,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Watch,
  Wrench,
  type LucideIcon,
} from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Divider, Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { Toggle } from '@/components/ui/toggle';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { ALERTS, SOURCES } from '@/data/sample';
import { liveStatusShort } from '@/health/dashboard';
import { useHealthData } from '@/state/health-data';
import { useAppState } from '@/state/app-state';
import { APPEARANCE_OPTIONS, useColors, useTheme, type Appearance } from '@/state/theme';

const APPEARANCE_ICON: Record<Appearance, LucideIcon> = {
  light: Sun,
  dark: Moon,
  system: Contrast,
};

export default function SettingsScreen() {
  const colors = useColors();
  const app = useAppState();
  const health = useHealthData();
  const sample = health.mode === 'sample-preview';
  const [units, setUnits] = useState<'metric' | 'imperial'>('metric');

  const toggles = [
    {
      key: 'examMode' as const,
      icon: Sparkles,
      title: 'Exam period mode',
      detail: 'Eases targets around your timetable',
      value: app.examMode,
    },
    {
      key: 'morningSummary' as const,
      icon: Bell,
      title: 'Morning summary',
      detail: 'One notification at wake-up',
      value: app.morningSummary,
    },
    {
      key: 'research' as const,
      icon: FileText,
      title: 'Contribute to research',
      detail: 'Anonymised data for university studies',
      value: app.research,
    },
  ];

  return (
    <Screen header={<SubScreenHeader title="Settings" fallback="/you" />}>
      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl }}>
        <SectionLabel>Appearance</SectionLabel>
        <AppearancePicker />
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>Units</SectionLabel>
        <View style={{ marginTop: space.md }}>
          <Segmented
            options={[
              { value: 'metric', label: 'Metric' },
              { value: 'imperial', label: 'Imperial' },
            ]}
            value={units}
            onChange={setUnits}
            label="Units"
          />
          <AppText variant="caption" color={colors.muted} style={{ marginTop: space.md, lineHeight: 19 }}>
            {units === 'metric'
              ? 'Kilometres, kilograms and °C. Your readings are stored in metric either way.'
              : 'Miles, pounds and °F. Converted for display only.'}
          </AppText>
        </View>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>Your data</SectionLabel>
        <View style={{ marginTop: space.sm }}>
          <Row
            icon={Watch}
            title="Data sources"
            detail={
              sample
                ? `${SOURCES.filter((s) => s.state === 'connected').length} connected (sample)`
                : health.active.mode === 'live'
                  ? liveStatusShort(health.active.live)
                  : 'Live data not active'
            }
            onPress={() => router.navigate('/connect')}
          />
          <Row
            icon={Bell}
            title="Notifications"
            detail={sample ? `${ALERTS.filter((a) => a.unread).length} unread (sample)` : 'None from your data yet'}
            onPress={() => router.navigate('/alerts')}
          />
          <Row
            icon={ShieldCheck}
            title="What this is based on"
            detail="Research and limits"
            onPress={() => router.navigate('/evidence')}
          />
          <Row icon={Download} title="Export my data" detail="CSV" onPress={() => {}} />
        </View>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>Preferences</SectionLabel>
        <View style={{ marginTop: space.sm }}>
          {toggles.map((t) => (
            <View key={t.key}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.lg,
                  minHeight: 80,
                  paddingVertical: space.lg,
                }}>
                <IconTile Icon={t.icon} />
                <View style={{ flex: 1, gap: 4 }}>
                  <AppText variant="bodyStrong">{t.title}</AppText>
                  <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
                    {t.detail}
                  </AppText>
                </View>
                <Toggle label={t.title} value={t.value} onValueChange={(v) => app.set(t.key, v)} />
              </View>
              <Divider />
            </View>
          ))}
        </View>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>Account</SectionLabel>
        <View style={{ marginTop: space.sm }}>
          <Row
            icon={CircleUserRound}
            title="Subscription"
            detail="Free plan"
            onPress={() => router.navigate('/subscription')}
          />
          <Row icon={Globe} title="Language" detail="English" onPress={() => {}} />
          <Row
            icon={Sparkles}
            title="Replay the introduction"
            detail="How Vitaliq reads your data"
            onPress={() => {
              app.replayOnboarding();
              router.replace('/welcome');
            }}
          />
          <Row icon={Trash2} title="Delete my account" detail="30-day grace period" destructive onPress={() => {}} />
        </View>
      </View>

      {__DEV__ ? (
        <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
          <SectionLabel>Developer</SectionLabel>
          <View style={{ marginTop: space.sm }}>
            <Row
              icon={Wrench}
              title="Health Connect diagnostics"
              detail="Development builds only"
              onPress={() => router.navigate('/dev/health-connect')}
            />
          </View>
        </View>
      ) : null}

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl }}>
        <AppText variant="caption" color={colors.muted}>
          Vitaliq 1.0.0 · sample data
        </AppText>
      </View>
    </Screen>
  );
}

/** Light, dark or follow the phone. Each option previews the surface it produces. */
function AppearancePicker() {
  const colors = useColors();
  const { appearance, setAppearance, scheme } = useTheme();

  return (
    <View style={{ marginTop: space.md, gap: space.md }}>
      <View style={{ flexDirection: 'row', gap: space.sm }} role="radiogroup" aria-label="Appearance">
        {APPEARANCE_OPTIONS.map((opt) => {
          const on = opt.value === appearance;
          const Icon = APPEARANCE_ICON[opt.value];
          return (
            <Pressable
              key={opt.value}
              role="radio"
              aria-checked={on}
              aria-label={opt.label}
              onPress={() => setAppearance(opt.value)}
              style={({ pressed }) => ({
                flex: 1,
                opacity: pressed ? 0.7 : 1,
              })}>
              <View
                style={{
                  paddingVertical: space.lg,
                  gap: space.sm,
                  alignItems: 'center',
                  borderRadius: radius.tag,
                  borderWidth: on ? 2 : 1,
                  borderColor: on ? colors.accent : colors.outline,
                  backgroundColor: on ? colors.chipFill : 'transparent',
                }}>
                <Icon size={20} color={on ? colors.accentText : colors.muted} strokeWidth={1.9} />
                <AppText
                  variant="captionStrong"
                  color={on ? colors.ink : colors.muted}
                  style={{ fontFamily: on ? fonts.semibold : fonts.medium }}>
                  {opt.label}
                </AppText>
              </View>
            </Pressable>
          );
        })}
      </View>
      <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
        {appearance === 'system'
          ? `Following your phone, which is set to ${scheme}.`
          : `Always ${appearance}, whatever your phone is set to.`}
      </AppText>
    </View>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  label: string;
}) {
  const colors = useColors();
  return (
    <View
      role="radiogroup"
      aria-label={label}
      style={{
        flexDirection: 'row',
        height: 44,
        padding: 4,
        borderRadius: radius.pill,
        backgroundColor: colors.track,
      }}>
      {options.map((opt) => {
        const on = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            role="radio"
            aria-checked={on}
            aria-label={opt.label}
            onPress={() => onChange(opt.value)}
            style={{
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: radius.pill,
              backgroundColor: on ? colors.paper : 'transparent',
              borderWidth: on ? 1 : 0,
              borderColor: colors.outline,
            }}>
            <AppText
              variant="captionStrong"
              color={on ? colors.ink : colors.muted}
              style={{ fontFamily: on ? fonts.semibold : fonts.medium }}>
              {opt.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function IconTile({ Icon, tint }: { Icon: LucideIcon; tint?: string }) {
  const colors = useColors();
  return (
    <View
      aria-hidden
      style={{
        width: 36,
        height: 36,
        borderRadius: 10,
        backgroundColor: colors.chipFill,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Icon size={18} color={tint ?? colors.ink} strokeWidth={1.9} />
    </View>
  );
}

function Row({
  icon,
  title,
  detail,
  onPress,
  destructive,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  onPress: () => void;
  destructive?: boolean;
}) {
  const colors = useColors();
  return (
    <View>
      <Pressable
        role="button"
        aria-label={`${title}, ${detail}`}
        onPress={onPress}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.lg,
          minHeight: TOUCH + 24,
          paddingVertical: space.md,
          opacity: pressed ? 0.6 : 1,
        })}>
        <IconTile Icon={icon} tint={destructive ? colors.accentText : undefined} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" color={destructive ? colors.accentText : colors.ink}>
            {title}
          </AppText>
          <AppText variant="caption" color={colors.muted}>
            {detail}
          </AppText>
        </View>
        <ChevronRight size={16} color={colors.muted} />
      </Pressable>
      <Divider />
    </View>
  );
}
