import { addMonths, format, startOfMonth, subMonths } from "date-fns";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, Text, View } from "react-native";
import { Button, IconButton, Loading, Notice, Row, Screen, Section, SessionGlyph, ShareBars, type, useDateText } from "../../components/ui";
import { formatSeconds } from "../../lib/plan-goals";
import { supabase } from "../../lib/supabase";
import { useThemeColor } from "../../lib/theme";
import { isRunName, withoutRepeatedRuns } from "../../lib/training";

interface HistoryWorkout {
    id: string;
    title: string | null;
    start_time: string;
    sets: { distance_km: number | null; duration_s: number | null; exercises: { name: string; muscle_group: string | null } | null }[];
}

interface HistoryMonth {
    workouts: HistoryWorkout[];
    previous: number;
}

async function loadMonth(month: Date): Promise<HistoryMonth> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { workouts: [], previous: 0 };
    const [current, previous] = await Promise.all([
        supabase.from("workouts")
            .select("id, title, start_time, sets(distance_km, duration_s, exercises(name, muscle_group))")
            .eq("user_id", user.id).gte("start_time", month.toISOString()).lt("start_time", addMonths(month, 1).toISOString())
            .order("start_time", { ascending: false }),
        supabase.from("workouts").select("start_time, sets(exercises(name))")
            .eq("user_id", user.id).gte("start_time", subMonths(month, 1).toISOString()).lt("start_time", month.toISOString()),
    ]);
    if (current.error) throw current.error;
    if (previous.error) throw previous.error;
    return {
        workouts: withoutRepeatedRuns(current.data as unknown as HistoryWorkout[]),
        previous: withoutRepeatedRuns(previous.data as unknown as HistoryWorkout[]).length,
    };
}

export default function History() {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const thisMonth = startOfMonth(new Date());
    const [monthKey, setMonthKey] = useState(() => format(thisMonth, "yyyy-MM-dd"));
    const [loaded, setLoaded] = useState<{ key: string; data: HistoryMonth } | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useFocusEffect(useCallback(() => {
        let active = true;
        setFailed(false);
        loadMonth(new Date(`${monthKey}T00:00:00`))
            .then((data) => { if (active) setLoaded({ key: monthKey, data }); })
            .catch((error) => {
                console.error("Error loading history:", error);
                if (active) setFailed(true);
            });
        return () => { active = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- attempt reruns the load after a failure
    }, [monthKey, attempt]));

    const month = new Date(`${monthKey}T00:00:00`);
    const move = (by: number) => setMonthKey(format(addMonths(month, by), "yyyy-MM-dd"));
    const data = loaded?.key === monthKey ? loaded.data : null;
    const sets = data?.workouts.flatMap((workout) => workout.sets) ?? [];
    const muscles = new Map<string, number>();
    for (const set of sets) {
        const name = set.exercises?.muscle_group ?? "Other";
        muscles.set(name, (muscles.get(name) ?? 0) + 1);
    }

    function describe(workout: HistoryWorkout) {
        const time = dateText(workout.start_time, "HH:mm");
        const runs = workout.sets.filter((set) => isRunName(set.exercises?.name));
        const run = workout.sets.length > 0 && runs.length === workout.sets.length;
        const km = runs.reduce((sum, set) => sum + (set.distance_km ?? 0), 0);
        const seconds = runs.reduce((sum, set) => sum + (set.duration_s ?? 0), 0);
        if (run && km > 0) return { mode: "running", detail: time, value: `${km.toFixed(1)} km`, valueDetail: seconds ? `${formatSeconds(seconds / km)}/km` : undefined };
        return { mode: run ? "running" : "weight_training", detail: time, value: t("app.today.sets", { count: workout.sets.length }) };
    }

    return (
        <Screen title={t("app.nav.history")} action={<Button label={t("app.today.add")} kind="quiet" onPress={() => router.push("/app/import" as any)} />}>
            <Section
                title={dateText(month, "MMMM yyyy")}
                action={(
                    <View style={styles.nav}>
                        <IconButton icon="chevron-back" label={t("app.history.previous")} onPress={() => move(-1)} />
                        <IconButton icon="chevron-forward" label={t("app.history.next")} disabled={month >= thisMonth} onPress={() => move(1)} />
                    </View>
                )}
            >
                {!data ? (failed ? <Notice text={t("app.history.error")} action={t("app.plan.retry")} onAction={() => setAttempt(attempt + 1)} /> : <Loading />) : (
                    <>
                        <Text style={[type.body, { color: colors.secondaryText, marginBottom: 14 }]}>
                            {data.workouts.length ? t("app.history.summary", { count: data.workouts.length, sets: t("app.today.sets", { count: sets.length }) }) : t("app.history.no_workouts")}
                            {" "}{t("app.history.before", { count: data.previous })}
                        </Text>
                        {data.workouts.map((workout) => {
                            const { mode, ...rest } = describe(workout);
                            return (
                                <Row
                                    key={workout.id}
                                    leading={(
                                        <>
                                            <Text numberOfLines={1} style={[type.small, styles.day, { color: colors.text }]}>{dateText(workout.start_time, "EEE d")}</Text>
                                            <SessionGlyph mode={mode} color={colors.text} />
                                        </>
                                    )}
                                    title={workout.title || t("app.history.default_title")}
                                    onPress={() => router.push(`/app/workout/${workout.id}` as any)}
                                    {...rest}
                                />
                            );
                        })}
                    </>
                )}
            </Section>
            {sets.length ? (
                <Section title={t("app.progress.muscles")}>
                    <ShareBars items={[...muscles].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count, label: t("app.history.share", { count, percent: Math.round((count / sets.length) * 100) }) }))} />
                </Section>
            ) : null}
        </Screen>
    );
}

const styles = StyleSheet.create({
    nav: { flexDirection: "row", marginRight: -10 },
    day: { width: 56, fontWeight: "700" },
});
