import React, { createContext, useContext, useEffect, useState } from "react";
import { useColorScheme } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

export const Colors = {
  light: {
    background: "#FFFFFF",
    secondaryBackground: "#F9F9F9",
    card: "#F4F5F7",
    text: "#000000",
    secondaryText: "#5E6167",
    accentText: "#5E6167",
    border: "#E3E5E8",
    control: "#8A8D93",
    primary: "#000000",
    secondary: "#F0F0F0",
    error: "#D70015",
    success: "#1E8E3E",
    tint: "#0066D6",
    /** Only for something waiting on the lifter's decision. */
    suggestion: "#FFF1B8",
  },
  dark: {
    background: "#000000",
    secondaryBackground: "#121212",
    card: "#1C1C1E",
    text: "#FFFFFF",
    secondaryText: "#A0A0A0",
    accentText: "#A0A0A0",
    border: "#2C2C2E",
    control: "#77777C",
    primary: "#FFFFFF",
    secondary: "#2C2C2E",
    error: "#FF453A",
    success: "#32D74B",
    tint: "#0A84FF",
    suggestion: "#332A00",
  },
};

type ThemeMode = "light" | "dark" | "auto";

interface ThemeContextType {
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  colors: typeof Colors.light;
  isDark: boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeMode, setThemeModeState] = useState<ThemeMode>("auto");
  const [ready, setReady] = useState(false);
  const systemScheme = useColorScheme() ?? "light";

  useEffect(() => {
    // Load persisted theme
    AsyncStorage.getItem("user-theme").then((value) => {
      if (value === "light" || value === "dark" || value === "auto") {
        setThemeModeState(value);
      }
    }).catch((error) => console.error("Error loading theme:", error)).finally(() => setReady(true));
  }, []);

  const setThemeMode = async (mode: ThemeMode) => {
    setThemeModeState(mode);
    await AsyncStorage.setItem("user-theme", mode);
  };

  const isDark = themeMode === "auto" ? systemScheme === "dark" : themeMode === "dark";
  const colors = isDark ? Colors.dark : Colors.light;

  // The web build is drawn ahead of time without knowing the device's theme, language or size, and the browser
  // would keep those first colours. So nothing is drawn until the theme is known.
  if (!ready) return null;

  return (
    <ThemeContext.Provider value={{ themeMode, setThemeMode, colors, isDark }}>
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
