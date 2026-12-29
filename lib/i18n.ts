import AsyncStorage from "@react-native-async-storage/async-storage";
import { getLocales } from "expo-localization";
import i18n, { changeLanguage } from "i18next";
import { initReactI18next } from "react-i18next";

import en from "./locales/en.json";
import pt from "./locales/pt.json";
import { supabase } from "./supabase";

const resources = {
  en: { translation: en },
  pt: { translation: pt },
};

export type Language = keyof typeof resources;
const isLanguage = (value: unknown): value is Language => value === "en" || value === "pt";

/** Where this device keeps the language that was picked on it. */
const PICKED = "user-language";

const deviceLanguage = getLocales()[0]?.languageCode ?? "en";

i18n.use(initReactI18next).init({
  resources,
  lng: deviceLanguage === "pt" ? "pt" : "en",
  fallbackLng: "en",
  interpolation: {
    escapeValue: false,
  },
});

/** Changes the language and remembers it, on this device and in the account. */
export async function pickLanguage(language: Language, userId?: string) {
  await changeLanguage(language);
  await AsyncStorage.setItem(PICKED, language);
  if (!userId) return;
  const { error } = await supabase.from("profiles").update({ language }).eq("id", userId);
  if (error) console.error("Error saving the language:", error);
}

/** Goes back to the language picked on this device. Without one, the device's own language stays. */
export async function restoreLanguage() {
  try {
    const picked = await AsyncStorage.getItem(PICKED);
    if (isLanguage(picked) && picked !== i18n.language) await changeLanguage(picked);
  } catch (error) {
    console.error("Error loading the language:", error);
  }
}

/**
 * On a new device, takes over the language picked on another one.
 * Every account starts as English, so only another language there was really picked.
 */
export async function adoptAccountLanguage(userId: string) {
  try {
    if (await AsyncStorage.getItem(PICKED)) return;
    const { data } = await supabase.from("profiles").select("language").eq("id", userId).maybeSingle();
    if (isLanguage(data?.language) && data.language !== "en" && !(await AsyncStorage.getItem(PICKED))) {
      await changeLanguage(data.language);
      await AsyncStorage.setItem(PICKED, data.language);
    }
  } catch (error) {
    console.error("Error loading the account's language:", error);
  }
}

export default i18n;
