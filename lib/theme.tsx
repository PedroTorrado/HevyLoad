import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Platform, useColorScheme } from "react-native";
import { loadAsync } from "expo-font";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { FIRST_LOOK, HEALTH_COLORS, NUMBER_STYLES, PALETTES, readLook, SESSION_COLORS, type Look } from "./look";

export const Colors = {
  light: {
    background: "#EEF2F7",
    /** Boxes, which are kept for things that can be tapped or decided on. */
    surface: "#FBFCFE",
    secondaryBackground: "#F6F8FB",
    card: "#FBFCFE",
    text: "#2A3A52",
    /** Rings, bars and lines for things that have no colour of their own. */
    shape: "#4A5F7A",
    /** The line above each part of a page. */
    rule: "#B3BDCA",
    secondaryText: "#525B69",
    accentText: "#525B69",
    border: "#CDD5DF",
    control: "#7E8794",
    primary: "#0D1420",
    secondary: "#D5DCE5",
    error: "#D70015",
    /** Done, reached or better than before. */
    success: "#187A33",
    /** Strength, and nothing else. */
    tint: "#0066D6",
    /** Running, and nothing else. */
    run: "#B85600",
    /** Mixed sessions, such as Hyrox, and nothing else. */
    mixed: "#0E9F8E",
    /** Health data: sleep, heart and energy, and nothing else. */
    sleep: "#6D28C9",
    heart: "#C41E63",
    energy: "#0089BD",
    /** Text and icons on top of any of the four colours above. */
    onColor: "#FFFFFF",
    /** Only for something waiting on the lifter's decision. */
    suggestion: "#FFF1B8",
  },
  dark: {
    background: "#0B1118",
    surface: "#1C232C",
    secondaryBackground: "#141B24",
    card: "#1C232C",
    text: "#F5F8FB",
    shape: "#C3CFDD",
    rule: "#46525F",
    secondaryText: "#A9B4C1",
    accentText: "#A9B4C1",
    border: "#303A46",
    control: "#7D8896",
    primary: "#F5F8FB",
    secondary: "#2B3540",
    error: "#FF453A",
    success: "#32D74B",
    tint: "#1F8CFF",
    run: "#E0812F",
    mixed: "#0E9F8E",
    sleep: "#A97BFF",
    heart: "#FF5C8D",
    energy: "#36C5F0",
    onColor: "#0B1118",
    suggestion: "#332A00",
  },
};

type ThemeMode = "light" | "dark" | "auto";

interface ThemeContextType {
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  colors: typeof Colors.light;
  isDark: boolean;
  look: Look;
  /** Changes parts of the look and remembers them on this device. */
  changeLook: (parts: Partial<Look>) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeMode, setThemeModeState] = useState<ThemeMode>("auto");
  const [look, setLook] = useState<Look>(FIRST_LOOK);
  const [ready, setReady] = useState(false);
  const systemScheme = useColorScheme() ?? "light";

  useEffect(() => {
    // Load persisted theme
    Promise.all([AsyncStorage.getItem("user-theme"), AsyncStorage.getItem("user-look")]).then(([value, saved]) => {
      setLook(readLook(saved));
      if (value === "light" || value === "dark" || value === "auto") {
        setThemeModeState(value);
      }
    }).catch((error) => console.error("Error loading theme:", error)).finally(() => setReady(true));
  }, []);

  const setThemeMode = async (mode: ThemeMode) => {
    setThemeModeState(mode);
    await AsyncStorage.setItem("user-theme", mode);
  };

  const changeLook = (parts: Partial<Look>) => {
    const next = { ...look, ...parts };
    setLook(next);
    AsyncStorage.setItem("user-look", JSON.stringify(next)).catch((error) => console.error("Error saving the look:", error));
  };

  const isDark = themeMode === "auto" ? systemScheme === "dark" : themeMode === "dark";
  const scheme = isDark ? "dark" : "light";
  const colors = useMemo(() => ({ ...Colors[scheme], ...PALETTES[look.palette][scheme], ...SESSION_COLORS[look.sessions][scheme], ...HEALTH_COLORS[look.sessions][scheme] }), [scheme, look.palette, look.sessions]);

  useEffect(() => {
    if (!ready) return;
    const { family, file } = NUMBER_STYLES[look.numbers];
    loadAsync({ [family]: file }).catch((error) => console.error("Error loading the number style:", error));
    if (Platform.OS === "web") document.documentElement.style.setProperty("--numbers", `${family}, ${NUMBER_STYLES.tall.family}`);
  }, [ready, look.numbers]);

  useEffect(() => {
    // The words in charts are not our Text, so the page's own style (in +html.tsx) looks after them.
    if (ready && Platform.OS === "web") document.documentElement.dataset.build = look.build;
  }, [ready, look.build]);

  useEffect(() => {
    if (!ready || Platform.OS !== "web") return;
    // The browser's own edges, such as the phone's status bar, follow the page.
    document.body.style.background = colors.background;
    document.querySelectorAll('meta[name="theme-color"]').forEach((tag) => tag.setAttribute("content", colors.background));
  }, [ready, colors.background]);

  // The web build is drawn ahead of time without knowing the device's theme, language or size, and the browser
  // would keep those first colours. So nothing is drawn until the theme is known.
  if (!ready) return null;

  return (
    <ThemeContext.Provider value={{ themeMode, setThemeMode, colors, isDark, look, changeLook }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}

// Keeping this for backward compatibility if needed, but useTheme is preferred
export function useThemeColor() {
  const { colors } = useTheme();
  return colors;
}

/** The three kinds of session, in the order they are stacked. */
export const KINDS = ["other", "run", "mixed"] as const;
export type Kind = (typeof KINDS)[number];
export const kindOf = (mode: string): Kind => mode === "running" ? "run" : mode === "weight_training" ? "other" : "mixed";

/** The one colour that belongs to a kind of session. Totals and health have none: they use the text colour. */
export function useKindColor() {
  const colors = useThemeColor();
  return (kind: Kind) => kind === "run" ? colors.run : kind === "mixed" ? colors.mixed : colors.tint;
}

/** Lettering for big numbers. It has one weight, so never ask it for a bolder one. */
export const NUMBERS = Platform.select({ web: "var(--numbers)", default: NUMBER_STYLES.tall.family });
