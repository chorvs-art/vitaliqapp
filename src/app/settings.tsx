import { router } from 'expo-router';
import {
  Bell,
  ChevronRight,
  CircleUserRound,
  Contrast,
  CreditCard,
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
import { useEffect, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Mascot } from '@/components/ui/mascot';
import { Divider, Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { Toggle } from '@/components/ui/toggle';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { exportAccountData } from '@/export/account-export';
import { exportHealthData } from '@/export/csv';
import { liveStatusShort } from '@/health/dashboard';
import { activeAnalysis, activeInterpretation } from '@/health/pipeline';
import { cancelAccountDeletion, readDeletionStatus, requestAccountDeletion, type DeletionStatus } from '@/api/account';
import { supabaseConfigured } from '@/lib/supabase';
import { DISCLOSURE } from '@/sync/health-sync-policy';
import { useAuth } from '@/state/auth';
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
  const auth = useAuth();
  const [units, setUnits] = useState<'metric' | 'imperial'>('metric');
  const [exporting, setExporting] = useState(false);
  const [exportingAccount, setExportingAccount] = useState(false);
  /** When the CSV export last succeeded: shows a short "Export ready" nod, then clears. */
  const [exportReady, setExportReady] = useState(0);
  useEffect(() => {
    if (!exportReady) return;
    const t = setTimeout(() => setExportReady(0), 3500);
    return () => clearTimeout(t);
  }, [exportReady]);
  // Whether this account is already scheduled for deletion (from the server; none when signed out).
  const [loadedDeletion, setDeletion] = useState<DeletionStatus | null>(null);
  const deletion = auth.status === 'signed-in' ? loadedDeletion : null;
  useEffect(() => {
    if (auth.status !== 'signed-in') return;
    let alive = true;
    void readDeletionStatus().then((r) => {
      if (alive && r.ok) setDeletion(r.value);
    });
    return () => {
      alive = false;
    };
  }, [auth.status, auth.userId]);

  const analysis = activeAnalysis(health.active);
  const interpretation = activeInterpretation(health.active);
  const findings = analysis ? analysis.coOccurrences.length + analysis.deviations.length : 0;

  /**
   * Exports whatever the engine has computed right now. It deliberately does
   * not require an account: the data is on the phone, so the export works
   * offline.
   */
  const onExport = async () => {
    if (!analysis) {
      Alert.alert(
        'Nothing to export yet',
        'VitaliQ has not analysed any of your readings yet. Connect a source, or switch to a demonstration mode to see the format.',
      );
      return;
    }
    setExporting(true);
    const result = await exportHealthData(analysis, interpretation);
    setExporting(false);
    if (!result.ok) Alert.alert('Export failed', result.reason);
    else setExportReady(Date.now());
  };

  /** FR-19, NFR-13: everything the server holds, not only what this phone computed. */
  const onAccountExport = async () => {
    setExportingAccount(true);
    const result = await exportAccountData();
    setExportingAccount(false);
    if (!result.ok) Alert.alert('Account export not available', result.message);
  };

  /**
   * FR-19. Two-step on purpose: the first alert explains what happens, the
   * second is the irreversible confirmation. The server keeps a 30-day grace
   * period and revokes every share immediately.
   */
  const onDeleteAccount = () => {
    if (deletion?.status === 'pending' && deletion.purgeAfter) {
      const when = new Date(deletion.purgeAfter).toDateString();
      Alert.alert('Deletion scheduled', `Your account is erased on ${when}. You can still keep it.`, [
        { text: 'Leave it scheduled', style: 'cancel' },
        {
          text: 'Keep my account',
          onPress: () => {
            void cancelAccountDeletion().then((r) => {
              if (!r.ok || !r.value) {
                Alert.alert('Could not cancel', 'The deletion could not be cancelled. It may already be past its date.');
                return;
              }
              setDeletion({ status: 'cancelled', purgeAfter: deletion.purgeAfter });
              Alert.alert(
                'Deletion cancelled',
                'Your account is kept. Consent was withdrawn when you asked for deletion; agree again on Data sources to resume.',
              );
            });
          },
        },
      ]);
      return;
    }
    if (!supabaseConfigured || auth.status !== 'signed-in') {
      Alert.alert(
        'No account to delete',
        'This phone has no VitaliQ account. Your health readings remain in your connected health provider. Removing VITALIQ does not delete records stored in Health Connect.',
      );
      return;
    }
    Alert.alert(
      'Delete your account?',
      DISCLOSURE.deleteAccount,
      [
        { text: 'Keep my account', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void requestAccountDeletion().then((r) => {
              if (!r.ok) {
                Alert.alert('Could not start deletion', 'Your account could not be reached. Nothing was changed.');
                return;
              }
              const when = new Date(r.value).toDateString();
              Alert.alert('Deletion scheduled', `Your account is erased on ${when}. ${DISCLOSURE.deletionScheduledNote}`);
              void auth.signOut();
            });
          },
        },
      ],
    );
  };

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
            detail={liveStatusShort(health.active.live)}
            onPress={() => router.navigate('/connect')}
          />
          <Row
            icon={Bell}
            title="Notifications"
            detail={findings ? `${findings} from your readings` : 'None from your readings yet'}
            onPress={() => router.navigate('/alerts')}
          />
          <Row
            icon={ShieldCheck}
            title="What this is based on"
            detail="Research and limits"
            onPress={() => router.navigate('/evidence')}
          />
          <Row
            icon={Download}
            title="Export my data"
            detail={exporting ? 'Preparing the file...' : analysis ? 'CSV, works offline' : 'Nothing analysed yet'}
            onPress={() => void onExport()}
          />
          {auth.status === 'signed-in' ? (
            <Row
              icon={Download}
              title="Export what your account stores"
              detail={exportingAccount ? 'Asking the server...' : 'JSON, everything the server holds'}
              onPress={() => void onAccountExport()}
            />
          ) : null}
          {exportReady ? (
            <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm }}>
              <Mascot size={44} pose="calm" action="nod" breathe={false} replayKey={exportReady} />
              <AppText variant="captionStrong">Export ready</AppText>
            </View>
          ) : null}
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
            title={auth.status === 'signed-in' ? 'Signed in' : 'Sign in'}
            detail={
              !supabaseConfigured
                ? 'Not available in this build'
                : auth.status === 'signed-in'
                  ? (auth.email ?? 'This device')
                  : DISCLOSURE.settingsSignedOut
            }
            onPress={() => router.navigate('/sign-in')}
          />
          <Row
            icon={CreditCard}
            title="Subscription"
            detail="Free plan"
            onPress={() => router.navigate('/subscription')}
          />
          <Row
            icon={Globe}
            title="Language"
            detail="English only for now"
            onPress={() =>
              Alert.alert(
                'English only for now',
                'Filipino and Cebuano are planned. Nothing in VitaliQ is translated yet, so switching would only change the label.',
              )
            }
          />
          <Row
            icon={Sparkles}
            title="Replay the introduction"
            detail="How VitaliQ reads your data"
            onPress={() => {
              app.replayOnboarding();
              router.replace('/welcome');
            }}
          />
          <Row
            icon={Trash2}
            title="Delete my account"
            detail={
              deletion?.status === 'pending' && deletion.purgeAfter
                ? `Scheduled for ${new Date(deletion.purgeAfter).toDateString()} · tap to keep it`
                : '30-day grace period'
            }
            destructive
            onPress={onDeleteAccount}
          />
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
            <Row
              icon={Wrench}
              title="Mascot preview"
              detail="Poses and animations · development builds only"
              onPress={() => router.navigate('/dev/mascot')}
            />
          </View>
        </View>
      ) : null}

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl }}>
        <AppText variant="caption" color={colors.muted}>
          VitaliQ 1.0.0 · sample data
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
        <IconTile Icon={icon} tint={destructive ? colors.danger : undefined} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" color={destructive ? colors.danger : colors.ink}>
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
