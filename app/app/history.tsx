import { addMonths, format, getDate, startOfMonth, subMonths } from "date-fns";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { Change, MonthGrid, Radar, SessionMark, type GridDay } from "../../components/glance";
import { Board, Button, IconButton, Loading, Notice, Row, Screen, Section, ShareBars, type, useDateText } from "../../components/ui";
import { Tile, Tiles } from "../../components/year-graphs";
import { getLocalYYYYMMDD } from "../../lib/date-utils";
import { formatSeconds } from "../../lib/plan-goals";
import { useThemeColor } from "../../lib/theme";
import { isRunName, loadTraining, type TrainingWorkout } from "../../lib/training";
import { addUpWorkouts, hoursText, workoutMinutes } from "../../lib/year-stats";

const dayOf = (workout: TrainingWorkout) => getLocalYYYYMMDD(new Date(workout.start_time));

/** A small line between panels. `column` is for the Board. */
function Caption({ text }: { text: string; column?: "left" | "right" }) {
    const colors = useThemeColor();
    return <Text style={[type.small, styles.compared, { color: colors.secondaryText }]}>{text}</Text>;
}

export default function History() {
    const router = useRouter();
    const { t, i18n } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const thisMonth = startOfMonth(new Date());
    const [monthKey, setMonthKey] = useState(() => format(thisMonth, "yyyy-MM-dd"));
    /** The shown month and the one before it, oldest first. */
    const [loaded, setLoaded] = useState<{ key: string; workouts: TrainingWorkout[] } | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [picked, setPicked] = useState("");

    useFocusEffect(useCallback(() => {
        let active = true;
        setFailed(false);
        const first = new Date(`${monthKey}T00:00:00`);
        loadTraining(subMonths(first, 1), addMonths(first, 1))
            .then((workouts) => { if (active) setLoaded({ key: monthKey, workouts }); })
            .catch((error) => {
                console.error("Error loading history:", error);
                if (active) setFailed(true);
            });
        return () => { active = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- attempt reruns the load after a failure
    }, [monthKey, attempt]));

    const month = new Date(`${monthKey}T00:00:00`);
    const today = getLocalYYYYMMDD();
    const move = (by: number) => { setPicked(""); setMonthKey(format(addMonths(month, by), "yyyy-MM-dd")); };
    const data = loaded?.key === monthKey ? loaded.workouts : null;
    const workouts = data?.filter((workout) => dayOf(workout) >= monthKey).reverse() ?? [];
    // A month that isn't over is only compared with the same days of the month before.
    const running = month >= thisMonth;
    const earlier = data?.filter((workout) => dayOf(workout) < monthKey && (!running || getDate(new Date(workout.start_time)) <= getDate(new Date()))) ?? [];
    const now = addUpWorkouts(workouts), then = addUpWorkouts(earlier);

    const days = new Map<string, GridDay>();
    const muscles = new Map<string, number>();
    for (const workout of workouts) {
        const { run, other } = workoutMinutes(workout);
        const day = days.get(dayOf(workout)) ?? { run: 0, other: 0, count: 0 };
        days.set(dayOf(workout), { run: day.run + run, other: day.other + other, count: day.count + 1 });
        for (const set of workout.sets) {
            const name = set.exercises?.muscle_group ?? "Other";
            muscles.set(name, (muscles.get(name) ?? 0) + 1);
        }
    }
    const sets = workouts.reduce((sum, workout) => sum + workout.sets.length, 0);
    const shares = [...muscles].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, count]) => ({ name, count, percent: Math.round((count / sets) * 100) }));

    const number = (value: number) => value.toLocaleString(i18n.language, { maximumFractionDigits: 1 });
    const totals = [
        { key: "workouts", size: (item: typeof now) => item.workouts, show: number, label: t("app.year.workouts", { count: now.workouts }) },
        { key: "time", size: (item: typeof now) => item.run + item.other, show: hoursText, label: t("app.year.training") },
        { key: "lifted", size: (item: typeof now) => item.tonnes, show: (value: number) => `${number(value)} t`, label: t("app.year.lifted") },
        { key: "ran", size: (item: typeof now) => item.km, show: (value: number) => `${number(value)} km`, label: t("app.year.ran") },
    ] as const;

    function renderRow(workout: TrainingWorkout) {
        const runs = workout.sets.filter((set) => isRunName(set.exercises?.name));
        const run = workout.sets.length > 0 && runs.length === workout.sets.length;
        const km = runs.reduce((sum, set) => sum + (set.distance_km ?? 0), 0);
        const seconds = runs.reduce((sum, set) => sum + (set.duration_s ?? 0), 0);
        const { run: ran, other } = workoutMinutes(workout);
        return (
            <Row
                key={workout.id}
                leading={<SessionMark mode={run ? "running" : "weight_training"} />}
                title={workout.title || t("app.history.default_title")}
                detail={dateText(workout.start_time, "EEE d, HH:mm")}
                value={run && km > 0 ? `${number(km)} km` : ran + other >= 1 ? hoursText(ran + other) : t("app.today.sets", { count: workout.sets.length })}
                valueDetail={run && km > 0 ? seconds ? `${formatSeconds(seconds / km)}/km` : undefined : ran + other >= 1 ? t("app.today.sets", { count: workout.sets.length }) : undefined}
                onPress={() => router.push(`/app/workout/${workout.id}` as any)}
            />
        );
    }

    return (
        <Screen title={t("app.nav.history")} wide action={<Button label={t("app.today.add")} kind="quiet" onPress={() => router.push("/app/import" as any)} />}>
            <Board>
            <Section
                title={dateText(month, "MMMM yyyy")}
                action={(
                    <View style={styles.nav}>
                        <IconButton icon="chevron-back" label={t("app.history.previous")} onPress={() => move(-1)} />
                        <IconButton icon="chevron-forward" label={t("app.history.next")} disabled={running} onPress={() => move(1)} />
                    </View>
                )}
            >
                {!data ? (failed ? <Notice text={t("app.history.error")} action={t("app.plan.retry")} onAction={() => setAttempt(attempt + 1)} /> : <Loading />) : (
                    <>
                        <MonthGrid month={monthKey} days={days} today={today} selected={picked} onSelect={(day) => setPicked(day === picked ? "" : day)} describe={(day, item) => `${dateText(day, "EEEE d MMMM")}: ${item.count} ${t("app.year.workouts", { count: item.count })}, ${hoursText(item.run + item.other)}`} />
                        {workouts.length ? (
                            <View style={styles.legend}>
                                {[{ name: t("app.year.other"), color: colors.tint }, { name: t("app.year.run"), color: colors.run }].map((item) => (
                                    <View key={item.name} style={styles.legendItem}>
                                        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: item.color }} />
                                        <Text style={[type.small, { color: colors.text }]}>{item.name}</Text>
                                    </View>
                                ))}
                            </View>
                        ) : <Text style={[type.body, { color: colors.secondaryText, marginTop: 12 }]}>{t("app.history.no_workouts")}</Text>}
                        {picked ? <View style={{ marginTop: 14 }}>{workouts.filter((workout) => dayOf(workout) === picked).map(renderRow)}</View> : null}
                    </>
                )}
            </Section>
            {workouts.length ? (
                <Tiles column="right">
                    {totals.map((item) => {
                        const difference = item.size(now) - item.size(then);
                        const text = item.show(Math.abs(difference));
                        return (
                            <Tile
                                key={item.key}
                                value={item.show(item.size(now))}
                                label={item.label}
                                corner={earlier.length && text !== item.show(0) ? <Change up={difference > 0} good={difference > 0} text={text} /> : undefined}
                            />
                        );
                    })}
                </Tiles>
            ) : null}
            {workouts.length && earlier.length ? (
                <Caption column="right" text={t(running ? "app.history.compared_part" : "app.history.compared", { month: dateText(subMonths(month, 1), "MMMM"), day: getDate(new Date()) })} />
            ) : null}
            {shares.length ? (
                <Section title={t("app.progress.muscles")}>
                    {shares.length > 2 ? <Radar items={shares} /> : <ShareBars items={shares.map((item) => ({ ...item, label: `${item.percent}%` }))} />}
                </Section>
            ) : null}
            {workouts.length ? <Section column="right" title={t("app.history.list")}>{workouts.map(renderRow)}</Section> : null}
            </Board>
        </Screen>
    );
}

const styles = StyleSheet.create({
    nav: { flexDirection: "row", marginRight: -10 },
    legend: { flexDirection: "row", justifyContent: "center", gap: 18, marginTop: 14 },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 7 },
    compared: { marginTop: 8 },
});
