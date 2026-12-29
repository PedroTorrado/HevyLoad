import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import { Platform } from "react-native";
import "react-native-url-polyfill/auto";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

// Use a valid URL format for the placeholder to prevent the library from crashing the app process
const validUrl =
  supabaseUrl && supabaseUrl.startsWith("http")
    ? supabaseUrl
    : "https://placeholder-please-set-your-url.supabase.co";

const validKey = supabaseAnonKey || "placeholder-key";

/** Without these the app can only explain how to add them. */
export const isConfigured = Boolean(supabaseUrl?.startsWith("http") && supabaseAnonKey);

export const supabase = createClient(validUrl, validKey, {
  auth: {
    storage: Platform.OS === "web" ? undefined : AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === "web",
    // Bypass navigator.locks on Web to prevent "The lock request is aborted" crashes
    lock:
      Platform.OS === "web"
        ? async (_name, _acquireTimeout, fn) => await fn()
        : undefined,
  },
});

/** The person signed in on this device. It asks no server: the database checks every request by itself. */
export async function currentUser() {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user ?? null;
}
