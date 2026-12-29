import { Ionicons } from "@expo/vector-icons";
import { addDays, differenceInCalendarDays, parseISO, startOfWeek, subWeeks } from "date-fns";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { useHardware } from "../../lib/hardware";
import { Text } from "../../components/text";
import { isDone, Ring, SessionMark, WeekPlan } from "../../components/glance";
import { GoalDetail, goalName } from "../../components/goal";
import { SessionPrescription, useSessionSummary } from "../../components/plan-parts";
import { RecoveryGauges, STATE_ICONS } from "../../components/recovery-parts";
import { Board, Button, Loading, Notice, Panel, Screen, Section, TextLink, type, useDateText } from "../../components/ui";
import { MiniBars, Tile, Tiles } from "../../components/year-graphs";
import { getLocalYYYYMMDD } from "../../lib/date-utils";
import { loadPlan, openSuggestions, type Plan } from "../../lib/plan";
import { groupGoalsByDate, loadPlanProgress, type PlanProgress } from "../../lib/plan-goals";
import { assessRecovery, isUpdateDue, loadHealth, updateFromGarmin, type HealthDay } from "../../lib/recovery";
import { currentUser, supabase } from "../../lib/supabase";
import { NUMBERS, useThemeColor } from "../../lib/theme";
import { loadTraining, type TrainingWorkout } from "../../lib/training";
import { addUpWorkouts, hoursText } from "../../lib/year-stats";

/** How many weeks the small bars show, this one included. */
const WEEKS = 8;
const mondayOf = (date: Date) => startOfWeek(date, { weekStartsOn: 1 });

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
    /** The last weeks, oldest first. */
    weeks: ReturnType<typeof addUpWorkouts>[];
    avatar: string | null;
}

function byWeek(workouts: TrainingWorkout[], first: Date) {
    const weeks: TrainingWorkout[][] = Array.from({ length: WEEKS }, () => []);
    // Counted in calendar days, so a change of clocks doesn't move a workout to another week.
    for (const workout of workouts) weeks[Math.floor(differenceInCalendarDays(new Date(workout.start_time), first) / 7)]?.push(workout);
    return weeks.map(addUpWorkouts);
}

async function loadToday(): Promise<TodayData | null> {
    const user = await currentUser();
    if (!user) return null;
    const first = subWeeks(mondayOf(new Date()), WEEKS - 1);
    const [plan, progress, recent, training, profile] = await Promise.all([
        loadPlan(),
        loadPlanProgress(),
        supabase.from("workouts").select("id, title, start_time, sets(count)").eq("user_id", user.id).order("start_time", { ascending: false }).limit(3),
        loadTraining(first),
        supabase.from("profiles").select("avatar_url").eq("id", user.id).maybeSingle(),
    ]);
    if (recent.error) throw recent.error;
    return { plan, progress, recent: recent.data as RecentWorkout[], weeks: byWeek(training, first), avatar: profile.data?.avatar_url ?? null };
}

export default function Today() {
    const router = useRouter();
    const { t, i18n } = useTranslation();
    const colors = useThemeColor();
    const hardware = useHardware();
    const dateText = useDateText();
    const summarize = useSessionSummary();
    const [data, setData] = useState<TodayData | null>(null);
    const [health, setHealth] = useState<HealthDay[] | null>(null);
    const [failed, setFailed] = useState(false);

    const load = useCallback(async () => {
        setFailed(false);
        try {
            setData(await loadToday());
        } catch (error) {
            console.error("Error loading today:", error);
            setFailed(true);
        }
        // Recovery is extra: the page works without it, and new Garmin data comes in while it is open.
        try {
            const days = await loadHealth();
            setHealth(days);
            if (await isUpdateDue(days) && (await updateFromGarmin(days))?.status === "updated") {
                setHealth(await loadHealth());
                setData(await loadToday());
            }
        } catch (error) {
            console.error("Error loading recovery:", error);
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
                {failed ? <Notice text={t("app.today.error")} action={t("app.plan.retry")} onAction={load} /> : <Loading />}
            </Screen>
        );
    }

    const { plan, progress, recent, weeks } = data;
    const today = getLocalYYYYMMDD();
    const challenge = groupGoalsByDate((progress?.targets ?? []).filter((goal) => goal.target_date >= today && goal.status !== "achieved"))[0];
    const until = challenge ? differenceInCalendarDays(parseISO(challenge.date), parseISO(today)) : 0;
    const whole = challenge && plan ? differenceInCalendarDays(parseISO(challenge.date), parseISO(plan.program.start_date)) : 0;
    const names = challenge?.goals.map(goalName).join(" + ");
    const suggestions = plan ? openSuggestions(plan) : [];
    const waitingIds = new Set(suggestions.map((change) => change.session_id));
    // The first workout with a suggestion. One about the whole plan is on the Plan page.
    const firstWaiting = plan?.sessions.find((session) => waitingIds.has(session.id));
    const openWorkout = (id: string) => open(`/app/session/${id}`);
    const waitingMark = <Text style={[type.small, styles.waitingMark, { color: colors.text, backgroundColor: colors.suggestion }]}>{t("app.plan.waiting")}</Text>;
    const todaySessions = plan?.sessions.filter((session) => session.date === today) ?? [];
    const recovery = assessRecovery(health ?? []);
    const next = plan?.sessions.filter((session) => session.date > today && session.status === "planned").slice(0, 3) ?? [];
    const monday = mondayOf(parseISO(today));
    const week = Array.from({ length: 7 }, (_, index) => {
        const day = getLocalYYYYMMDD(addDays(monday, index));
        return { day, items: plan?.sessions.filter((session) => session.date === day) ?? [] };
    });
    const planned = week.flatMap((item) => item.items);
    const thisWeek = weeks[weeks.length - 1];
    const number = (value: number) => value.toLocaleString(i18n.language, { maximumFractionDigits: 1 });
    const bars = (key: "workouts" | "km" | "tonnes", color: string) => <MiniBars latest parts={weeks.map((item) => [{ value: item[key], color }])} />;
    const date = dateText(today, "EEEE d MMMM");

    return (
        <Screen title={date.charAt(0).toUpperCase() + date.slice(1)} wide action={profile}>
            {plan ? null : <Notice text={t("app.today.no_plan")} action={t("app.today.import_plan")} onAction={() => open("/app/plan-file")} />}
            {suggestions.length ? (
                <Pressable accessibilityRole="button" onPress={() => firstWaiting ? openWorkout(firstWaiting.id) : open("/app/program-calendar")} style={({ pressed }) => [styles.waiting, { backgroundColor: colors.suggestion, opacity: pressed ? 0.7 : 1 }, hardware?.panel]}>
                    <Ionicons name="sparkles" size={20} color={colors.text} />
                    <Text style={[type.strong, { flex: 1, color: colors.text }]}>{t("app.today.waiting", { count: suggestions.length })}</Text>
                    <Text style={[type.strong, { color: colors.text, textDecorationLine: "underline" }]}>{t("app.today.review")}</Text>
                </Pressable>
            ) : null}

            <Board>
            {plan ? (
                <Section boxed title={t("app.today.session")} action={<TextLink label={t("app.today.open_plan")} onPress={() => open("/app/program-calendar")} />}>
                    {todaySessions.length ? todaySessions.map((session) => {
                        const done = isDone(session.status);
                        return (
                            <View key={session.id} style={{ marginTop: 6 }}>
                                <Pressable accessibilityRole="button" onPress={() => openWorkout(session.id)} style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
                                    <SessionMark mode={session.mode} done={done} />
                                    <View style={{ flex: 1 }}>
                                        <Text style={[type.heading, { color: colors.text }]}>{session.title}</Text>
                                        <Text style={[type.small, { color: colors.secondaryText }]}>{session.status === "planned" ? summarize(session, false) : t(`app.plan.status.${session.status}`)}</Text>
                                        {waitingIds.has(session.id) ? waitingMark : null}
                                    </View>
                                    <Ionicons name="chevron-forward" size={18} color={colors.secondaryText} />
                                </Pressable>
                                <SessionPrescription session={session} goals={progress?.targets} />
                            </View>
                        );
                    }) : (
                        <View style={styles.row}>
                            <Ionicons name="bed" size={26} color={colors.text} />
                            <Text style={[type.heading, { color: colors.text }]}>{t("app.today.rest")}</Text>
                        </View>
                    )}
                </Section>
            ) : null}

            {challenge ? (
                <Panel>
                    <View style={styles.challenge}>
                        <Ring part={whole > 0 ? 1 - until / whole : 1} size={124} color={colors.shape} summary={t("app.goals.countdown", { count: until, event: names })}>
                            <Text style={[styles.count, { color: colors.text }]}>{until}</Text>
                            <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.goals.days", { count: until })}</Text>
                        </Ring>
                        <View style={{ flex: 1 }}>
                            <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.today.next_test")}</Text>
                            <Text accessibilityRole="header" style={[type.display, { color: colors.text }]}>{names}</Text>
                            <Text style={[type.small, { color: colors.secondaryText }]}>{dateText(challenge.date, "EEEE d MMM")}</Text>
                        </View>
                    </View>
                    {challenge.goals.map((goal) => <GoalDetail key={goal.id} goal={goal} />)}
                </Panel>
            ) : plan ? <Panel><Text style={[type.strong, { color: colors.text }]}>{t("app.today.no_challenge")}</Text></Panel> : null}

            {planned.length ? (
                <Section column="right" title={t("app.today.week")} action={<Text style={[type.count, { color: colors.text }]}>{planned.filter((session) => isDone(session.status)).length} / {planned.length}</Text>}>
                    <WeekPlan days={week} today={today} onPick={openWorkout} describe={(day, items) => `${dateText(day, "EEEE")}: ${items.length ? items.map((item) => `${planned.find((session) => session.id === item.id)?.title}, ${t(`app.plan.status.${item.status}`)}`).join("; ") : t("app.today.rest")}`} />
                </Section>
            ) : null}

            {health ? (
                <Section column="right" title={t("app.recovery.title")} action={health.length ? <TextLink label={t("app.today.all")} onPress={() => open("/app/recovery")} /> : undefined}>
                    {health.length ? (
                        <>
                            <View style={styles.state}>
                                <Ionicons name={recovery ? STATE_ICONS[recovery.state] : "watch"} size={24} color={recovery?.state === "usual" ? colors.success : colors.text} />
                                <Text style={[type.strong, { flex: 1, color: colors.text }]}>{t(recovery ? `app.recovery.state.${recovery.state}` : "app.recovery.none_today")}</Text>
                            </View>
                            {recovery ? <RecoveryGauges days={health} recovery={recovery} /> : <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.recovery.sync_first")}</Text>}
                        </>
                    ) : (
                        <>
                            <Text style={[type.body, { color: colors.secondaryText }]}>{t("app.recovery.invite")}</Text>
                            <View style={{ alignSelf: "flex-start", marginTop: 14 }}><Button label={t("app.recovery.open")} kind="quiet" onPress={() => open("/app/recovery")} /></View>
                        </>
                    )}
                </Section>
            ) : null}

            {weeks.some((item) => item.workouts) ? (
                <Tiles column="right">
                    <Tile value={number(thisWeek.workouts)} label={t("app.today.week_workouts")}>{bars("workouts", colors.shape)}</Tile>
                    <Tile value={hoursText(thisWeek.run + thisWeek.other)} label={t("app.today.week_time")}>
                        <MiniBars latest parts={weeks.map((item) => [{ value: item.other, color: colors.tint }, { value: item.run, color: colors.run }])} />
                    </Tile>
                    <Tile value={`${number(thisWeek.tonnes)} t`} label={t("app.today.week_lifted")}>{bars("tonnes", colors.tint)}</Tile>
                    <Tile value={`${number(thisWeek.km)} km`} label={t("app.today.week_ran")}>{bars("km", colors.run)}</Tile>
                </Tiles>
            ) : null}

            {next.length ? (
                <Section title={t("app.today.next")}>
                    {next.map((session) => (
                        <Pressable key={session.id} accessibilityRole="button" onPress={() => openWorkout(session.id)} style={({ pressed }) => [styles.row, styles.ruled, { borderTopColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
                            <SessionMark mode={session.mode} />
                            <View style={{ flex: 1 }}>
                                <Text style={[type.strong, { color: colors.text }]}>{session.title}</Text>
                                <Text style={[type.small, { color: colors.secondaryText }]}>{summarize(session)}</Text>
                                {waitingIds.has(session.id) ? waitingMark : null}
                            </View>
                            <Text style={[type.small, { color: colors.secondaryText }]}>{dateText(session.date, "EEE d MMM")}</Text>
                        </Pressable>
                    ))}
                </Section>
            ) : null}

            <Section title={t("app.today.recent")} action={<TextLink label={t("app.today.all")} onPress={() => open("/app/history")} />}>
                {recent.map((workout) => (
                    <Pressable key={workout.id} accessibilityRole="button" onPress={() => open(`/app/workout/${workout.id}`)} style={({ pressed }) => [styles.row, styles.ruled, { borderTopColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
                        <View style={{ flex: 1 }}>
                            <Text style={[type.strong, { color: colors.text }]}>{workout.title || t("app.history.default_title")}</Text>
                            <Text style={[type.small, { color: colors.secondaryText }]}>{dateText(workout.start_time, "EEE d MMM")}</Text>
                        </View>
                        <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.today.sets", { count: workout.sets?.[0]?.count ?? 0 })}</Text>
                    </Pressable>
                ))}
                {recent.length ? null : <Text style={[type.body, { color: colors.secondaryText }]}>{t("app.today.no_workouts")}</Text>}
                <View style={{ alignSelf: "flex-start", marginTop: 14 }}><Button label={t("app.today.add")} kind="quiet" onPress={() => open("/app/import")} /></View>
            </Section>
            </Board>
        </Screen>
    );
}

const styles = StyleSheet.create({
    profile: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    avatar: { width: 38, height: 38, borderRadius: 19 },
    challenge: { flexDirection: "row", alignItems: "center", gap: 20 },
    count: { fontFamily: NUMBERS, fontSize: 54, lineHeight: 54 },
    state: { flexDirection: "row", alignItems: "center", gap: 10 },
    waiting: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 14, padding: 16, marginTop: 14 },
    waitingMark: { alignSelf: "flex-start", marginTop: 4, paddingHorizontal: 8, borderRadius: 4, overflow: "hidden" },
    row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
    ruled: { borderTopWidth: 1, paddingVertical: 12 },
});
