import { Stack } from 'expo-router';
import { useColors } from '@/state/theme';

/** Profile and the family circle share the You tab. */
export default function YouLayout() {
  const colors = useColors();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.paper } }} />;
}
