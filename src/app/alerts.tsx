import { Lock } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AccountFindings, AccountNotifications } from '@/components/account-results';
import { AppText } from '@/components/ui/app-text';
import { Divider, Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { Toggle } from '@/components/ui/toggle';
import { fonts, PAGE_X, space } from '@/constants/theme';
import { SourceBanner } from '@/components/health-ui';
import { ALERT_KIND_LABEL, ALERT_PREFS, ALERTS, type AlertItem } from '@/data/sample';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';

/**
 * Everything Vitaliq has told this student, and what it is allowed to tell them.
 * Health-change alerts sit at the top and cannot be switched off: a notification that
 * something in your body shifted is not a premium feature.
 */
export default function AlertsScreen() {
  const colors = useColors();
  // The alert list is sample content. It is only shown, labelled, in sample preview.
  const { mode } = useHealthData();
  const sample = mode === 'sample-preview';
  const [read, setRead] = useState<Set<string>>(new Set());
  const [prefs, setPrefs] = useState<Record<string, boolean>>(
    Object.fromEntries(ALERT_PREFS.map((p) => [p.kind, true])),
  );

  const unread = sample ? ALERTS.filter((a) => a.unread && !read.has(a.id)).length : 0;

  return (
    <Screen
      header={
        <SubScreenHeader
          title="Notifications"
          subtitle={
            !sample ? 'What Vitaliq has sent to your account.' : unread > 0 ? `${unread} you have not opened yet.` : 'You are up to date.'
          }
          fallback="/"
        />
      }>
      <SourceBanner
        mode={mode}
        note={
          sample
            ? 'These notifications are made up for showing the design.'
            : 'Notifications and findings here come from your account. Health readings are not uploaded from this build, so the server usually has nothing to analyse yet.'
        }
      />
      {sample ? (
        <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl }}>
          {ALERTS.map((a, i) => (
          <View key={a.id}>
            {i > 0 && <Divider />}
            <AlertRow
              alert={a}
              unread={a.unread && !read.has(a.id)}
              onPress={() => setRead((s) => new Set(s).add(a.id))}
            />
          </View>
        ))}
          <Divider />
        </View>
      ) : (
        <>
          <AccountNotifications />
          <AccountFindings />
        </>
      )}

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <SectionLabel>What Vitaliq may send</SectionLabel>
        <View style={{ marginTop: space.sm }}>
          {ALERT_PREFS.map((p) => (
            <View key={p.kind}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.lg,
                  minHeight: 80,
                  paddingVertical: space.lg,
                }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <AppText variant="bodyStrong">{p.title}</AppText>
                  <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
                    {p.detail}
                  </AppText>
                </View>
                {p.locked ? (
                  <View
                    accessible
                    accessibilityLabel="Always on, cannot be turned off"
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Lock size={14} color={colors.good} strokeWidth={2.25} />
                    <AppText variant="captionStrong" color={colors.good}>
                      Always on
                    </AppText>
                  </View>
                ) : (
                  <Toggle
                    label={p.title}
                    value={prefs[p.kind]}
                    onValueChange={(v) => setPrefs((s) => ({ ...s, [p.kind]: v }))}
                  />
                )}
              </View>
              <Divider />
            </View>
          ))}
        </View>
      </View>
    </Screen>
  );
}

function AlertRow({
  alert,
  unread,
  onPress,
}: {
  alert: AlertItem;
  unread: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      role="button"
      aria-label={`${unread ? 'Unread. ' : ''}${ALERT_KIND_LABEL[alert.kind]}, ${alert.time}. ${alert.title}. ${alert.body}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: space.md,
        paddingVertical: space.lg,
        minHeight: 88,
        opacity: pressed ? 0.6 : 1,
      })}>
      <View style={{ width: 8, paddingTop: 7 }} aria-hidden>
        {unread ? (
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />
        ) : null}
      </View>

      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <AppText
            variant="label"
            caps
            color={alert.safety ? colors.accentText : colors.muted}
            style={{ flex: 1 }}
            numberOfLines={1}>
            {ALERT_KIND_LABEL[alert.kind]}
          </AppText>
          <AppText variant="caption" color={colors.muted} style={{ fontSize: 12 }}>
            {alert.time}
          </AppText>
        </View>
        <AppText variant="heading" style={{ fontFamily: unread ? fonts.semibold : fonts.medium }}>
          {alert.title}
        </AppText>
        <AppText variant="body" color={colors.muted} style={{ lineHeight: 22 }}>
          {alert.body}
        </AppText>
      </View>
    </Pressable>
  );
}
