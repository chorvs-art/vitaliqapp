import { X } from 'lucide-react-native';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { Divider } from '@/components/ui/screen';
import { PAGE_X, radius, space, TOUCH } from '@/constants/theme';
import { useColors } from '@/state/theme';

/**
 * The numbers behind one finding: how it compares with the person's baseline, and whether it
 * repeated. Kept off the card so the card stays short; one tap on its info button opens this.
 * Same sheet shape as the reading-source sheet.
 */
export function FindingDetailsSheet({
  visible,
  onClose,
  title,
  comparison,
  persistence,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  comparison: string | null;
  persistence: string | null;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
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
            {title}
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
        <ScrollView style={{ marginTop: space.md }} contentContainerStyle={{ paddingHorizontal: PAGE_X }}>
          {comparison ? <Block label="Compared with your usual" text={comparison} /> : null}
          {comparison && persistence ? <Divider /> : null}
          {persistence ? <Block label="Does it keep happening?" text={persistence} /> : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

function Block({ label, text }: { label: string; text: string }) {
  const colors = useColors();
  return (
    <View style={{ paddingVertical: space.md, gap: 4 }}>
      <AppText variant="bodyStrong">{label}</AppText>
      <AppText variant="body" color={colors.muted} selectable style={{ lineHeight: 24 }}>
        {text}
      </AppText>
    </View>
  );
}
