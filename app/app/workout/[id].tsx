import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Svg, { Polyline } from "react-native-svg";
import { Text } from "../../../components/text";
import { KilometreBlocks, Loading, Notice, Row, Screen, Section, TextLink, type, useDateText } from "../../../components/ui";
import { formatSeconds } from "../../../lib/plan-goals";
import type { RoutePoint } from "../../../lib/route";
import { estimateOneRepMax } from "../../../lib/strength";
import { supabase } from "../../../lib/supabase";
import { useThemeColor } from "../../../lib/theme";
import { isRunName } from "../../../lib/training";

interface WorkoutSet {
    id: string;
    exercise_id: string;
    weight_kg: number | null;
    reps: number | null;
    distance_km: number | null;
    duration_s: number | null;
    rpe: number | null;
    set_type: string | null;
    exercise: { id: string; name: string; muscle_group: string | null };
}

interface Workout {
    id: string;
    title: string | null;
    start_time: string;
    end_time: string | null;
    description: string | null;
    route_data: RoutePoint[] | null;
    activity_data: {
        averageHeartRate?: number | null;
        maxHeartRate?: number | null;
        distanceKm?: number | null;
        durationSeconds?: number | null;
        splits?: { kilometer: number; pace: string }[];
    } | null;
}

interface Best {
    weight: number;
    estimate: number;
}

interface WorkoutData {
    workout: Workout;
    sets: WorkoutSet[];
    /** The best of each exercise before this workout. */
    before: Map<string, Best>;
}

async function loadWorkout(id: string): Promise<WorkoutData | null> {
    const [workout, sets] = await Promise.all([
        supabase.from("workouts").select("*").eq("id", id).maybeSingle(),
        supabase.from("sets").select("*, exercise:exercises(id, name, muscle_group)").eq("workout_id", id).order("set_order", { ascending: true }),
    ]);
    if (workout.error) throw workout.error;
    if (sets.error) throw sets.error;
    if (!workout.data) return null;

    const before = new Map<string, Best>();
    const exerciseIds = [...new Set(sets.data.map((set) => set.exercise_id))];
    const page = 1000;
    for (let from = 0; exerciseIds.length; from += page) {
        const { data, error } = await supabase.from("sets")
            .select("id, weight_kg, reps, exercise_id, workouts!inner(start_time)")
            .in("exercise_id", exerciseIds).lt("workouts.start_time", workout.data.start_time)
            .order("id").range(from, from + page - 1);
        if (error) throw error;
        for (const set of data) {
            const best = before.get(set.exercise_id) ?? { weight: 0, estimate: 0 };
            before.set(set.exercise_id, {
                weight: Math.max(best.weight, set.weight_kg ?? 0),
                estimate: Math.max(best.estimate, estimateOneRepMax(set.weight_kg, set.reps) ?? 0),
            });
        }
        if (data.length < page) break;
    }
    return { workout: workout.data, sets: sets.data as WorkoutSet[], before };
}

function RouteMap({ route, color }: { route: RoutePoint[]; color: string }) {
    const { t } = useTranslation();
    const width = 340;
    const height = 220;
    const latitudes = route.map((point) => point.latitude);
    const longitudes = route.map((point) => point.longitude);
    const minLat = Math.min(...latitudes);
    const minLon = Math.min(...longitudes);
    // One scale for both directions, with degrees of longitude narrowed for the latitude, so the shape is true.
    const narrow = Math.cos((minLat * Math.PI) / 180);
    const spanX = (Math.max(...longitudes) - minLon) * narrow;
    const spanY = Math.max(...latitudes) - minLat;
    const scale = Math.min((width - 16) / (spanX || 0.0001), (height - 16) / (spanY || 0.0001));
    const step = Math.max(1, Math.ceil(route.length / 500));
    const points = route
        .filter((_, index) => index % step === 0 || index === route.length - 1)
        .map((point) => `${(width - spanX * scale) / 2 + (point.longitude - minLon) * narrow * scale},${(height + spanY * scale) / 2 - (point.latitude - minLat) * scale}`)
        .join(" ");
    return (
        <View accessible accessibilityLabel={t("app.workout.route")} style={{ marginTop: 20 }}>
            <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
                <Polyline points={points} fill="none" stroke={color} strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
            </Svg>
        </View>
    );
}

export default function WorkoutDetails() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const router = useRouter();
    const { t, i18n } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const [data, setData] = useState<WorkoutData | null | undefined>(undefined);
    const [failed, setFailed] = useState(false);

    const load = useCallback(async () => {
        setFailed(false);
        try {
            setData(await loadWorkout(id));
        } catch (error) {
            console.error("Error loading workout:", error);
            setFailed(true);
        }
    }, [id]);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    if (!data) {
        return (
            <Screen title={t("app.history.default_title")} back>
                {failed ? <Notice text={t("app.workout.error")} action={t("app.plan.retry")} onAction={load} />
                    : data === null ? <Notice text={t("app.workout.not_found")} /> : <Loading />}
            </Screen>
        );
    }

    const { workout, sets, before } = data;
    const activity = workout.activity_data;
    const runs = sets.filter((set) => isRunName(set.exercise?.name));
    const isRun = sets.length ? runs.length === sets.length : isRunName(workout.title) || Boolean(workout.route_data?.length);
    const distance = runs.reduce((sum, set) => sum + (set.distance_km ?? 0), 0) || Number(activity?.distanceKm ?? 0);
    const seconds = runs.reduce((sum, set) => sum + (set.duration_s ?? 0), 0) || Number(activity?.durationSeconds ?? 0);
    const minutes = workout.end_time ? Math.round((Date.parse(workout.end_time) - Date.parse(workout.start_time)) / 60000) : 0;
    const kilos = Math.round(sets.reduce((sum, set) => sum + (set.weight_kg ?? 0) * (set.reps ?? 0), 0));

    const exercises = new Map<string, WorkoutSet[]>();
    for (const set of sets) exercises.set(set.exercise_id, [...(exercises.get(set.exercise_id) ?? []), set]);

    /** Only the best set of an exercise is marked, and only when there was something to beat. */
    function recordIn(items: WorkoutSet[]): { id: string; label: string } | null {
        const old = before.get(items[0].exercise_id);
        if (!old?.weight) return null;
        const heaviest = items.reduce((best, set) => (set.weight_kg ?? 0) > (best.weight_kg ?? 0) ? set : best);
        if ((heaviest.weight_kg ?? 0) > old.weight) return { id: heaviest.id, label: t("app.workout.heaviest") };
        const estimate = (set: WorkoutSet) => estimateOneRepMax(set.weight_kg, set.reps) ?? 0;
        const best = items.reduce((top, set) => estimate(set) > estimate(top) ? set : top);
        return old.estimate && estimate(best) > old.estimate + 0.05 ? { id: best.id, label: t("app.workout.best_estimate") } : null;
    }

    function describeSet(set: WorkoutSet) {
        const load = set.weight_kg ? `${set.weight_kg} kg` : null;
        const work = set.reps ? (load ? `× ${set.reps}` : t("app.workout.reps", { count: set.reps }))
            : set.duration_s ? formatSeconds(set.duration_s) : null;
        const reach = !set.reps && set.distance_km ? `${set.distance_km} km` : null;
        return [load, reach, work].filter(Boolean).join(" ") || t("app.workout.no_numbers");
    }

    function setName(items: WorkoutSet[], index: number) {
        const kind = (items[index].set_type ?? "normal").toLowerCase();
        if (["warmup", "dropset", "failure"].includes(kind)) return t(`app.workout.${kind}`);
        return t("app.workout.set", { number: items.slice(0, index + 1).filter((set) => (set.set_type ?? "normal").toLowerCase() !== "warmup").length });
    }

    return (
        <Screen title={workout.title || t("app.history.default_title")} back>
            <Text style={[type.body, { color: colors.secondaryText }]}>{dateText(workout.start_time, i18n.language?.startsWith("pt") ? "EEEE, d 'de' MMMM yyyy, HH:mm" : "EEEE d MMMM yyyy, HH:mm")}</Text>

            {isRun ? (
                <View style={{ marginTop: 24 }}>
                    <View style={styles.figures}>
                        <Text style={[type.figure, { color: colors.text }]}>{distance > 0 ? `${distance.toFixed(2)} km` : ""}</Text>
                        <Text style={[type.figure, { color: colors.text }]}>{seconds ? formatSeconds(seconds) : ""}</Text>
                    </View>
                    <KilometreBlocks distance={distance} seconds={seconds} />
                    {(workout.route_data?.length ?? 0) > 1 ? <RouteMap route={workout.route_data!} color={colors.run} /> : null}
                    <View style={{ marginTop: 20 }}>
                        {activity?.averageHeartRate ? <Row title={t("app.workout.average_heart")} value={`${Math.round(activity.averageHeartRate)} bpm`} /> : null}
                        {activity?.maxHeartRate ? <Row title={t("app.workout.max_heart")} value={`${Math.round(activity.maxHeartRate)} bpm`} /> : null}
                    </View>
                </View>
            ) : (
                <Text style={[type.strong, { color: colors.text, marginTop: 16 }]}>
                    {[
                        minutes > 0 ? t("app.workout.minutes", { count: minutes }) : null,
                        t("app.today.sets", { count: sets.length }),
                        kilos ? t("app.workout.lifted", { weight: kilos.toLocaleString(i18n.language) }) : null,
                    ].filter(Boolean).join(", ")}
                </Text>
            )}

            {workout.description ? <Section title={t("app.workout.notes")}><Text style={[type.body, { color: colors.text }]}>{workout.description}</Text></Section> : null}

            {isRun && activity?.splits?.length ? (
                <Section title={t("app.workout.splits")}>
                    {activity.splits.map((split) => <Row key={split.kilometer} title={t("app.workout.kilometre", { number: split.kilometer })} value={split.pace.replace(" /", "/")} />)}
                </Section>
            ) : null}

            {isRun ? null : [...exercises].map(([exerciseId, items]) => {
                const record = recordIn(items);
                return (
                    <Section key={exerciseId} title={items[0].exercise?.name ?? ""} action={<TextLink label={t("app.nav.history")} onPress={() => router.push(`/app/exercise/${exerciseId}` as any)} />}>
                        {items.map((set, index) => (
                            <View key={set.id} style={[styles.set, { borderTopColor: colors.border }]}>
                                <Text style={[type.small, styles.setName, { color: colors.secondaryText }]}>{setName(items, index)}</Text>
                                <View style={{ flex: 1 }}>
                                    <Text style={[type.strong, { color: colors.text, fontVariant: ["tabular-nums"] }]}>{describeSet(set)}</Text>
                                    {record?.id === set.id ? <Text style={[type.small, { color: colors.success, fontWeight: "700" }]}>{record.label}</Text> : null}
                                </View>
                                {set.rpe !== null ? <Text style={[type.small, { color: colors.secondaryText }]}>RPE {set.rpe}</Text> : null}
                            </View>
                        ))}
                    </Section>
                );
            })}
        </Screen>
    );
}

const styles = StyleSheet.create({
    figures: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 16 },
    set: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44, borderTopWidth: 1, paddingVertical: 9 },
    setName: { width: 76 },
});
