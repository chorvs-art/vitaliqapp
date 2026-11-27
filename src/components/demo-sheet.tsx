import { Check, X } from 'lucide-react-native';
import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { Divider } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { SCENARIOS } from '@/data/sample';
import { useAppState } from '@/state/app-state';
import { useColors } from '@/state/theme';

/**
 * Feeds the app a different set of readings so a change can be shown happening rather
 * than described. This stands in for the sync that will one day pull real readings in,
 * and it is the only place in the app where data is chosen by hand.
 */
export function DemoSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { scenarioId, setScenario } = useAppState();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        aria-label="Close"
        onPress={onClose}
        style={{ flex: 1, backgroundColor: colors.scrim }}
      />
      <View
        style={{
          backgroundColor: colors.paper,
          borderTopLeftRadius: radius.card,
          borderTopRightRadius: radius.card,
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
              Sample readings
            </AppText>
            <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
              Swap in a different few days to see how Vitaliq reads them.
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
      </View>
    </Modal>
  );
}
