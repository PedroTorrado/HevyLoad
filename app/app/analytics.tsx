import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { Change, Radar, Spark } from "../../components/glance";
import { LineChart } from "../../components/line-chart";
import { Board, Choices, Loading, MonthBars, Notice, Panel, Row, Screen, Section, ShareBars, TextLink, type, useDateText } from "../../components/ui";
import { SmallYearWheel, Tile, Tiles } from "../../components/year-graphs";
import { getLocalYYYYMMDD } from "../../lib/date-utils";
import { useHardware } from "../../lib/hardware";
import { loadWeighIns, type WeighIn } from "../../lib/measurements";
import { loadPlanProgress, type PlanGoal } from "../../lib/plan-goals";
import { dotsPoints, getSbdLift, type SbdLift } from "../../lib/strength";
import { currentUser, supabase } from "../../lib/supabase";
import { NUMBERS, useThemeColor } from "../../lib/theme";
import { dotsHistory, findRecords, loadTraining, summarizeMonths, type TrainingWorkout } from "../../lib/training";
import { summarizeYear, trainingYears } from "../../lib/year-stats";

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
    const user = await currentUser();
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
    const hardware = useHardware();
    const [data, setData] = useState<ProgressData | null>(null);
    const [failed, setFailed] = useState(false);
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

    const dots = useMemo(() => data ? dotsHistory(data.workouts, data.weighIns, data.female) : [], [data]);
    /** The year in the link to the year page: the chosen one, or the latest. */
    const linked = useMemo(() => {
        const shown = year || trainingYears(data?.workouts ?? [])[0];
        const stats = data && shown ? summarizeYear(data.workouts, shown) : null;
        return stats && { year: shown, ...stats };
    }, [data, year]);
    const view = useMemo(() => {
        if (!data) return null;
        const now = new Date();
        const first = year ? new Date(year, 0, 1) : new Date(now.getFullYear(), now.getMonth() - 11, 1);
        const last = year ? new Date(year, 11, 1) : new Date(now.getFullYear(), now.getMonth(), 1);
        const end = new Date(last.getFullYear(), last.getMonth() + 1, 1);
        const months = summarizeMonths(data.workouts, findRecords(data.workouts), first, last);
        const muscles = new Map<string, number>();
        const exercises = new Map<string, { id: string; name: string; count: number }>();
        for (const workout of data.workouts) {
            const start = new Date(workout.start_time);
            if (start < first || start >= end) continue;
            for (const set of workout.sets) {
                const muscle = set.exercises?.muscle_group ?? "Other";
                muscles.set(muscle, (muscles.get(muscle) ?? 0) + 1);
                const exercise = exercises.get(set.exercise_id) ?? { id: set.exercise_id, name: set.exercises?.name ?? "", count: 0 };
                exercise.count += 1;
                exercises.set(set.exercise_id, exercise);
            }
        }
        const best = (lift: SbdLift) => Math.max(0, ...months.map((item) => item.lifts[lift]));
        const inPeriod = (date: string) => date >= getLocalYYYYMMDD(first) && date < getLocalYYYYMMDD(end);
        const weights = data.weighIns.filter((item) => inPeriod(item.measured_on));
        return {
            months,
            sets: [...muscles.values()].reduce((sum, count) => sum + count, 0),
            best: { squat: best("squat"), bench: best("bench"), deadlift: best("deadlift") },
            dots: dots.filter((item) => inPeriod(item.date)),
            /** What the lifter weighed then. The profile only knows the weight of today. */
            bodyweight: weights[weights.length - 1]?.weight_kg ?? (end > now ? data.bodyweight : null),
            weights: weights.map((item) => ({ id: item.measured_on, date: item.measured_on, value: item.weight_kg, record: false })),
            muscles: [...muscles].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 6),
            exercises: [...exercises.values()].sort((a, b) => b.count - a.count).slice(0, 5),
            years: [...new Set(data.workouts.map((workout) => new Date(workout.start_time).getFullYear()))].sort((a, b) => b - a).slice(0, 5),
        };
    }, [data, dots, year]);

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
    const targetOf = (lift: SbdLift) => data.goals.find((goal) => goal.kind === "lift_rm" && goal.target_date >= today && goal.status !== "achieved" && getSbdLift(goal.label) === lift);
    const lifted = LIFTS.filter((value) => view.best[value] > 0);
    /** Only a total when there is something for all three. */
    const total = lifted.length === LIFTS.length ? view.best.squat + view.best.bench + view.best.deadlift : 0;
    const bodyweight = view.bodyweight;
    const weighIn = view.weights.find((item) => item.id === weighDay) ?? view.weights[view.weights.length - 1];
    const now = view.dots[view.dots.length - 1];
    const then = view.dots.slice(0, -1).find((item) => item.date === dotsMonth) ?? view.dots[0];
    const amount = (value: number) => value.toLocaleString(i18n.language, { maximumFractionDigits: 1 });
    const change = (value: number) => Math.abs(value) < 0.05 ? "0" : `${value > 0 ? "+" : "−"}${amount(Math.abs(value))}`;
    const gains = view.dots.length > 1 ? [
        ...LIFTS.map((value) => ({ label: t(`app.progress.${value}`), size: now.lifts[value] - then.lifts[value], better: true })),
        { label: t("app.progress.weight"), size: now.bodyweight - then.bodyweight, better: false },
    ] : [];
    const countSets = (items: { name: string; count: number }[]) => items.map((item) => ({ ...item, label: t("app.today.sets", { count: item.count }) }));

    return (
        <Screen title={t("app.nav.progress")} wide>
            <Choices
                value={year}
                onChange={(value) => { setYear(value); setMonth(""); }}
                options={[{ value: 0, label: t("app.progress.last_year") }, ...view.years.map((value) => ({ value, label: String(value) }))]}
            />

            {linked ? (
                <Pressable
                    accessibilityRole="button"
                    onPress={() => router.push(`/app/year?year=${linked.year}` as any)}
                    style={({ pressed }) => [styles.year, { backgroundColor: colors.surface, borderColor: colors.border, opacity: pressed && !hardware ? 0.7 : 1 }, hardware?.key(pressed)]}
                >
                    <SmallYearWheel key={linked.year} weeks={linked.weeks} size={88} />
                    <View style={{ flex: 1 }}>
                        <Text style={[type.heading, { color: colors.text }]}>{t("app.year.open")}</Text>
                        <Text style={[type.small, { color: colors.secondaryText }]}>{linked.year}: {t("app.progress.count_workouts", { count: linked.workouts })}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={22} color={colors.text} />
                </Pressable>
            ) : null}

            <Board>
            {lifted.length ? (
                <Panel>
                    {total ? <Text style={[styles.total, { color: colors.text }]}>{number(total)} kg</Text> : null}
                    <Text style={[type.small, { color: colors.secondaryText }]}>{t(`app.progress.${total ? "total" : "best"}_${year ? "year" : "recent"}`, { year })}</Text>
                    <View style={styles.parts} accessible={false}>
                        {lifted.map((value) => <View key={value} style={{ flex: view.best[value], borderRadius: 6, backgroundColor: colors.tint, opacity: 1 - LIFTS.indexOf(value) * 0.28 }} />)}
                    </View>
                    <View style={{ flexDirection: "row", gap: 4 }}>
                        {lifted.map((value) => (
                            <View key={value} style={{ flex: view.best[value], minWidth: 0 }}>
                                <Text style={[type.count, { color: colors.text }]}>{number(view.best[value])}</Text>
                                <Text style={[type.small, { color: colors.secondaryText }]}>{t(`app.progress.${value}`)}</Text>
                            </View>
                        ))}
                    </View>
                </Panel>
            ) : null}

            {total && bodyweight ? (
                <Tiles column="right" row>
                    <Tile value={`${number(total / bodyweight, 1)}×`} label={t("app.progress.times")} />
                    <Tile value={number(now?.points ?? dotsPoints(total, bodyweight, data.female))} label="DOTS" />
                    <Tile value={number(wilks(total, bodyweight, !data.female))} label="Wilks" />
                </Tiles>
            ) : null}

            <Tiles column="all">
                {LIFTS.map((lift) => {
                    const values = view.months.map((item) => item.lifts[lift] || null);
                    const known = values.filter((value) => value !== null);
                    const target = targetOf(lift);
                    const aim = target && Number.isFinite(Number(target.target)) ? Number(target.target) : undefined;
                    const gain = known.length > 1 ? known[known.length - 1] - known[0] : 0;
                    return (
                        <Tile
                            key={lift}
                            full
                            value={known.length ? `${number(known[known.length - 1], 1)} kg` : "–"}
                            label={[t(`app.progress.${lift}`), target ? t("app.progress.goal", { target: target.target_text, date: dateText(target.target_date, "d MMM") }) : null].filter(Boolean).join(", ")}
                            corner={Math.abs(gain) >= 0.05 ? <Change up={gain > 0} good={gain > 0} text={`${amount(Math.abs(gain))} kg`} /> : undefined}
                        >
                            {known.length ? <Spark values={values} color={colors.tint} height={84} goal={aim} /> : null}
                        </Tile>
                    );
                })}
            </Tiles>

            <Section title={t("app.progress.months")}>
                <Choices value={measure} onChange={setMeasure} options={MEASURES.map((value) => ({ value, label: t(`app.progress.${value}`) }))} />
                <MonthBars months={view.months.map((item) => ({ date: item.date, value: item[measure] }))} color={{ workouts: colors.shape, tonnes: colors.tint, runKm: colors.run, records: colors.success }[measure]} format={showMeasure} selected={month} onSelect={setMonth} />
            </Section>

            {now ? (
                <Section column="right" title="DOTS" hint={t("app.progress.dots_hint")} action={gains.length ? <View style={{ marginLeft: "auto" }}><Change up={now.points >= then.points} good={now.points >= then.points} text={amount(Math.abs(now.points - then.points))} /></View> : undefined}>
                    <Text style={[type.figure, { color: colors.text }]}>{number(now.points, 1)}</Text>
                    {gains.length ? (
                        <>
                            <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.progress.since", { date: dateText(then.date, "MMMM yyyy") })}</Text>
                            <LineChart
                                points={view.dots.map((item) => ({ id: item.date, date: item.date, value: item.points, record: false }))}
                                selected={{ id: then.date, date: then.date, value: then.points, record: false }}
                                onSelect={(point) => setDotsMonth(point.id)}
                                label={t("app.progress.dots_chart", { count: view.dots.length })}
                            />
                            <View style={styles.gains}>
                                {gains.map((item) => (
                                    <View key={item.label} style={{ flexGrow: 1 }}>
                                        <Text style={[type.count, { color: item.better && item.size > 0.05 ? colors.success : colors.text }]}>{change(item.size)}</Text>
                                        <Text style={[type.small, { color: colors.secondaryText }]}>{item.label}</Text>
                                    </View>
                                ))}
                            </View>
                        </>
                    ) : null}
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

            {view.muscles.length ? (
                <Section column="right" title={t("app.progress.muscles")}>
                    {view.muscles.length > 2 ? <Radar items={view.muscles.map((item) => ({ ...item, percent: Math.round((item.count / view.sets) * 100) }))} /> : <ShareBars items={countSets(view.muscles)} />}
                </Section>
            ) : null}
            {view.exercises.length ? (
                <Section title={t("app.progress.exercises")} action={<TextLink label={t("app.today.all")} onPress={() => router.push("/app/exercises" as any)} />}>
                    {view.exercises.map((item) => <Row key={item.id} title={item.name} value={t("app.today.sets", { count: item.count })} onPress={() => router.push(`/app/exercise/${item.id}` as any)} />)}
                </Section>
            ) : null}
            </Board>
            <View style={{ marginTop: 24 }}><TextLink label={t("app.progress.all_records")} onPress={() => router.push("/app/milestones" as any)} /></View>
        </Screen>
    );
}

const styles = StyleSheet.create({
    year: { flexDirection: "row", alignItems: "center", gap: 16, marginTop: 18, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1.5 },
    total: { fontFamily: NUMBERS, fontSize: 68, lineHeight: 82 },
    parts: { flexDirection: "row", gap: 4, height: 26, marginTop: 16, marginBottom: 8 },
    gains: { flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 10, marginTop: 8 },
});
