import { Ionicons } from "@expo/vector-icons";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Text } from "../../components/text";
import { Ring, SessionMark } from "../../components/glance";
import { GoalDetail, goalMode, goalName, GoalPicture, GoalState, GoalTrack } from "../../components/goal";
import { Board, Figures, Loading, Notice, Screen, Section, type, useDateText, useIsPhone, WeekStrip } from "../../components/ui";
import { groupGoalsByDate, loadPlanProgress, type PlanProgress } from "../../lib/plan-goals";
import { NUMBERS, useThemeColor } from "../../lib/theme";

export default function Goals() {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const phone = useIsPhone();
    const { width } = useWindowDimensions();
    const [opened, setOpened] = useState("");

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
        const next = groups.find((group) => differenceInCalendarDays(parseISO(group.date), today) >= 0 && group.goals.some((goal) => goal.status !== "achieved"));
        const testWeeks = new Set(groups.map((group) => Math.floor(differenceInCalendarDays(parseISO(group.date), parseISO(progress.start_date)) / 7) + 1));
        const coming = progress.events.filter((event) => event.days_to_event >= 0);
        const several = coming.length > 1;
        // Two rings side by side on a phone, with the page edges and the gap taken off.
        const size = several ? (phone ? Math.min(168, (width - 36 - 16) / 2) : 180) : phone ? 176 : 210;
        const countdown = (name: string, date: string, days: number) => {
            const left = Math.max(0, days);
            const length = differenceInCalendarDays(parseISO(date), parseISO(progress.start_date));
            return (
                <Ring part={length > 0 ? 1 - left / length : 1} size={size} color={colors.shape} summary={t("app.goals.countdown", { count: left, event: name })}>
                    <Text style={[styles.count, several && styles.countSmall, { color: colors.text }]}>{left}</Text>
                    <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.goals.days", { count: left })}</Text>
                </Ring>
            );
        };
        const reached = progress.targets.filter((goal) => goal.status === "achieved").length;

        const dayDistance = (date: string) => {
            const days = differenceInCalendarDays(parseISO(date), today);
            if (days === 0) return t("app.goals.today");
            return days > 0 ? t("app.goals.in_days", { count: days }) : t("app.goals.done_on");
        };

        return (
            <Board>
                <Section title={several ? t("app.plan.events") : progress.event_name} hint={t("app.goals.weeks_hint")} action={several ? undefined : <Text style={[type.small, { marginLeft: "auto", color: colors.secondaryText }]}>{formatDate(progress.event_date, "d MMM yyyy")}</Text>}>
                    {several ? (
                        <View style={styles.events}>
                            {coming.map((event) => (
                                <View key={event.id} style={{ width: size, alignItems: "center" }}>
                                    {countdown(event.name, event.date, event.days_to_event)}
                                    <Text style={[type.strong, { marginTop: 10, textAlign: "center", color: colors.text }]}>{event.name}</Text>
                                    <Text style={[type.small, { textAlign: "center", color: colors.secondaryText }]}>{formatDate(event.date, "d MMM yyyy")}</Text>
                                </View>
                            ))}
                        </View>
                    ) : <View style={{ alignItems: "center", marginVertical: 10 }}>{countdown(progress.event_name, progress.event_date, progress.days_to_event)}</View>}
                    <WeekStrip weeks={stats.weeks} current={stats.week} tall={testWeeks} />
                    <View style={{ marginTop: 18 }}>
                        <Figures small items={[
                            { label: t("app.goals.week"), value: `${stats.week} / ${stats.weeks}` },
                            { label: t("app.goals.sessions"), value: `${stats.sessions_done} / ${stats.sessions_due}` },
                            { label: t("app.goals.targets"), value: `${reached} / ${progress.targets.length}` },
                        ]} />
                    </View>
                </Section>

                {next ? (
                    <Section column="right" title={formatDate(next.date, "EEEE d MMMM")} action={<Text style={[type.strong, { color: colors.text }]}>{dayDistance(next.date)}</Text>}>
                        <View style={{ marginTop: -10 }}>{next.goals.map((goal) => <GoalDetail key={goal.id} goal={goal} />)}</View>
                    </Section>
                ) : null}

                <Section column="right" title={t("app.goals.all")}>
                    {groups.length === 0 ? <Text style={[type.body, { color: colors.secondaryText }]}>{t("app.goals.no_targets")}</Text> : null}
                    {groups.flatMap((group) => group.goals).map((goal) => (
                        <Pressable key={goal.id} accessibilityRole="button" accessibilityState={{ expanded: opened === goal.id }} onPress={() => setOpened(opened === goal.id ? "" : goal.id)} style={({ pressed }) => [styles.target, { borderTopColor: colors.border, opacity: pressed ? 0.7 : 1 }]}>
                            <View style={styles.targetHead}>
                                <SessionMark mode={goalMode(goal)} done={goal.status === "achieved"} />
                                <View style={{ flex: 1 }}>
                                    <Text style={[type.strong, { color: colors.text }]}>{goalName(goal)}</Text>
                                    <Text style={[type.small, { color: colors.secondaryText }]}>{[formatDate(goal.target_date, "d MMM"), goal.status === "no_data" ? "" : t(`app.goals.short.${goal.kind === "race_time" && goal.status !== "achieved" ? "result" : goal.status}`).toLowerCase()].filter(Boolean).join(", ")}</Text>
                                </View>
                                <Text style={[type.count, { color: colors.text }]}>{goal.target_text}</Text>
                                <Ionicons name={opened === goal.id ? "chevron-up" : "chevron-down"} size={16} color={colors.secondaryText} />
                            </View>
                            <GoalTrack goal={goal} />
                            {opened === goal.id ? <View><GoalState goal={goal} /><GoalPicture goal={goal} /></View> : null}
                        </Pressable>
                    ))}
                </Section>

                {progress.achievements.length ? (
                    <Section title={t("app.goals.achievements")}>
                        {progress.achievements.map((item) => (
                            <View key={`${item.kind}-${item.title}-${item.date}`} style={styles.achievement}>
                                <Ionicons name={item.icon in Ionicons.glyphMap ? item.icon as keyof typeof Ionicons.glyphMap : "trophy"} size={24} color={colors.success} />
                                <Text style={[type.strong, { flex: 1, color: colors.text }]}>{item.title}</Text>
                                {item.date ? <Text style={[type.small, { color: colors.secondaryText }]}>{formatDate(item.date, "d MMM")}</Text> : null}
                            </View>
                        ))}
                    </Section>
                ) : null}
            </Board>
        );
    }

    function renderBody() {
        if (loading && !plan) return <Loading />;
        if (!failed && plan) return renderPlan(plan);
        return <Notice text={t(failed ? "app.goals.error" : "app.goals.no_plan")} action={t(failed ? "app.goals.retry" : "app.goals.open_calendar")} onAction={failed ? load : () => router.push("/app/program-calendar" as any)} />;
    }

    return <Screen title={t("app.goals.title")} wide>{renderBody()}</Screen>;
}

const styles = StyleSheet.create({
    count: { fontFamily: NUMBERS, fontSize: 84, lineHeight: 82 },
    countSmall: { fontSize: 66, lineHeight: 66 },
    events: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: 16, rowGap: 22, marginTop: 10, marginBottom: 26 },
    target: { gap: 10, borderTopWidth: 1, paddingVertical: 14 },
    targetHead: { flexDirection: "row", alignItems: "center", gap: 12 },
    achievement: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54 },
});
