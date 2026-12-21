import { emit, listen } from "@tauri-apps/api/event";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useGlobalKeyboardShortcut } from "@/hooks/useGlobalKeyboardShortcut";
import { applyTheme } from "@/lib/apply-theme";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedThemeMode = "light" | "dark";

export const THEME_STORAGE_KEY = "themeMode";
export const THEME_CHANGED_EVENT = "theme-mode-changed";

export interface ThemeContextValue {
  themeMode: ThemeMode;
  resolvedThemeMode: ResolvedThemeMode;
  setThemeMode: (themeMode: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export const parseThemeMode = (value: unknown): ThemeMode | null =>
  value === "light" || value === "dark" || value === "system" ? value : null;

const getInitialTheme = (): ThemeMode =>
  parseThemeMode(localStorage.getItem(THEME_STORAGE_KEY)) ?? "system";

const hasTauriRuntime = () => "__TAURI_INTERNALS__" in window;

const getSystemTheme = (): ResolvedThemeMode =>
  window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";

/**
 * Owns theme state: the user's choice (light/dark/system), the resolved value
 * once "system" is applied, and the side effects that mirror it onto the
 * document (the `dark` class, `color-scheme`, and localStorage) and sync it
 * across windows (such as the prewarmed tray flyout). Also wires the
 * Cmd/Ctrl+J toggle shortcut.
 */
export const ThemeProvider = ({
  children,
  /**
   * Whether this provider mirrors its theme onto the document (the `dark` class,
   * `color-scheme`, and shared localStorage). The widget window sets this to
   * false: each widget owns its own light/dark appearance and drives the `dark`
   * class itself (see `WidgetScreen`), so the app theme must not leak in — and a
   * widget must never write the app's stored theme preference to localStorage.
   */
  manageDocument = true,
}: {
  children: ReactNode;
  manageDocument?: boolean;
}) => {
  const [themeMode, setThemeModeState] = useState<ThemeMode>(getInitialTheme);
  const [systemThemeMode, setSystemThemeMode] =
    useState<ResolvedThemeMode>(getSystemTheme);
  const resolvedThemeMode =
    themeMode === "system" ? systemThemeMode : themeMode;

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => setSystemThemeMode(getSystemTheme());

    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  // Before paint, so colors computed in React and in CSS change together.
  useLayoutEffect(() => {
    if (!manageDocument) return;
    applyTheme(resolvedThemeMode);
  }, [resolvedThemeMode, manageDocument]);

  // Keep prewarmed secondary windows (like the tray flyout) in sync when
  // another window changes the app theme.
  useEffect(() => {
    if (!manageDocument) return;

    const syncFromStorage = () => {
      setThemeModeState(getInitialTheme());
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
      setThemeModeState(parseThemeMode(event.newValue) ?? "system");
    };

    const onVisibilityChange = () => {
      if (!document.hidden) syncFromStorage();
    };

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", syncFromStorage);
    document.addEventListener("visibilitychange", onVisibilityChange);

    let active = true;
    const unlistenPromise = hasTauriRuntime()
      ? listen<unknown>(THEME_CHANGED_EVENT, (event) => {
          if (!active) return;
          const next = parseThemeMode(event.payload);
          if (next) setThemeModeState(next);
        })
      : null;

    return () => {
      active = false;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", syncFromStorage);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (unlistenPromise) {
        void unlistenPromise
          .then((unlisten) => unlisten())
          .catch(() => undefined);
      }
    };
  }, [manageDocument]);

  const setThemeMode = useCallback(
    (next: ThemeMode) => {
      setThemeModeState(next);
      if (!manageDocument) return;
      localStorage.setItem(THEME_STORAGE_KEY, next);
      if (hasTauriRuntime()) {
        void emit(THEME_CHANGED_EVENT, next).catch(() => undefined);
      }
    },
    [manageDocument],
  );

  const toggleTheme = useCallback(
    () => setThemeMode(resolvedThemeMode === "dark" ? "light" : "dark"),
    [resolvedThemeMode, setThemeMode],
  );

  useGlobalKeyboardShortcut({ key: "j", mod: true }, toggleTheme);

  const value = useMemo(
    () => ({ themeMode, resolvedThemeMode, setThemeMode, toggleTheme }),
    [themeMode, resolvedThemeMode, setThemeMode, toggleTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextValue => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
};
