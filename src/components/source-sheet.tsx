import { Check, X } from 'lucide-react-native';
import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { Divider } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { liveStatusShort } from '@/health/dashboard';
import type { ExperienceMode } from '@/health/pipeline';
import { useHealthData } from '@/state/health-data';
import { useColors } from '@/state/theme';
import { useWatchLink } from '@/state/watch-link';

/**
 * Which source the readings come from.
 *
 * Only sources that exist are offered: with no watch paired there is one row, and the sheet
 * says how to get the other rather than listing a choice that cannot be made. The two are
 * never blended - a watch measures things a phone cannot, and averaging the two would produce
 * a baseline that belongs to neither.
 */
export function SourceSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { mode, setMode, active } = useHealthData();
  const watch = useWatchLink();

  const options: { mode: ExperienceMode; label: string; blurb: string }[] = [
    ...(watch.paired
      ? [
          {
            mode: 'device' as const,
            label: watch.device?.name ?? 'VITALIQ Band',
            blurb: watch.device
              ? `${watch.device.model} · ${watch.device.battery}% battery · ${watch.device.worn ? 'on your wrist' : 'not being worn'}`
              : 'Paired. Collecting readings from your wrist.',
          },
        ]
      : []),
    {
      mode: 'phone',
      label: 'This phone',
      blurb: 'Health Connect records written by your other apps and your phone’s own step counter.',
    },
  ];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable aria-label="Close" onPress={onClose} style={{ flex: 1, backgroundColor: colors.scrim }} />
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
              Reading source
            </AppText>
            <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
              {liveStatusShort(active.live)}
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
          {options.map((option, i) => {
            const on = option.mode === mode;
            return (
              <View key={option.mode}>
                {i > 0 && <Divider />}
                <Pressable
                  role="radio"
                  aria-checked={on}
                  aria-label={`${option.label}. ${option.blurb}`}
                  onPress={() => {
                    setMode(option.mode);
                    onClose();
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
                      {option.label}
                    </AppText>
                    <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
                      {option.blurb}
                    </AppText>
                  </View>
                  {on ? <Check size={18} color={colors.good} strokeWidth={2.5} /> : null}
                </Pressable>
              </View>
            );
          })}
          <Divider />
          {watch.available && !watch.paired ? (
            <AppText variant="caption" color={colors.muted} style={{ marginTop: space.lg, lineHeight: 19 }}>
              A VITALIQ Band records overnight heart rate, HRV, respiratory rate and skin temperature, which a
              phone cannot. Pair one from the You tab.
            </AppText>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
