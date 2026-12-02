import { TextInput, View, type KeyboardTypeOptions } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { fonts, HAIRLINE, radius, space, TOUCH } from '@/constants/theme';
import type { ProfileDraft, ProfileField } from '@/lib/profile';
import { useColors } from '@/state/theme';

type Tone = 'indigo' | 'card';

const FIELDS: { key: ProfileField; label: string; unit?: string; keyboard: KeyboardTypeOptions; placeholder: string; max: number }[] = [
  { key: 'name', label: 'Name', keyboard: 'default', placeholder: 'Your name or nickname', max: 40 },
  { key: 'age', label: 'Age', unit: 'years', keyboard: 'number-pad', placeholder: '21', max: 3 },
  { key: 'weightKg', label: 'Weight', unit: 'kg', keyboard: 'decimal-pad', placeholder: '62', max: 5 },
  { key: 'heightCm', label: 'Height', unit: 'cm', keyboard: 'decimal-pad', placeholder: '170', max: 5 },
];

/**
 * Name, age, weight and height. Used on the indigo welcome screen and in the You tab's edit sheet,
 * so `tone` picks the colours. Errors show only once `showErrors` is set (after a submit), so the
 * form does not shout while it is being filled in.
 */
export function ProfileForm({
  draft,
  onChange,
  errors,
  showErrors,
  tone,
}: {
  draft: ProfileDraft;
  onChange: (next: ProfileDraft) => void;
  errors: Partial<Record<ProfileField, string>>;
  showErrors: boolean;
  tone: Tone;
}) {
  const colors = useColors();
  const ink = tone === 'indigo' ? colors.onIndigo : colors.ink;
  const muted = tone === 'indigo' ? colors.onIndigoMuted : colors.muted;
  const border = tone === 'indigo' ? colors.indigoSoft : colors.outline;
  const fill = tone === 'indigo' ? 'transparent' : colors.paper;
  const danger = tone === 'indigo' ? colors.dangerOnIndigo : colors.danger;

  const field = (f: (typeof FIELDS)[number]) => {
    const error = showErrors ? errors[f.key] : undefined;
    return (
      <View key={f.key} style={{ flex: 1, gap: 6 }}>
        <AppText variant="captionStrong" color={muted}>
          {f.unit ? `${f.label} (${f.unit})` : f.label}
        </AppText>
        <TextInput
          value={draft[f.key]}
          onChangeText={(v) => onChange({ ...draft, [f.key]: v })}
          keyboardType={f.keyboard}
          autoCapitalize={f.key === 'name' ? 'words' : 'none'}
          autoComplete={f.key === 'name' ? 'name' : 'off'}
          maxLength={f.max}
          placeholder={f.placeholder}
          placeholderTextColor={muted}
          aria-label={f.unit ? `${f.label} in ${f.unit}` : f.label}
          aria-invalid={!!error}
          style={{
            minHeight: TOUCH + 8,
            paddingHorizontal: space.md,
            borderRadius: radius.card,
            borderWidth: error ? 1.5 : HAIRLINE,
            borderColor: error ? danger : border,
            backgroundColor: fill,
            color: ink,
            fontFamily: fonts.medium,
            fontSize: 17,
          }}
        />
        {error ? (
          <AppText variant="caption" color={danger} accessibilityLiveRegion="polite">
            {error}
          </AppText>
        ) : null}
      </View>
    );
  };

  return (
    <View style={{ gap: space.lg }}>
      {field(FIELDS[0])}
      {field(FIELDS[1])}
      <View style={{ flexDirection: 'row', gap: space.md }}>
        {field(FIELDS[2])}
        {field(FIELDS[3])}
      </View>
    </View>
  );
}
