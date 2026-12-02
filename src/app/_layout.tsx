// Per-weight subpaths, not the package barrel. The barrel re-exports every face the
// family ships - 18 weights, upright and italic - and Metro bundles all of them, so
// importing it costs about 12 MB of fonts to use six.
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { InterTight_600SemiBold } from '@expo-google-fonts/inter-tight/600SemiBold';
import { InterTight_700Bold } from '@expo-google-fonts/inter-tight/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SplashOverlay } from '@/components/splash-overlay';
import { duration } from '@/constants/motion';
import { AppStateProvider } from '@/state/app-state';
import { AuthProvider } from '@/state/auth';
import { HealthDataProvider } from '@/state/health-data';
import { ReadingSync } from '@/sync/use-reading-sync';
import { ThemeProvider, useTheme } from '@/state/theme';
import { WatchLinkProvider } from '@/state/watch-link';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // One family. Inter Tight is the same design drawn narrower, for display sizes only.
  const [loaded, error] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    InterTight_600SemiBold,
    InterTight_700Bold,
  });
  const ready = loaded || !!error;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        {/* AuthProvider wraps AppStateProvider: preferences mirror to the
            account, so app state needs to know whether there is a session. */}
        <AuthProvider>
          <AppStateProvider>
            {/* The watch link sits outside HealthDataProvider: the paired device is one of
                the two reading sources, so it has to exist before the source is chosen. */}
            <WatchLinkProvider>
              <HealthDataProvider>
              {/* Inert while HEALTH_SYNC_ENABLED is false. */}
              <ReadingSync />
              <Shell ready={ready} />
              </HealthDataProvider>
            </WatchLinkProvider>
          </AppStateProvider>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

/** Inside the provider, so the status bar and stack background follow the appearance setting. */
function Shell({ ready }: { ready: boolean }) {
  const { colors, scheme } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.paper },
          // A pushed page comes in from the right, so the stack has a direction and
          // going back is the reverse of going in. `animation` drives Android;
          // `animationDuration` is the iOS knob for the same transition.
          animation: 'slide_from_right',
          animationDuration: duration.screen,
        }}
      />
      <SplashOverlay ready={ready} />
    </View>
  );
}
