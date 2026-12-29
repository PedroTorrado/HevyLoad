import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "react-native";
import { LineChart, type ChartPoint } from "../../../components/line-chart";
import { Choices, IconButton, Loading, Notice, Row, Screen, Section, TextLink, type, useDateText } from "../../../components/ui";
import { getLocalYYYYMMDD } from "../../../lib/date-utils";
import { formatSeconds } from "../../../lib/plan-goals";
import { estimateOneRepMax } from "../../../lib/strength";
import { supabase } from "../../../lib/supabase";
import { useThemeColor } from "../../../lib/theme";
import { isRunName, withoutRepeatedRuns } from "../../../lib/training";

interface ExerciseSet {
    id: string;
    workout_id: string;
    weight_kg: number | null;
    reps: number | null;
    distance_km: number | null;
    duration_s: number | null;
    start_time: string;
}

interface ExerciseData {
    name: string;
    muscle: string | null;
    /** Oldest first. */
    sets: ExerciseSet[];
    starred: string[];
}

const MEASURES = {
    estimate: (set: ExerciseSet) => estimateOneRepMax(set.weight_kg, set.reps),
    weight: (set: ExerciseSet) => set.weight_kg || null,
    volume: (set: ExerciseSet) => (set.weight_kg ?? 0) * (set.reps ?? 0) || null,
    reps: (set: ExerciseSet) => set.reps || null,
    distance: (set: ExerciseSet) => set.distance_km || null,
    time: (set: ExerciseSet) => set.duration_s ? set.duration_s / 60 : null,
};
type Measure = keyof typeof MEASURES;
type Span = "m3" | "y1" | "all";

async function loadExercise(id: string): Promise<ExerciseData | null> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const [exercise, profile] = await Promise.all([
        supabase.from("exercises").select("name, muscle_group").eq("id", id).maybeSingle(),
        supabase.from("profiles").select("featured_exercise_ids").eq("id", user.id).maybeSingle(),
    ]);
    if (exercise.error) throw exercise.error;
    if (!exercise.data) return null;
    const sets: ExerciseSet[] = [];
    const page = 1000;
    for (let from = 0; ; from += page) {
        const { data, error } = await supabase.from("sets")
            .select("id, workout_id, weight_kg, reps, distance_km, duration_s, workouts!inner(start_time)")
            .eq("exercise_id", id).order("id").range(from, from + page - 1);
        if (error) throw error;
        sets.push(...data.map(({ workouts, ...set }: any) => ({ ...set, start_time: workouts.start_time })));
        if (data.length < page) break;
    }
    sets.sort((a, b) => a.start_time.localeCompare(b.start_time));
    const { name, muscle_group: muscle } = exercise.data;
    const kept = isRunName(name)
        ? withoutRepeatedRuns(sets.map((set) => ({ start_time: set.start_time, set, sets: [{ exercises: { name } }] }))).map((item) => item.set)
        : sets;
    return { name, muscle, sets: kept, starred: profile.data?.featured_exercise_ids ?? [] };
}

export default function ExerciseDetails() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const [data, setData] = useState<ExerciseData | null | undefined>(undefined);
    const [message, setMessage] = useState("");
    const [chosenMeasure, setMeasure] = useState<Measure | null>(null);
    const [span, setSpan] = useState<Span>("y1");
    const [pointId, setPointId] = useState("");

    const load = useCallback(async () => {
        setMessage("");
        try {
            setData(await loadExercise(id));
        } catch (error) {
            console.error("Error loading exercise:", error);
            setMessage(t("app.exercise.error"));
        }
    }, [id, t]);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    const measures = useMemo<Measure[]>(() => {
        const has = (measure: Measure) => data?.sets.some((set) => MEASURES[measure](set) !== null) ?? false;
        // Older imports carry stray distances on lifting sets, so weight decides what kind of exercise this is.
        const kinds: Measure[] = has("weight") ? ["estimate", "weight", "volume", "reps"] : ["distance", "time", "reps"];
        return kinds.filter(has);
    }, [data]);
    const measure = chosenMeasure ?? measures[0];

    /** The best set of each day. */
    const points = useMemo<(ChartPoint & { set: ExerciseSet })[]>(() => {
        if (!data || !measure) return [];
        const days = new Map<string, { set: ExerciseSet; value: number; record: boolean }>();
        let best = 0;
        for (const set of data.sets) {
            const value = MEASURES[measure](set);
            if (value === null) continue;
            const day = getLocalYYYYMMDD(new Date(set.start_time));
            const old = days.get(day);
            const record = value > best || Boolean(old?.record);
            best = Math.max(best, value);
            if (!old || value > old.value) days.set(day, { set, value, record });
        }
        const cutoff = new Date();
        if (span === "m3") cutoff.setMonth(cutoff.getMonth() - 3);
        if (span === "y1") cutoff.setFullYear(cutoff.getFullYear() - 1);
        return [...days.values()]
            .filter(({ set }) => span === "all" || new Date(set.start_time) >= cutoff)
            .map(({ set, value, record }) => ({ id: set.id, date: set.start_time, value, record, set }));
    }, [data, measure, span]);

    if (!data) {
        return (
            <Screen title={t("app.exercise.title")} back>
                {message ? <Notice text={message} action={t("app.plan.retry")} onAction={load} />
                    : data === null ? <Notice text={t("app.exercise.not_found")} /> : <Loading />}
            </Screen>
        );
    }

    const show = (value: number, of: Measure) => of === "distance" ? `${value.toFixed(2)} km`
        : of === "time" ? formatSeconds(value * 60)
            : of === "reps" ? t("app.workout.reps", { count: value })
                : `${Math.round(value * 10) / 10} kg`;
    const describe = (set: ExerciseSet) => set.weight_kg ? `${set.weight_kg} kg × ${set.reps ?? 0}`
        : [set.reps ? t("app.workout.reps", { count: set.reps }) : null, set.distance_km ? `${set.distance_km} km` : null, set.duration_s ? formatSeconds(set.duration_s) : null].filter(Boolean).join(", ");
    const openWorkout = (set: ExerciseSet) => router.push(`/app/workout/${set.workout_id}` as any);
    const selected = points.find((point) => point.id === pointId) ?? points[points.length - 1];
    const starred = data.starred.includes(id);

    const byReps = new Map<number, ExerciseSet>();
    for (const set of data.sets) {
        if (!set.weight_kg || !set.reps || set.reps > 12) continue;
        if (set.weight_kg > (byReps.get(set.reps)?.weight_kg ?? 0)) byReps.set(set.reps, set);
    }

    async function toggleStar() {
        if (!data) return;
        const next = starred ? data.starred.filter((item) => item !== id) : [...data.starred, id];
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { error } = await supabase.from("profiles").update({ featured_exercise_ids: next }).eq("id", user.id);
        if (error) setMessage(t("app.exercises.star_error"));
        else setData({ ...data, starred: next });
    }

    return (
        <Screen title={data.name} back action={<IconButton icon={starred ? "star" : "star-outline"} label={t(starred ? "app.exercises.unstar" : "app.exercises.star", { name: data.name })} onPress={toggleStar} />}>
            <Text style={[type.body, { color: colors.secondaryText }]}>{[data.muscle, t("app.today.sets", { count: data.sets.length })].filter(Boolean).join(", ")}</Text>
            {message ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{message}</Text> : null}

            {measure ? (
                <Section title={t("app.exercise.over_time")}>
                    <Choices value={measure} onChange={setMeasure} options={measures.map((value) => ({ value, label: t(`app.exercise.${value}`) }))} />
                    <Choices value={span} onChange={setSpan} options={(["m3", "y1", "all"] as const).map((value) => ({ value, label: t(`app.exercise.${value}`) }))} />
                    {selected ? (
                        <>
                            <Text style={[type.figure, { color: colors.text, marginTop: 10 }]}>{show(selected.value, measure)}</Text>
                            <Text style={[type.small, { color: colors.secondaryText }]}>{describe(selected.set)}, {dateText(selected.date, "d MMMM yyyy")}</Text>
                            <LineChart color={isRunName(data?.name) ? colors.run : colors.tint} points={points} selected={selected} onSelect={(point) => setPointId(point.id)} label={t("app.exercise.chart", { measure: t(`app.exercise.${measure}`), count: points.length })} />
                            <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.exercise.legend")}</Text>
                            <TextLink label={t("app.plan.see_workout")} onPress={() => openWorkout(selected.set)} />
                        </>
                    ) : <Text style={[type.body, { color: colors.secondaryText, marginTop: 10 }]}>{t("app.exercise.nothing")}</Text>}
                </Section>
            ) : <Notice text={t("app.exercise.empty")} />}

            {byReps.size ? (
                <Section title={t("app.exercise.bests")}>
                    {[...byReps].sort((a, b) => a[0] - b[0]).map(([reps, set]) => {
                        const estimate = reps > 1 ? estimateOneRepMax(set.weight_kg, reps) : null;
                        return (
                            <Row
                                key={reps}
                                title={t("app.workout.reps", { count: reps })}
                                detail={dateText(set.start_time, "d MMMM yyyy")}
                                value={`${set.weight_kg} kg`}
                                valueDetail={estimate ? t("app.milestones.about", { weight: estimate.toFixed(1) }) : undefined}
                                onPress={() => openWorkout(set)}
                            />
                        );
                    })}
                </Section>
            ) : null}
        </Screen>
    );
}
