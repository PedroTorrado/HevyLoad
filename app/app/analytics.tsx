import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, Text, View } from "react-native";
import { ActivityCalendar } from "../../components/activity-calendar";
import { goalName } from "../../components/goal";
import { LineChart } from "../../components/line-chart";
import { Choices, Loading, MonthBars, Notice, Row, Screen, Section, ShareBars, TextLink, type, useDateText } from "../../components/ui";
import { getLocalYYYYMMDD } from "../../lib/date-utils";
import { loadWeighIns, type WeighIn } from "../../lib/measurements";
import { loadPlanProgress, type PlanGoal } from "../../lib/plan-goals";
import { dotsPoints, estimateOneRepMax, getSbdLift, type SbdLift } from "../../lib/strength";
import { supabase } from "../../lib/supabase";
import { useThemeColor } from "../../lib/theme";
import { dotsHistory, findRecords, loadTraining, summarizeMonths, type TrainingWorkout } from "../../lib/training";

const LIFTS: SbdLift[] = ["squat", "bench", "deadlift"];
const MEASURES = ["workouts", "tonnes", "runKm", "records"] as const;

interface ProgressData {
    workouts: TrainingWorkout[];
    goals: PlanGoal[];
    bodyweight: number | null;
    weighIns: WeighIn[];
    female: boolean;
}

async function loadProgressPage(): Promise<ProgressData> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { workouts: [], goals: [], bodyweight: null, weighIns: [], female: false };
    const [workouts, plan, profile, weighIns] = await Promise.all([
        loadTraining(),
        loadPlanProgress(),
        supabase.from("profiles").select("bodyweight, gender").eq("id", user.id).maybeSingle(),
        loadWeighIns(user.id),
    ]);
    return { workouts, goals: plan?.targets ?? [], bodyweight: profile.data?.bodyweight ?? null, weighIns, female: profile.data?.gender === "female" };
}

function wilks(total: number, bodyweight: number, male: boolean) {
    const [a, b, c, d, e, f] = male
        ? [-216.0475144, 16.2606339, -0.002388645, -0.00113732, 7.01863e-6, -1.291e-8]
        : [594.31747775582, -27.23842536447, 0.82112226871, -0.00930733913, 4.731582e-5, -9.054e-8];
    const divisor = a + b * bodyweight + c * bodyweight ** 2 + d * bodyweight ** 3 + e * bodyweight ** 4 + f * bodyweight ** 5;
    return divisor > 0 ? total * (500 / divisor) : 0;
}

export default function Progress() {
    const router = useRouter();
    const { t, i18n } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const [data, setData] = useState<ProgressData | null>(null);
    const [failed, setFailed] = useState(false);
    const [lift, setLift] = useState<SbdLift>("bench");
    const [measure, setMeasure] = useState<(typeof MEASURES)[number]>("workouts");
    /** 0 is the last twelve months. */
    const [year, setYear] = useState(0);
    const [month, setMonth] = useState("");
    const [weighDay, setWeighDay] = useState("");
    const [dotsMonth, setDotsMonth] = useState("");

    const load = useCallback(async () => {
        setFailed(false);
        try {
            setData(await loadProgressPage());
        } catch (error) {
            console.error("Error loading progress:", error);
            setFailed(true);
        }
    }, []);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    const view = useMemo(() => {
        if (!data) return null;
        const now = new Date();
        const first = year ? new Date(year, 0, 1) : new Date(now.getFullYear(), now.getMonth() - 11, 1);
        const last = year ? new Date(year, 11, 1) : new Date(now.getFullYear(), now.getMonth(), 1);
        const end = new Date(last.getFullYear(), last.getMonth() + 1, 1);
        const months = summarizeMonths(data.workouts, findRecords(data.workouts), first, last);
        const muscles = new Map<string, number>();
        const exercises = new Map<string, { id: string; name: string; count: number }>();
        const best = { squat: 0, bench: 0, deadlift: 0 };
        for (const workout of data.workouts) {
            const start = new Date(workout.start_time);
            for (const set of workout.sets) {
                const key = getSbdLift(set.exercises?.name);
                if (key) best[key] = Math.max(best[key], estimateOneRepMax(set.weight_kg, set.reps) ?? 0);
                if (start < first || start >= end) continue;
                const muscle = set.exercises?.muscle_group ?? "Other";
                muscles.set(muscle, (muscles.get(muscle) ?? 0) + 1);
                const exercise = exercises.get(set.exercise_id) ?? { id: set.exercise_id, name: set.exercises?.name ?? "", count: 0 };
                exercise.count += 1;
                exercises.set(set.exercise_id, exercise);
            }
        }
        return {
            months,
            best,
            weights: data.weighIns
                .filter((item) => item.measured_on >= getLocalYYYYMMDD(first) && item.measured_on < getLocalYYYYMMDD(end))
                .map((item) => ({ id: item.measured_on, date: item.measured_on, value: item.weight_kg, record: false })),
            muscles: [...muscles].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 6),
            exercises: [...exercises.values()].sort((a, b) => b.count - a.count).slice(0, 5),
            years: [...new Set(data.workouts.map((workout) => new Date(workout.start_time).getFullYear()))].sort((a, b) => b - a).slice(0, 5),
        };
    }, [data, year]);

    const dots = useMemo(() => data ? dotsHistory(data.workouts, data.weighIns, data.female) : [], [data]);

    if (!data || !view) {
        return (
            <Screen title={t("app.nav.progress")}>
                {failed ? <Notice text={t("app.progress.error")} action={t("app.plan.retry")} onAction={load} /> : <Loading />}
            </Screen>
        );
    }
    if (!data.workouts.length) {
        return <Screen title={t("app.nav.progress")}><Notice text={t("app.progress.empty")} action={t("app.today.add")} onAction={() => router.push("/app/import" as any)} /></Screen>;
    }

    const number = (value: number, digits = 0) => value.toLocaleString(i18n.language, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    const showMeasure = {
        workouts: (value: number) => t("app.progress.count_workouts", { count: value }),
        tonnes: (value: number) => `${number(value, 1)} t`,
        runKm: (value: number) => `${number(value, 1)} km`,
        records: (value: number) => t("app.progress.count_records", { count: value }),
    }[measure];
    const today = getLocalYYYYMMDD();
    const target = data.goals.find((goal) => goal.kind === "lift_rm" && goal.target_date >= today && goal.status !== "achieved" && getSbdLift(goal.label) === lift);
    const total = view.best.squat + view.best.bench + view.best.deadlift;
    const weighIn = view.weights.find((item) => item.id === weighDay) ?? view.weights[view.weights.length - 1];
    const now = dots[dots.length - 1];
    const then = dots.slice(0, -1).find((item) => item.date === dotsMonth) ?? dots[0];
    const amount = (value: number) => value.toLocaleString(i18n.language, { maximumFractionDigits: 1 });
    const change = (value: number) => Math.abs(value) < 0.05 ? "0" : `${value > 0 ? "+" : "−"}${amount(Math.abs(value))}`;
    const comparison = dots.length > 1 ? [
        ...LIFTS.map((value) => ({ label: t(`app.progress.${value}`), from: then.lifts[value], to: now.lifts[value] })),
        { label: t("app.progress.sum"), from: then.total, to: now.total },
        { label: t("app.progress.weight"), from: then.bodyweight, to: now.bodyweight },
        { label: "DOTS", from: then.points, to: now.points },
    ] : [];
    const countSets = (items: { name: string; count: number }[]) => items.map((item) => ({ ...item, label: t("app.today.sets", { count: item.count }) }));

    return (
        <Screen title={t("app.nav.progress")}>
            <Choices
                value={year}
                onChange={(value) => { setYear(value); setMonth(""); }}
                options={[{ value: 0, label: t("app.progress.last_year") }, ...view.years.map((value) => ({ value, label: String(value) }))]}
            />

            <Section title={t("app.progress.lifts")}>
                <Choices value={lift} onChange={setLift} options={LIFTS.map((value) => ({ value, label: t(`app.progress.${value}`) }))} />
                <MonthBars months={view.months.map((item) => ({ date: item.date, value: item.lifts[lift] }))} format={(value) => value ? `${number(value, 1)} kg` : t("app.progress.not_trained")} selected={month} onSelect={setMonth} />
                <Text style={[type.small, { color: colors.secondaryText, marginTop: 8 }]}>{t("app.progress.lifts_hint")}</Text>
                {target ? <Text style={[type.body, { color: colors.text, marginTop: 8 }]}>{t("app.progress.next_target", { goal: goalName(target), target: target.target_text, date: dateText(target.target_date, "d MMMM") })}</Text> : null}
            </Section>

            <Section title={t("app.progress.months")}>
                <Choices value={measure} onChange={setMeasure} options={MEASURES.map((value) => ({ value, label: t(`app.progress.${value}`) }))} />
                <MonthBars months={view.months.map((item) => ({ date: item.date, value: item[measure] }))} format={showMeasure} selected={month} onSelect={setMonth} />
            </Section>

            {now ? (
                <Section title={t("app.progress.dots")}>
                    <Text style={[type.figure, { color: colors.text }]}>{number(now.points, 1)}</Text>
                    <Text style={[type.small, { color: colors.secondaryText }]}>{dateText(now.date, "MMMM yyyy")}</Text>
                    {comparison.length ? (
                        <>
                            <LineChart
                                points={dots.map((item) => ({ id: item.date, date: item.date, value: item.points, record: false }))}
                                selected={{ id: then.date, date: then.date, value: then.points, record: false }}
                                onSelect={(point) => setDotsMonth(point.id)}
                                label={t("app.progress.dots_chart", { count: dots.length })}
                            />
                            <Text style={[type.small, { color: colors.secondaryText, marginBottom: 8 }]}>{t("app.progress.dots_pick")}</Text>
                            <View style={[styles.compare, { borderTopColor: colors.border }]}>
                                <Text style={[type.small, styles.compareName]} />
                                {[dateText(then.date, "MMM yyyy"), dateText(now.date, "MMM yyyy"), t("app.progress.change")].map((label) => <Text key={label} style={[type.small, styles.compareValue, { color: colors.secondaryText }]}>{label}</Text>)}
                            </View>
                            {comparison.map((item) => (
                                <View key={item.label} style={[styles.compare, { borderTopColor: colors.border }]}>
                                    <Text style={[type.small, styles.compareName, { color: colors.text }]}>{item.label}</Text>
                                    <Text style={[type.small, styles.compareValue, { color: colors.text }]}>{amount(item.from)}</Text>
                                    <Text style={[type.small, styles.compareValue, { color: colors.text }]}>{amount(item.to)}</Text>
                                    <Text style={[type.small, styles.compareValue, { color: colors.text, fontWeight: "700" }]}>{change(item.to - item.from)}</Text>
                                </View>
                            ))}
                        </>
                    ) : null}
                    <Text style={[type.small, { color: colors.secondaryText, marginTop: 12 }]}>{t("app.progress.dots_hint")}</Text>
                </Section>
            ) : null}

            {data.weighIns.length ? (
                <Section title={t("app.progress.weight")}>
                    {weighIn ? (
                        <>
                            <Text style={[type.figure, { color: colors.text }]}>{number(weighIn.value, 1)} kg</Text>
                            <Text style={[type.small, { color: colors.secondaryText }]}>{dateText(weighIn.date, "d MMMM yyyy")}</Text>
                            <LineChart points={view.weights} selected={weighIn} onSelect={(point) => setWeighDay(point.id)} label={t("app.progress.weight_chart", { count: view.weights.length })} />
                        </>
                    ) : <Text style={[type.body, { color: colors.secondaryText }]}>{t("app.progress.no_weight")}</Text>}
                </Section>
            ) : null}

            <Section title={t("app.progress.days")}><ActivityCalendar year={year} /></Section>

            {total > 0 ? (
                <Section title={t("app.progress.total")}>
                    <Text style={[type.small, { color: colors.secondaryText, marginBottom: 8 }]}>{t("app.progress.total_hint")}</Text>
                    {LIFTS.map((value) => <Row key={value} title={t(`app.progress.${value}`)} value={`${number(view.best[value])} kg`} />)}
                    <Row title={t("app.progress.sum")} detail={data.bodyweight ? t("app.progress.ratio", { ratio: number(total / data.bodyweight, 2) }) : null} value={`${number(total)} kg`} />
                    {data.bodyweight && !now ? <Row title="DOTS" value={number(dotsPoints(total, data.bodyweight, data.female), 1)} /> : null}
                    {data.bodyweight ? <Row title="Wilks" value={number(wilks(total, data.bodyweight, !data.female), 1)} /> : null}
                </Section>
            ) : null}

            {view.muscles.length ? <Section title={t("app.progress.muscles")}><ShareBars items={countSets(view.muscles)} /></Section> : null}
            {view.exercises.length ? (
                <Section title={t("app.progress.exercises")} action={<TextLink label={t("app.today.all")} onPress={() => router.push("/app/exercises" as any)} />}>
                    {view.exercises.map((item) => <Row key={item.id} title={item.name} value={t("app.today.sets", { count: item.count })} onPress={() => router.push(`/app/exercise/${item.id}` as any)} />)}
                </Section>
            ) : null}
            <View style={{ marginTop: 44 }}><TextLink label={t("app.progress.all_records")} onPress={() => router.push("/app/milestones" as any)} /></View>
        </Screen>
    );
}

const styles = StyleSheet.create({
    compare: { flexDirection: "row", gap: 8, borderTopWidth: 1, paddingVertical: 9 },
    compareName: { flex: 1.3 },
    compareValue: { flex: 1, textAlign: "right", fontVariant: ["tabular-nums"] },
});
