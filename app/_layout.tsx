import { Session } from "@supabase/supabase-js";
import { useFonts } from "expo-font";
import { Stack, useRouter, useSegments } from "expo-router";
import { DefaultTheme, ThemeProvider as NavigationTheme } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { adoptAccountLanguage, restoreLanguage } from "../lib/i18n";
import { AuthPage } from "../components/auth-page";
import { isConfigured, supabase } from "../lib/supabase";
import { StatusBar } from "expo-status-bar";
import { NUMBER_STYLES } from "../lib/look";
import { ThemeProvider, useTheme } from "../lib/theme";
import { PreferencesProvider } from "../lib/preferences";

/** Pages are see-through, so the one background drawn below shows behind all of them. */
const SEE_THROUGH = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: "transparent" } };

function RootLayoutNav() {
    const [session, setSession] = useState<Session | null>(null);
    const [loading, setLoading] = useState(true);
    const [isRecoverySession, setIsRecoverySession] = useState(false);
    const router = useRouter();
    const segments = useSegments();
    const { isDark, colors } = useTheme();

    useEffect(() => {
        const hasRecoveryHash = typeof window !== "undefined"
            && new URLSearchParams(window.location.hash.slice(1)).get("type") === "recovery";
        if (hasRecoveryHash) setIsRecoverySession(true);

        // Initial session check
        supabase.auth.getSession().then(({ data: { session } }) => {
            setSession(session);
            setLoading(false);
        });

        // Listen for auth state changes
        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            setSession(session);
            if (event === "PASSWORD_RECOVERY") setIsRecoverySession(true);
        });

        return () => subscription.unsubscribe();
    }, []);

    const userId = session?.user.id;
    useEffect(() => { if (userId) adoptAccountLanguage(userId); }, [userId]);

    useEffect(() => {
        if (loading) return;

        const inAuthScreen = segments[0] === "auth";
        const inAppScreen = segments[0] === "app";
        const firstSegment = String(segments[0] ?? "");
        const isResetPasswordScreen = inAuthScreen
            && segments.slice(1).join("/") === "reset-password";

        if (session && isRecoverySession && !isResetPasswordScreen) {
            router.replace("/auth/reset-password" as any);
        } else if (session && inAuthScreen && !isResetPasswordScreen) {
            router.replace("/app/dashboard");
        } else if (session && (firstSegment === "" || firstSegment === "index")) {
            router.replace("/app/dashboard");
        } else if (!session && (inAppScreen || !["", "auth", "oauth"].includes(firstSegment))) { // oauth/consent has its own sign-in
            router.replace("/auth/welcome");
        } else if (!session && firstSegment === "") {
            router.replace("/auth/welcome");
        }
    }, [router, session, loading, segments, isRecoverySession]);

    return (
        <View style={{ flex: 1, backgroundColor: colors.background }}>
            <StatusBar style={isDark ? "light" : "dark"} />
            <NavigationTheme value={SEE_THROUGH}>
                <Stack screenOptions={{ headerShown: false }} />
            </NavigationTheme>
        </View>
    );
}

/** Shown until .env has the database's address and key. */
function SetupNeeded() {
    const { t } = useTranslation();
    const { colors } = useTheme();
    return <View style={{ flex: 1, backgroundColor: colors.background }}><AuthPage title={t("setup.title")} text={t("setup.text")} /></View>;
}

export default function RootLayout() {
    // Until it arrives, numbers are drawn in the usual lettering.
    useFonts({ [NUMBER_STYLES.tall.family]: NUMBER_STYLES.tall.file });
    // Nothing is drawn before the language is known, so the page never switches in front of the reader.
    const [ready, setReady] = useState(false);
    useEffect(() => { restoreLanguage().finally(() => setReady(true)); }, []);
    return (
        <ThemeProvider>
            <PreferencesProvider>
                {!ready ? null : isConfigured ? <RootLayoutNav /> : <SetupNeeded />}
            </PreferencesProvider>
        </ThemeProvider>
    );
}
