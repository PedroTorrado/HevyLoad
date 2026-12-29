import { Ionicons } from "@expo/vector-icons";
import { Stack, usePathname, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { useIsPhone } from "../../components/ui";
import { useHardware } from "../../lib/hardware";
import { useInsets } from "../../lib/insets";
import { useThemeColor } from "../../lib/theme";

const TABS = [
    { key: "today", icon: "home", route: "/app/dashboard", also: [] },
    { key: "plan", icon: "calendar", route: "/app/program-calendar", also: ["/app/plan-file", "/app/session"] },
    { key: "goals", icon: "flag", route: "/app/goals", also: [] },
    { key: "history", icon: "time", route: "/app/history", also: ["/app/workout", "/app/import"] },
    { key: "health", icon: "heart", route: "/app/recovery", also: [] },
    { key: "progress", icon: "stats-chart", route: "/app/analytics", also: ["/app/milestones", "/app/exercises", "/app/exercise"] },
    { key: "year", icon: "trophy", route: "/app/year", also: [] },
] as const;

function TabBar({ wide }: { wide: boolean }) {
    const pathname = usePathname();
    const router = useRouter();
    const insets = useInsets();
    const colors = useThemeColor();
    const { t } = useTranslation();
    const hardware = useHardware();
    // A phone has room for six. The year opens from Progress there.
    const tabs = wide ? TABS : TABS.filter((tab) => tab.key !== "year");
    return (
        <View
            accessibilityRole="tablist"
            style={[
                { backgroundColor: hardware ? colors.background : colors.surface, borderColor: hardware ? colors.rule : colors.border },
                wide ? [styles.rail, { paddingTop: insets.top + 20 }] : [styles.bar, { paddingBottom: insets.bottom }],
            ]}
        >
            {tabs.map((tab) => {
                const routes: string[] = [tab.route, ...tab.also, ...(!wide && tab.key === "progress" ? ["/app/year"] : [])];
                const active = routes.some((route) => pathname === route || pathname.startsWith(`${route}/`));
                const color = active ? colors.text : colors.secondaryText;
                return (
                    <Pressable
                        key={tab.key}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: active }}
                        onPress={() => { if (pathname !== tab.route) router.replace(tab.route as any); }}
                        style={[styles.tab, wide ? styles.tabWide : styles.tabNarrow]}
                    >
                        <View style={[styles.icon, active && { backgroundColor: colors.shape }, hardware?.key(active, active ? colors.shape : undefined)]}>
                            <Ionicons name={active ? tab.icon : `${tab.icon}-outline`} size={20} color={active ? colors.background : color} />
                        </View>
                        <Text numberOfLines={1} style={[styles.label, { color, fontWeight: active ? "700" : "400" }]}>{t(`app.nav.${tab.key}`)}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

export default function AppLayout() {
    const wide = !useIsPhone();
    return (
        <View style={{ flex: 1, flexDirection: wide ? "row" : "column" }}>
            {wide ? <TabBar wide /> : null}
            <View style={{ flex: 1, minWidth: 0 }}>
                <Stack screenOptions={{ headerShown: false }} />
            </View>
            {wide ? null : <TabBar wide={false} />}
        </View>
    );
}

const styles = StyleSheet.create({
    bar: { flexDirection: "row", borderTopWidth: 1, paddingHorizontal: 4 },
    rail: { width: 96, borderRightWidth: 1, gap: 6 },
    tab: { alignItems: "center", justifyContent: "center", gap: 3 },
    tabNarrow: { flex: 1, minWidth: 0, minHeight: 58 },
    tabWide: { minHeight: 64 },
    icon: { width: 44, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
    label: { fontSize: 12, letterSpacing: -0.2 },
});
