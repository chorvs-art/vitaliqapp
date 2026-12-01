import {
  Montserrat_400Regular,
  Montserrat_500Medium,
  Montserrat_600SemiBold,
  Montserrat_700Bold,
} from '@expo-google-fonts/montserrat';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SplashOverlay } from '@/components/splash-overlay';
import { AppStateProvider } from '@/state/app-state';
import { AuthProvider } from '@/state/auth';
import { HealthDataProvider } from '@/state/health-data';
import { ReadingSync } from '@/sync/use-reading-sync';
import { ThemeProvider, useTheme } from '@/state/theme';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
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
            <HealthDataProvider>
              {/* Inert while HEALTH_SYNC_ENABLED is false. */}
              <ReadingSync />
              <Shell ready={ready} />
            </HealthDataProvider>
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
        }}
      />
      <SplashOverlay ready={ready} />
    </View>
  );
}
