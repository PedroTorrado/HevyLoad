import { Ionicons } from "@expo/vector-icons";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { GoalDetail, goalName } from "../../components/goal";
import { SessionPrescription, useSessionSummary } from "../../components/plan-parts";
import { Button, Screen, Section, SessionGlyph, TextLink, type, useDateText } from "../../components/ui";
import { getLocalYYYYMMDD } from "../../lib/date-utils";
import { loadPlan, openSuggestions, type Plan } from "../../lib/plan";
import { groupGoalsByDate, loadPlanProgress, type PlanProgress } from "../../lib/plan-goals";
import { supabase } from "../../lib/supabase";
import { useThemeColor } from "../../lib/theme";

interface RecentWorkout {
    id: string;
    title: string | null;
    start_time: string;
    sets: { count: number }[];
}

interface TodayData {
    plan: Plan | null;
    progress: PlanProgress | null;
    recent: RecentWorkout[];
    avatar: string | null;
}

async function loadToday(): Promise<TodayData | null> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const [plan, progress, recent, profile] = await Promise.all([
        loadPlan(),
        loadPlanProgress(),
        supabase.from("workouts").select("id, title, start_time, sets(count)").eq("user_id", user.id).order("start_time", { ascending: false }).limit(3),
        supabase.from("profiles").select("avatar_url").eq("id", user.id).maybeSingle(),
    ]);
    if (recent.error) throw recent.error;
    return { plan, progress, recent: recent.data as RecentWorkout[], avatar: profile.data?.avatar_url ?? null };
}

export default function Today() {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const summarize = useSessionSummary();
    const [data, setData] = useState<TodayData | null>(null);
    const [failed, setFailed] = useState(false);

    const load = useCallback(async () => {
        setFailed(false);
        try {
            setData(await loadToday());
        } catch (error) {
            console.error("Error loading today:", error);
            setFailed(true);
        }
    }, []);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    const open = (route: string) => router.push(route as any);
    const profile = (
        <Pressable accessibilityRole="button" accessibilityLabel={t("app.today.profile")} onPress={() => open("/app/profile")} style={styles.profile}>
            {data?.avatar ? <Image source={{ uri: data.avatar }} style={styles.avatar} /> : <Ionicons name="person-circle-outline" size={34} color={colors.text} />}
        </Pressable>
    );

    if (!data) {
        return (
            <Screen title={t("app.nav.today")} action={profile}>
                {failed ? (
                    <>
                        <Text style={[type.body, { color: colors.text, marginTop: 16, marginBottom: 18 }]}>{t("app.today.error")}</Text>
                        <View style={{ alignSelf: "flex-start" }}><Button label={t("app.plan.retry")} onPress={load} /></View>
                    </>
                ) : <ActivityIndicator size="large" color={colors.tint} style={{ marginTop: 80 }} />}
            </Screen>
        );
    }

    const { plan, progress, recent } = data;
    const today = getLocalYYYYMMDD();
    const challenge = groupGoalsByDate((progress?.targets ?? []).filter((goal) => goal.target_date >= today && goal.status !== "achieved"))[0];
    const days = challenge ? differenceInCalendarDays(parseISO(challenge.date), parseISO(today)) : 0;
    const names = challenge?.goals.map(goalName).join(" + ");
    const title = !plan ? t("app.nav.today")
        : !challenge ? t("app.today.no_challenge")
            : days === 0 ? t("app.today.challenge_today", { goal: names })
                : t("app.today.challenge", { goal: names, count: days });
    const suggestions = plan ? openSuggestions(plan).length : 0;
    const todaySessions = plan?.sessions.filter((session) => session.date === today) ?? [];
    const next = plan?.sessions.filter((session) => session.date > today && session.status === "planned").slice(0, 3) ?? [];

    return (
        <Screen title={title} action={profile}>
            {plan ? null : (
                <>
                    <Text style={[type.body, { color: colors.text, marginTop: 12, marginBottom: 18 }]}>{t("app.today.no_plan")}</Text>
                    <View style={{ alignSelf: "flex-start" }}><Button label={t("app.today.import_plan")} onPress={() => open("/app/plan-file")} /></View>
                </>
            )}
            {challenge?.goals.map((goal) => <GoalDetail key={goal.id} goal={goal} />)}

            {suggestions ? (
                <Pressable accessibilityRole="button" onPress={() => open("/app/program-calendar")} style={({ pressed }) => [styles.waiting, { backgroundColor: colors.suggestion, opacity: pressed ? 0.7 : 1 }]}>
                    <Text style={[type.strong, { flex: 1, color: colors.text }]}>{t("app.today.waiting", { count: suggestions })}</Text>
                    <Text style={[type.strong, { color: colors.text, textDecorationLine: "underline" }]}>{t("app.today.review")}</Text>
                </Pressable>
            ) : null}

            {plan ? (
                <Section title={t("app.today.session")} action={<TextLink label={t("app.today.open_plan")} onPress={() => open("/app/program-calendar")} />}>
                    {todaySessions.length ? todaySessions.map((session) => (
                        <View key={session.id} style={{ marginTop: 6 }}>
                            <View style={styles.row}>
                                <SessionGlyph mode={session.mode} color={colors.text} />
                                <View style={{ flex: 1 }}>
                                    <Text style={[type.strong, { color: colors.text }]}>{session.title}</Text>
                                    <Text style={[type.small, { color: colors.secondaryText }]}>{session.status === "planned" ? summarize(session) : t(`app.plan.status.${session.status}`)}</Text>
                                </View>
                            </View>
                            <SessionPrescription session={session} />
                        </View>
                    )) : <Text style={[type.body, { color: colors.secondaryText }]}>{t("app.today.rest")}</Text>}
                </Section>
            ) : null}

            {next.length ? (
                <Section title={t("app.today.next")}>
                    {next.map((session) => (
                        <View key={session.id} style={[styles.row, styles.ruled, { borderTopColor: colors.border }]}>
                            <SessionGlyph mode={session.mode} color={colors.text} />
                            <View style={{ flex: 1 }}>
                                <Text style={[type.strong, { color: colors.text }]}>{session.title}</Text>
                                <Text style={[type.small, { color: colors.secondaryText }]}>{summarize(session)}</Text>
                            </View>
                            <Text style={[type.small, { color: colors.secondaryText }]}>{dateText(session.date, "EEE d MMM")}</Text>
                        </View>
                    ))}
                </Section>
            ) : null}

            <Section title={t("app.today.recent")} action={<TextLink label={t("app.today.all")} onPress={() => open("/app/history")} />}>
                {recent.map((workout) => (
                    <Pressable key={workout.id} accessibilityRole="button" onPress={() => open(`/app/workout/${workout.id}`)} style={({ pressed }) => [styles.row, styles.ruled, { borderTopColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
                        <View style={{ flex: 1 }}>
                            <Text style={[type.strong, { color: colors.text }]}>{workout.title || t("app.history.default_title")}</Text>
                            <Text style={[type.small, { color: colors.secondaryText }]}>{dateText(workout.start_time, "EEEE d MMMM")}</Text>
                        </View>
                        <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.today.sets", { count: workout.sets?.[0]?.count ?? 0 })}</Text>
                    </Pressable>
                ))}
                {recent.length ? null : <Text style={[type.body, { color: colors.secondaryText }]}>{t("app.today.no_workouts")}</Text>}
                <View style={{ alignSelf: "flex-start", marginTop: 14 }}><Button label={t("app.today.add")} kind="quiet" onPress={() => open("/app/import")} /></View>
            </Section>
        </Screen>
    );
}

const styles = StyleSheet.create({
    profile: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    avatar: { width: 38, height: 38, borderRadius: 19 },
    waiting: { flexDirection: "row", alignItems: "center", gap: 16, borderRadius: 10, padding: 18, marginTop: 28 },
    row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
    ruled: { borderTopWidth: 1, paddingVertical: 12 },
});
