import { Platform } from "react-native";

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/;

/** The address other devices and Claude can use for this HevyLoad, or null when it only runs on this computer. */
export function publicAddress(): string | null {
    const here = Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "";
    if (here && !LOCAL.test(here)) return here;
    return process.env.EXPO_PUBLIC_APP_ADDRESS?.replace(/\/$/, "") || null;
}
