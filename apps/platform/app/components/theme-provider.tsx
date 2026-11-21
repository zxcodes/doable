import { ScriptOnce } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import {
  colorThemes,
  DEFAULT_COLOR_THEMES,
  STORAGE_KEY,
  COLOR_THEME_STORAGE_KEY,
  LANDING_THEME_COLOR,
  THEME_COLORS,
  themeScript,
  type ThemePreference,
  type ResolvedTheme,
  type ColorTheme,
} from "./theme-config";
import { ThemeContext } from "./theme-context";

function normalizeThemePreference(value: string | null): ThemePreference {
  return value === "dark" || value === "light" || value === "system" ? value : "system";
}

function normalizeColorTheme(value: string | null): ColorTheme | null {
  return colorThemes.find((theme) => theme.value === value)?.value ?? null;
}

function getSystemTheme(): ResolvedTheme {
  const browserWindow = globalThis.window;
  return browserWindow?.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function readStorage(key: string): string | null {
  const browserWindow = globalThis.window;
  if (!browserWindow) return null;
  try {
    return browserWindow.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Theme changes still apply when storage is unavailable.
  }
}

export function ThemeProvider({
  children,
  landing = false,
}: {
  children: ReactNode;
  landing?: boolean;
}) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    normalizeThemePreference(readStorage(STORAGE_KEY)),
  );
  const [chosenColorTheme, setColorThemeState] = useState<ColorTheme | null>(() =>
    normalizeColorTheme(readStorage(COLOR_THEME_STORAGE_KEY)),
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme);
  const resolvedTheme = preference === "system" ? systemTheme : preference;
  const colorTheme = chosenColorTheme ?? DEFAULT_COLOR_THEMES[resolvedTheme];

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const update = () => setSystemTheme(media.matches ? "light" : "dark");
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = colorTheme;
    root.classList.toggle("dark", resolvedTheme === "dark");
    root.classList.toggle("light", resolvedTheme === "light");
    root.style.colorScheme = resolvedTheme;
    const color = landing
      ? LANDING_THEME_COLOR
      : getComputedStyle(root).getPropertyValue("--theme-color").trim() ||
        THEME_COLORS[resolvedTheme];
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.removeAttribute("media");
      meta.setAttribute("content", color);
    }
  }, [resolvedTheme, colorTheme, landing]);

  const value = useMemo(
    () => ({
      preference,
      resolvedTheme,
      colorTheme,
      setPreference: (next: ThemePreference) => {
        setPreferenceState(next);
        writeStorage(STORAGE_KEY, next);
      },
      setColorTheme: (next: ColorTheme) => {
        setColorThemeState(next);
        writeStorage(COLOR_THEME_STORAGE_KEY, next);
      },
    }),
    [preference, resolvedTheme, colorTheme],
  );

  return (
    <>
      <ScriptOnce>{themeScript}</ScriptOnce>
      <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
    </>
  );
}

/** A palette's accent on its panel, for compact theme pickers. */
export function ThemeSwatch({ colorTheme }: { colorTheme: ColorTheme }) {
  return (
    <span
      aria-hidden="true"
      data-theme={colorTheme}
      className="flex size-3.5 items-center justify-center rounded-full bg-panel shadow-panel"
    >
      <span className="size-2 rounded-full bg-brand" />
    </span>
  );
}
