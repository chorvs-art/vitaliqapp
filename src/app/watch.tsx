import { router } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  ActivityFace,
  BodyFace,
  HeartFace,
  PatternFace,
  ReadinessFace,
  SleepFace,
} from '@/components/watch-faces';
import { AppText } from '@/components/ui/app-text';
import { fonts, PAGE_X, space } from '@/constants/theme';
import { WATCH } from '@/data/sample';
import { useAppState } from '@/state/app-state';
import { useColors } from '@/state/theme';

/** Same order as the faces on the watch itself, so the preview is not a different app. */
const FACES = [
  { key: 'readiness', caption: 'Readiness', Face: ReadinessFace },
  { key: 'sleep', caption: 'Sleep', Face: SleepFace },
  { key: 'heart', caption: 'Heart · Wear OS', Face: HeartFace },
  { key: 'body', caption: 'Body · Wear OS', Face: BodyFace },
  { key: 'activity', caption: 'Activity · Wear OS', Face: ActivityFace },
  { key: 'pattern', caption: 'Pattern alert', Face: PatternFace },
] as const;

/** What the paired watch shows. Swipe through the six faces. */
export default function WatchScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { scenario } = useAppState();
  const [page, setPage] = useState(0);
  // width is 0 during the web server render, so keep a sane floor.
  const faceSize = Math.max(200, Math.min(width - PAGE_X * 2 - 40, 300));

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.paper,
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
      }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: PAGE_X - 10,
          paddingTop: space.sm,
        }}>
        <Pressable
          role="button"
          aria-label="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/you'))}
          style={{
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <ChevronLeft size={24} color={colors.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <AppText variant="title" role="heading" aria-level={1} style={{ fontSize: 22, lineHeight: 28 }}>
            {WATCH.name}
          </AppText>
          {/* The faces below render sample readings; the watch is not connected in this build. */}
          <AppText variant="caption" color={colors.muted}>
            Watch face preview · sample readings, not connected health data
          </AppText>
        </View>
      </View>

      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={(e) => {
          const next = Math.round(e.nativeEvent.contentOffset.x / width);
          if (next !== page) setPage(next);
        }}
        style={{ flexGrow: 0, marginTop: space.huge }}>
        {FACES.map(({ key, caption, Face }) => (
          <View key={key} style={{ width, alignItems: 'center', gap: space.xl }}>
            <Face size={faceSize} scenario={scenario} />
            <AppText variant="heading" color={colors.muted} style={{ fontFamily: fonts.medium }}>
              {caption}
            </AppText>
          </View>
        ))}
      </ScrollView>

      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'center',
          gap: 6,
          marginTop: space.xl,
        }}
        aria-hidden>
        {FACES.map((f, i) => (
          <View
            key={f.key}
            style={{
              width: i === page ? 18 : 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: i === page ? colors.accent : colors.bar,
            }}
          />
        ))}
      </View>

      <AppText
        variant="caption"
        color={colors.muted}
        style={{
          textAlign: 'center',
          marginTop: space.lg,
          paddingHorizontal: PAGE_X,
        }}>
        Swipe to see each face as it appears on your wrist.
      </AppText>
    </View>
  );
}
