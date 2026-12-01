import { Check, X } from 'lucide-react-native';
import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { Divider } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { SCENARIOS } from '@/data/sample';
import { ENGINE_DEMO_LABEL, SAMPLE_PREVIEW_LABEL, type ExperienceMode } from '@/health/pipeline';
import { useAppState } from '@/state/app-state';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';

const MODES: { mode: ExperienceMode; label: string; blurb: string }[] = [
  { mode: 'live', label: 'Live connected health data', blurb: 'Your own Health Connect records, analysed on this phone.' },
  { mode: 'engine-demo', label: 'Engine demonstration', blurb: `${ENGINE_DEMO_LABEL}. Made-up records run through the real analysis.` },
  { mode: 'sample-preview', label: 'Sample design preview', blurb: `${SAMPLE_PREVIEW_LABEL}. Hand-written screens for showing the design.` },
];

/**
 * Chooses what the app shows: live Health Connect data, the engine demonstration on synthetic
 * fixtures, or the hand-written sample scenarios. This is the only place data is chosen by hand,
 * and the choice is always shown on screen.
 */
export function DemoSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { scenarioId, setScenario } = useAppState();
  const { mode, setMode } = useHealthData();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        aria-label="Close"
        onPress={onClose}
        style={{ flex: 1, backgroundColor: colors.scrim }}
      />
      <View
        style={{
          backgroundColor: colors.card,
          borderTopLeftRadius: radius.sheet,
          borderTopRightRadius: radius.sheet,
          paddingBottom: insets.bottom + space.lg,
        }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            paddingHorizontal: PAGE_X,
            paddingTop: space.xl,
            gap: space.md,
          }}>
          <View style={{ flex: 1, gap: 4 }}>
            <AppText variant="title" role="heading" aria-level={1} style={{ fontSize: 20, lineHeight: 26 }}>
              Data source
            </AppText>
            <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
              Choose what the app shows. Live data and demonstrations are never mixed.
            </AppText>
          </View>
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

        <View style={{ paddingHorizontal: PAGE_X, marginTop: space.lg }}>
          {MODES.map((m, i) => {
            const on = m.mode === mode;
            return (
              <View key={m.mode}>
                {i > 0 && <Divider />}
                <Pressable
                  role="radio"
                  aria-checked={on}
                  aria-label={`${m.label}. ${m.blurb}`}
                  onPress={() => {
                    setMode(m.mode);
                    if (m.mode !== 'sample-preview') onClose();
                  }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.md,
                    minHeight: 64,
                    paddingVertical: space.md,
                    opacity: pressed ? 0.6 : 1,
                  })}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <AppText variant="bodyStrong" style={{ fontFamily: on ? fonts.semibold : fonts.medium }}>
                      {m.label}
                    </AppText>
                    <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
                      {m.blurb}
                    </AppText>
                  </View>
                  {on ? <Check size={18} color={colors.good} strokeWidth={2.5} /> : null}
                </Pressable>
              </View>
            );
          })}
          <Divider />
        </View>

        {mode === 'sample-preview' ? (
        <View style={{ paddingHorizontal: PAGE_X, marginTop: space.lg }}>
          <AppText variant="label" caps color={colors.muted}>
            Sample scenarios
          </AppText>
          {SCENARIOS.map((s, i) => {
            const on = s.id === scenarioId;
            return (
              <View key={s.id}>
                {i > 0 && <Divider />}
                <Pressable
                  role="radio"
                  aria-checked={on}
                  aria-label={`${s.label}. ${s.blurb}`}
                  onPress={() => {
                    setScenario(s.id);
                    onClose();
                  }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.md,
                    minHeight: 72,
                    paddingVertical: space.md,
                    opacity: pressed ? 0.6 : 1,
                  })}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <AppText variant="bodyStrong" style={{ fontFamily: on ? fonts.semibold : fonts.medium }}>
                      {s.label}
                    </AppText>
                    <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
                      {s.blurb}
                    </AppText>
                  </View>
                  {on ? <Check size={18} color={colors.good} strokeWidth={2.5} /> : null}
                </Pressable>
              </View>
            );
          })}
          <Divider />
          <AppText variant="caption" color={colors.muted} style={{ marginTop: space.lg, lineHeight: 19 }}>
            All three sets are made up for showing the app. Nothing here is a real person&apos;s health data.
          </AppText>
        </View>
        ) : null}
      </View>
    </Modal>
  );
}
