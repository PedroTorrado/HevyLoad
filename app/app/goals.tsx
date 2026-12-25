import { Ionicons } from "@expo/vector-icons";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { groupGoalsByDate, loadPlanProgress, type PlanProgress } from "../../lib/plan-goals";
import { GoalDetail } from "../../components/goal";
import { Screen, useDateText, WeekStrip } from "../../components/ui";
import { useThemeColor } from "../../lib/theme";

export default function Goals() {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();

    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [plan, setPlan] = useState<PlanProgress | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setFailed(false);
        try {
            setPlan(await loadPlanProgress());
        } catch (error) {
            console.error("Error loading goals:", error);
            setFailed(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useFocusEffect(useCallback(() => { load(); }, [load]));

    const formatDate = useDateText();

    function renderPlan(progress: PlanProgress) {
        const { stats } = progress;
        const groups = groupGoalsByDate(progress.targets);
        const today = new Date();
        const nextDate = groups.find((group) => differenceInCalendarDays(parseISO(group.date), today) >= 0)?.date;
        const testWeeks = new Set(groups.map((group) => Math.floor(differenceInCalendarDays(parseISO(group.date), parseISO(progress.start_date)) / 7) + 1));

        const dayDistance = (date: string) => {
            const days = differenceInCalendarDays(parseISO(date), today);
            if (days === 0) return t("app.goals.today");
            return days > 0 ? t("app.goals.in_days", { count: days }) : t("app.goals.done_on");
        };

        return (
            <>
                <Text style={[styles.event, { color: colors.text }]}>
                    {progress.days_to_event > 0
                        ? t("app.goals.countdown", { count: progress.days_to_event, event: progress.event_name })
                        : progress.event_name}
                </Text>

                <WeekStrip weeks={stats.weeks} current={stats.week} tall={testWeeks} />
                <Text style={[styles.caption, { color: colors.secondaryText }]}>
                    {t("app.goals.week_summary", { week: stats.week, weeks: stats.weeks, done: stats.sessions_done, due: stats.sessions_due })}
                </Text>

                {groups.length === 0 ? <Text style={[styles.message, { color: colors.secondaryText }]}>{t("app.goals.no_targets")}</Text> : null}
                <View style={styles.route}>
                    {groups.map((group, index) => {
                        const isNext = group.date === nextDate;
                        return (
                            <View key={group.date} style={styles.stop}>
                                <View style={styles.rail}>
                                    <View style={[styles.node, { borderColor: isNext ? colors.tint : colors.secondaryText, backgroundColor: isNext ? colors.tint : colors.background }]} />
                                    {index < groups.length - 1 ? <View style={[styles.railLine, { backgroundColor: colors.border }]} /> : null}
                                </View>
                                <View style={styles.stopBody}>
                                    <View style={styles.stopHeading}>
                                        <Text style={[styles.stopDate, { color: isNext ? colors.tint : colors.text }]}>{formatDate(group.date, "EEEE d MMMM")}</Text>
                                        <Text style={[styles.stopDistance, { color: colors.secondaryText }]}>{dayDistance(group.date)}</Text>
                                    </View>
                                    {group.goals.map((goal) => <GoalDetail key={goal.id} goal={goal} />)}
                                </View>
                            </View>
                        );
                    })}
                </View>

                {progress.achievements.length ? (
                    <View style={[styles.achievements, { borderTopColor: colors.border }]}>
                        <Text style={[styles.sectionTitle, { color: colors.text }]}>{t("app.goals.achievements")}</Text>
                        {progress.achievements.map((item) => (
                            <View key={`${item.kind}-${item.title}-${item.date}`} style={styles.achievement}>
                                <Ionicons name={item.icon in Ionicons.glyphMap ? item.icon as keyof typeof Ionicons.glyphMap : "trophy"} size={20} color={colors.tint} />
                                <Text style={[styles.achievementTitle, { color: colors.text }]}>{item.title}</Text>
                                {item.date ? <Text style={[styles.stopDistance, { color: colors.secondaryText }]}>{formatDate(item.date, "d MMM")}</Text> : null}
                            </View>
                        ))}
                    </View>
                ) : null}
            </>
        );
    }

    function renderBody() {
        if (loading && !plan) return <ActivityIndicator size="large" color={colors.tint} style={styles.loader} />;
        if (!failed && plan) return renderPlan(plan);
        return (
            <View style={styles.empty}>
                <Text style={[styles.message, { color: colors.text }]}>{t(failed ? "app.goals.error" : "app.goals.no_plan")}</Text>
                <Pressable
                    accessibilityRole="button"
                    onPress={failed ? load : () => router.push("/app/program-calendar" as any)}
                    style={({ pressed }) => [styles.button, { backgroundColor: colors.tint, opacity: pressed ? 0.75 : 1 }]}
                >
                    <Text style={styles.buttonText}>{t(failed ? "app.goals.retry" : "app.goals.open_calendar")}</Text>
                </Pressable>
            </View>
        );
    }

    return <Screen title={t("app.goals.title")}>{renderBody()}</Screen>;
}

const styles = StyleSheet.create({
    loader: { marginTop: 80 },

    event: { fontSize: 20, lineHeight: 26, fontWeight: "800", letterSpacing: -0.3, marginTop: 6 },
    caption: { fontSize: 14, lineHeight: 20, marginTop: 10 },

    route: { marginTop: 40 },
    stop: { flexDirection: "row", gap: 16 },
    rail: { width: 14, alignItems: "center" },
    node: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, marginTop: 5 },
    railLine: { flex: 1, width: 2, marginTop: 6 },
    stopBody: { flex: 1, paddingBottom: 44 },
    stopHeading: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: 12 },
    stopDate: { fontSize: 17, lineHeight: 24, fontWeight: "700" },
    stopDistance: { fontSize: 14, lineHeight: 20 },



    achievements: { borderTopWidth: 1, paddingTop: 24 },
    sectionTitle: { fontSize: 20, fontWeight: "800", marginBottom: 8 },
    achievement: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
    achievementTitle: { flex: 1, fontSize: 16 },

    empty: { alignItems: "flex-start", gap: 20 },
    message: { fontSize: 17, lineHeight: 25, marginTop: 24 },
    button: { minHeight: 48, justifyContent: "center", paddingHorizontal: 20, borderRadius: 12 },
    buttonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
});
