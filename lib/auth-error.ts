import type { AuthError } from "@supabase/supabase-js";

/** The app's own words for what went wrong while signing in or changing a password, as a translation key. */
export function authErrorKey(error: AuthError): string {
    if (error.code === "invalid_credentials") return "auth.error.credentials";
    if (error.code === "same_password") return "auth.error.same_password";
    if (error.code === "weak_password") return "auth.error.weak_password";
    if (error.status === 429) return "auth.error.too_many";
    if (error.name === "AuthRetryableFetchError") return "auth.error.connection";
    return "auth.error.other";
}
