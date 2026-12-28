import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import {
  applyAccentTheme,
  applyColorSchemeNoFlash,
  getResolvedDark,
  getStoredAccent,
  getStoredColorScheme,
  syncThemeColorMeta,
} from '@/lib/motion';
import type {
  AccentTheme,
  BootstrapData,
  ColorSchemePref,
  UserSummary,
} from '@/lib/types';

interface AppContextValue {
  bootstrap: BootstrapData | null;
  loading: boolean;
  error: string | null;
  user: UserSummary | null;
  members: UserSummary[];
  familyName: string;
  today: string;
  timezone: string;
  version: string;
  setupNeeded: boolean;
  registrationOpen: boolean;
  hasJoinCode: boolean;
  refreshBootstrap: () => Promise<BootstrapData | null>;
  setUser: (user: UserSummary | null) => void;
  logout: () => Promise<void>;
  colorScheme: ColorSchemePref;
  isDark: boolean;
  setColorScheme: (next: ColorSchemePref) => void;
  toggleDarkLight: () => void;
  accent: AccentTheme;
  setAccent: (next: AccentTheme) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function fallbackToday(): string {
  const d = new Date(Date.now() - 2 * 3600 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [colorScheme, setColorSchemeState] = useState<ColorSchemePref>(getStoredColorScheme);
  const [isDark, setIsDark] = useState<boolean>(() => getResolvedDark(getStoredColorScheme()));
  const [accent, setAccentState] = useState<AccentTheme>(getStoredAccent);

  // Keep resolved isDark & theme-color meta in sync on mount and OS changes
  useEffect(() => {
    syncThemeColorMeta(colorScheme);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (colorScheme === 'system') {
        applyColorSchemeNoFlash('system');
        setIsDark(mq.matches);
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [colorScheme]);

  const setColorScheme = useCallback((next: ColorSchemePref) => {
    setColorSchemeState(next);
    applyColorSchemeNoFlash(next);
    setIsDark(getResolvedDark(next));
  }, []);

  const toggleDarkLight = useCallback(() => {
    const currentlyDark = getResolvedDark(colorScheme);
    setColorScheme(currentlyDark ? 'light' : 'dark');
  }, [colorScheme, setColorScheme]);

  const setAccent = useCallback((next: AccentTheme) => {
    setAccentState(next);
    applyAccentTheme(next);
  }, []);

  const refreshBootstrap = useCallback(async (): Promise<BootstrapData | null> => {
    try {
      setError(null);
      const data = await api.bootstrap();
      setBootstrap(data);
      return data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect';
      setError(msg);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshBootstrap();
  }, [refreshBootstrap]);

  const setUser = useCallback((user: UserSummary | null) => {
    setBootstrap((prev) => (prev ? { ...prev, user } : prev));
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } finally {
      setBootstrap((prev) => (prev ? { ...prev, user: null } : prev));
    }
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      bootstrap,
      loading,
      error,
      user: bootstrap?.user ?? null,
      members: bootstrap?.members ?? [],
      familyName: bootstrap?.familyName ?? '干饭厨子',
      today: bootstrap?.today ?? fallbackToday(),
      timezone: bootstrap?.timezone ?? 'Asia/Shanghai',
      version: bootstrap?.version ?? '2.0.0',
      setupNeeded: bootstrap?.setupNeeded ?? false,
      registrationOpen: bootstrap?.registrationOpen ?? true,
      hasJoinCode: bootstrap?.hasJoinCode ?? false,
      refreshBootstrap,
      setUser,
      logout,
      colorScheme,
      isDark,
      setColorScheme,
      toggleDarkLight,
      accent,
      setAccent,
    }),
    [
      bootstrap,
      loading,
      error,
      refreshBootstrap,
      setUser,
      logout,
      colorScheme,
      isDark,
      setColorScheme,
      toggleDarkLight,
      accent,
      setAccent,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within AppProvider');
  }
  return ctx;
}
