import { Stack, usePathname, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useIsPhone } from "../../components/ui";
import { useThemeColor } from "../../lib/theme";

const TABS = [
    { key: "today", route: "/app/dashboard", also: [] },
    { key: "plan", route: "/app/program-calendar", also: ["/app/plan-file"] },
    { key: "goals", route: "/app/goals", also: [] },
    { key: "history", route: "/app/history", also: ["/app/workout", "/app/import"] },
    { key: "progress", route: "/app/analytics", also: ["/app/milestones", "/app/exercises", "/app/exercise"] },
] as const;

function TabBar({ wide }: { wide: boolean }) {
    const pathname = usePathname();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const colors = useThemeColor();
    const { t } = useTranslation();
    return (
        <View
            accessibilityRole="tablist"
            style={[
                styles.bar,
                { backgroundColor: colors.background, borderColor: colors.border },
                wide ? { borderBottomWidth: 1, paddingTop: insets.top, justifyContent: "center" } : { borderTopWidth: 1, paddingBottom: insets.bottom },
            ]}
        >
            {TABS.map((tab) => {
                const active = [tab.route, ...tab.also].some((route) => pathname === route || pathname.startsWith(`${route}/`));
                return (
                    <Pressable
                        key={tab.key}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: active }}
                        onPress={() => { if (pathname !== tab.route) router.replace(tab.route as any); }}
                        style={[styles.tab, wide ? styles.tabWide : styles.tabNarrow]}
                    >
                        <Text numberOfLines={1} style={[styles.label, { color: active ? colors.text : colors.secondaryText, fontWeight: active ? "800" : "600" }]}>{t(`app.nav.${tab.key}`)}</Text>
                        <View style={[styles.marker, { backgroundColor: active ? colors.tint : "transparent" }]} />
                    </Pressable>
                );
            })}
        </View>
    );
}

export default function AppLayout() {
    const wide = !useIsPhone();
    const colors = useThemeColor();
    return (
        <View style={{ flex: 1, backgroundColor: colors.background }}>
            {wide ? <TabBar wide /> : null}
            <View style={{ flex: 1 }}>
                <Stack screenOptions={{ headerShown: false }} />
            </View>
            {wide ? null : <TabBar wide={false} />}
        </View>
    );
}

const styles = StyleSheet.create({
    bar: { flexDirection: "row" },
    tab: { minHeight: 56, alignItems: "center", justifyContent: "center", gap: 6 },
    tabNarrow: { flex: 1, minHeight: 48, gap: 4 },
    tabWide: { paddingHorizontal: 20 },
    label: { fontSize: 14 },
    marker: { width: 20, height: 4, borderRadius: 1.5, transform: [{ skewX: "-18deg" }] },
});
