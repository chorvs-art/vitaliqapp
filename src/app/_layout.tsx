// Per-weight subpaths, not the package barrel. The barrel re-exports every face the
// family ships - 18 weights, upright and italic - and Metro bundles all of them, so
// importing it costs about 12 MB of fonts to use four.
import { Montserrat_400Regular } from '@expo-google-fonts/montserrat/400Regular';
import { Montserrat_500Medium } from '@expo-google-fonts/montserrat/500Medium';
import { Montserrat_600SemiBold } from '@expo-google-fonts/montserrat/600SemiBold';
import { Montserrat_700Bold } from '@expo-google-fonts/montserrat/700Bold';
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
import { ProfileProvider } from '@/state/profile';
import { ReadingSync } from '@/sync/use-reading-sync';
import { ThemeProvider, useTheme } from '@/state/theme';
import { WatchLinkProvider } from '@/state/watch-link';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // One family: Montserrat, VitaliQ's primary font. Four weights; display sizes reuse 600/700.
  const [loaded, error] = useFonts({
    Montserrat_400Regular,
    Montserrat_500Medium,
    Montserrat_600SemiBold,
    Montserrat_700Bold,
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
          <ProfileProvider>
            {/* The watch link sits outside HealthDataProvider: the paired device is one of
                the two reading sources, so it has to exist before the source is chosen. */}
            <WatchLinkProvider>
              <HealthDataProvider>
              {/* Inert while HEALTH_SYNC_ENABLED is false. */}
              <ReadingSync />
              <Shell ready={ready} />
              </HealthDataProvider>
            </WatchLinkProvider>
          </ProfileProvider>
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
