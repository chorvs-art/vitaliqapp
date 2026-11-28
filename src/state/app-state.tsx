import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import { scenarioById, type Scenario, type ScenarioId } from '@/data/sample';

type Prefs = {
  examMode: boolean;
  morningSummary: boolean;
  research: boolean;
  familyMonitoring: boolean;
};

type AppState = Prefs & {
  set: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
  /** False until the welcome flow is finished. */
  onboarded: boolean;
  finishOnboarding: () => void;
  replayOnboarding: () => void;
  /** Which set of readings today shows. Switched from the demo sheet. */
  scenarioId: ScenarioId;
  scenario: Scenario;
  setScenario: (id: ScenarioId) => void;
};

const Ctx = createContext<AppState | null>(null);

/** Preferences shared by Today, You and Family. In-memory for now; persist once accounts exist. */
export function AppStateProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>({
    examMode: true,
    morningSummary: true,
    research: false,
    familyMonitoring: true,
  });
  const [onboarded, setOnboarded] = useState(false);
  const [scenarioId, setScenarioId] = useState<ScenarioId>('normal');

  const value = useMemo<AppState>(
    () => ({
      ...prefs,
      set: (key, v) => setPrefs((p) => ({ ...p, [key]: v })),
      onboarded,
      finishOnboarding: () => setOnboarded(true),
      replayOnboarding: () => setOnboarded(false),
      scenarioId,
      scenario: scenarioById(scenarioId),
      setScenario: setScenarioId,
    }),
    [prefs, onboarded, scenarioId],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppState() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppState must be used inside AppStateProvider');
  return v;
}
