import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { getLocalYYYYMMDD } from "../lib/date-utils";
import { supabase } from "../lib/supabase";
import { useTheme, useThemeColor } from "../lib/theme";
import { isRunName, withoutRepeatedRuns } from "../lib/training";
import { Choices, Row, useDateText } from "./ui";

const TREADMILL_WORDS = ["treadmill", "passadeira", "cinta"];
const mentions = (value: string | null | undefined, words: string[]) => words.some((word) => (value ?? "").toLowerCase().includes(word));

type WorkoutCalendarProps = {
    workouts: { id: string; start_time: string; title?: string | null; volume: number; durationMinutes: number; isRun?: boolean; runKm?: number; runSeconds?: number }[];
    colors: ReturnType<typeof useThemeColor>;
    onWorkoutPress: (workoutId: string) => void;
    lessLabel: string;
    moreLabel: string;
    weekdayLabels: [string, string, string];
    volumeLabel: string;
    timeLabel: string;
    /** 0 is the last twelve months. */
    year: number;
};

function WorkoutCalendar({
    workouts,
    colors,
    onWorkoutPress,
    lessLabel,
    moreLabel,
    weekdayLabels,
    volumeLabel,
    timeLabel,
    year,
}: WorkoutCalendarProps) {
    const { t } = useTranslation();
    const { isDark } = useTheme();
    const dateText = useDateText();
    const runColor = isDark ? "#E0488B" : "#C2185B";
    const activityMatrixRef = useRef<ScrollView>(null);
    const [metric, setMetric] = useState<"volume" | "duration">("volume");
    const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
    const workoutTotals = new Map<string, number>();
    const workoutsByDate = new Map<string, { id: string; start_time: string; title?: string | null; isRun?: boolean }[]>();
    const runTotals = new Map<string, { km: number; seconds: number }>();
    workouts.forEach((workout) => {
        const date = getLocalYYYYMMDD(new Date(workout.start_time));
        if (workout.isRun) {
            const prev = runTotals.get(date) || { km: 0, seconds: 0 };
            runTotals.set(date, {
                km: prev.km + (workout.runKm || 0),
                seconds: prev.seconds + (workout.runSeconds || workout.durationMinutes * 60),
            });
        } else {
            const value = metric === "volume" ? workout.volume : workout.durationMinutes;
            workoutTotals.set(date, (workoutTotals.get(date) || 0) + value);
            // Running inside a strength session: count only the run sets themselves.
            if ((workout.runKm || 0) > 0 || (workout.runSeconds || 0) > 0) {
                const prev = runTotals.get(date) || { km: 0, seconds: 0 };
                runTotals.set(date, {
                    km: prev.km + (workout.runKm || 0),
                    seconds: prev.seconds + (workout.runSeconds || 0),
                });
            }
        }
        const dateWorkouts = workoutsByDate.get(date) || [];
        dateWorkouts.push(workout);
        workoutsByDate.set(date, dateWorkouts);
    });

    const today = new Date();
    const rangeStart = year
        ? new Date(year, 0, 1)
        : new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
    const rangeEnd = year ? new Date(year, 11, 31) : new Date();
    rangeStart.setHours(0, 0, 0, 0);
    rangeEnd.setHours(23, 59, 59, 999);
    const monday = new Date(rangeStart);
    monday.setHours(0, 0, 0, 0);
    const firstDayOfWeek = monday.getDay();
    monday.setDate(monday.getDate() - (firstDayOfWeek === 0 ? 6 : firstDayOfWeek - 1));

    const currentMonday = new Date(rangeEnd);
    currentMonday.setHours(0, 0, 0, 0);
    const currentDayOfWeek = currentMonday.getDay();
    currentMonday.setDate(currentMonday.getDate() - (currentDayOfWeek === 0 ? 6 : currentDayOfWeek - 1));
    const weekCount = Math.floor((currentMonday.getTime() - monday.getTime()) / (7 * 24 * 60 * 60 * 1000)) + 1;

    const weeks = Array.from({ length: weekCount }, (_, weekIndex) =>
        Array.from({ length: 7 }, (_, dayIndex) => {
            const date = new Date(monday);
            date.setDate(monday.getDate() + weekIndex * 7 + dayIndex);
            const key = getLocalYYYYMMDD(date);
            const isInRange = date >= rangeStart && date <= rangeEnd;
            const run = isInRange ? runTotals.get(key) : undefined;
            return {
                key,
                value: isInRange ? workoutTotals.get(key) || 0 : 0,
                runKm: run?.km || 0,
                runMinutes: run ? Math.round(run.seconds / 60) : 0,
                /** Seconds per km; null when no distance was logged. */
                pace: run && run.km > 0 && run.seconds > 0 ? run.seconds / run.km : null,
                date,
            };
        })
    );

    useEffect(() => {
        activityMatrixRef.current?.scrollToEnd({ animated: false });
    }, [year, weeks.length]);

    const maxValue = Math.max(...weeks.flat().map((day) => day.value), 1);
    const paces = weeks.flat().map((day) => day.pace).filter((p): p is number => p !== null);
    const fastestPace = paces.length ? Math.min(...paces) : 0;
    const slowestPace = paces.length ? Math.max(...paces) : 0;
    /** Four strengths of one colour, so more always stands out more from the page. */
    const shade = (color: string, intensity: number) => color + (intensity <= 0.25 ? "59" : intensity <= 0.5 ? "8C" : intensity <= 0.75 ? "BF" : "FF");
    const getCellColor = (value: number) => value === 0 ? colors.secondary : shade(colors.tint, value / maxValue);
    /** Runs by pace: faster is stronger. */
    const getRunColor = (pace: number | null) => shade(runColor, pace === null ? 0 : slowestPace === fastestPace ? 1 : (slowestPace - pace) / (slowestPace - fastestPace));
    const formatPace = (pace: number) => {
        const total = Math.round(pace);
        return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")} /km`;
    };
    const isInRangeDay = (day: { date: Date }) => day.date >= rangeStart && day.date <= rangeEnd;
    const getDayColor = (day: { value: number; runMinutes: number; pace: number | null; key: string }) => {
        if (day.value > 0) return getCellColor(day.value);
        if (day.runMinutes > 0 || workoutsByDate.get(day.key)?.some((w) => w.isRun)) return getRunColor(day.pace);
        return colors.secondary;
    };

    const getDayAtPoint = (x: number, y: number) => {
        const weekIndex = Math.floor(x / 17);
        const dayIndex = Math.floor((y - 16) / 17);
        const day = weeks[weekIndex]?.[dayIndex];
        return day && day.date >= rangeStart && day.date <= rangeEnd && workoutsByDate.has(day.key) ? day : null;
    };

    const panResponder = useMemo(() => PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
            setSelectedDayKey(getDayAtPoint(event.nativeEvent.locationX, event.nativeEvent.locationY)?.key || null);
        },
        onPanResponderMove: (event) => {
            setSelectedDayKey(getDayAtPoint(event.nativeEvent.locationX, event.nativeEvent.locationY)?.key || null);
        },
        onPanResponderRelease: (event) => {
            setSelectedDayKey(
                getDayAtPoint(event.nativeEvent.locationX, event.nativeEvent.locationY)?.key
                || selectedDayKey
                || null
            );
        },
    }), [onWorkoutPress, selectedDayKey, weeks, workoutsByDate]);

    const selectedDay = weeks.flat().find((day) => day.key === selectedDayKey);
    const selectedWorkout = selectedDay ? workoutsByDate.get(selectedDay.key)?.[0] : undefined;
    return (
        <View>
            <View style={[styles.activityCard]}>
                <Choices value={metric} onChange={setMetric} options={[{ value: "volume", label: volumeLabel }, { value: "duration", label: timeLabel }]} />
                <View style={styles.activitySelection}>
                    {selectedDay && selectedWorkout ? (
                        <Row
                            title={workoutsByDate.get(selectedDay.key)!.map((workout) => workout.title || t("app.history.default_title")).join(" + ")}
                            detail={dateText(selectedDay.date, "EEEE d MMMM yyyy")}
                            value={selectedDay.value > 0 ? `${Math.round(selectedDay.value)} ${metric === "volume" ? "kg" : "min"}` : selectedDay.runKm > 0 ? `${selectedDay.runKm.toFixed(1)} km` : `${selectedDay.runMinutes} min`}
                            valueDetail={selectedDay.pace ? formatPace(selectedDay.pace) : undefined}
                            onPress={() => onWorkoutPress(selectedWorkout.id)}
                        />
                    ) : <Text style={[styles.activityHint, { color: colors.secondaryText }]}>{t("app.progress.pick_day")}</Text>}
                </View>
                <View style={styles.activityGrid}>
                    <View style={styles.activityDayLabels}>
                        <View style={styles.activityMonthSpacer} />
                        <Text style={[styles.activityDayLabel, styles.activityMondayLabel, { color: colors.secondaryText }]}>{weekdayLabels[0]}</Text>
                        <Text style={[styles.activityDayLabel, styles.activityWednesdayLabel, { color: colors.secondaryText }]}>{weekdayLabels[1]}</Text>
                        <Text style={[styles.activityDayLabel, styles.activityFridayLabel, { color: colors.secondaryText }]}>{weekdayLabels[2]}</Text>
                    </View>
                    <ScrollView
                        ref={activityMatrixRef}
                        horizontal
                        showsHorizontalScrollIndicator
                        persistentScrollbar
                        style={styles.activityMatrixScroll}
                        contentContainerStyle={styles.activityMatrixContent}
                        onContentSizeChange={() => activityMatrixRef.current?.scrollToEnd({ animated: false })}
                    >
                        <View style={styles.activityWeeks} {...panResponder.panHandlers}>
                            {weeks.map((week, weekIndex) => {
                                const firstVisibleDay = week.find((day) => day.date >= rangeStart && day.date <= rangeEnd);
                                const previousVisibleDay = weeks[weekIndex - 1]?.find(
                                    (day) => day.date >= rangeStart && day.date <= rangeEnd
                                );
                                const monthLabel = firstVisibleDay &&
                                    (!previousVisibleDay || firstVisibleDay.date.getMonth() !== previousVisibleDay.date.getMonth())
                                    ? dateText(firstVisibleDay.date, "MMM")
                                    : "";

                                return (
                                <View key={weekIndex} style={styles.activityWeek}>
                                    <Text style={[styles.activityMonthLabel, { color: colors.secondaryText }]}>
                                        {monthLabel}
                                    </Text>
                                    <View style={styles.activityCells}>
                                        {week.map((day) => {
                                            const dateWorkouts = workoutsByDate.get(day.key) || [];
                                            const workout = dateWorkouts[0];
                                            const isSelectable = day.date >= rangeStart && day.date <= rangeEnd && !!workout;
                                            return (
                                            <Pressable
                                                key={day.key}
                                                accessible
                                                accessibilityLabel={`${day.key}: ${day.value} ${metric === "volume" ? "kg volume" : "minutes"}`}
                                                disabled={!isSelectable}
                                                hitSlop={6}
                                                onHoverIn={() => isSelectable && setSelectedDayKey(day.key)}
                                                onPressIn={() => isSelectable && setSelectedDayKey(day.key)}
                                                style={styles.activityCellWrapper}
                                            >
                                                <View style={[
                                                    styles.activityCell,
                                                    isInRangeDay(day) && day.value > 0 && (day.runMinutes > 0 || day.runKm > 0) && [styles.activityCellMixed, { borderColor: runColor }],
                                                    selectedDayKey === day.key && [styles.activityCellSelected, { borderColor: colors.text }],
                                                    { backgroundColor: isInRangeDay(day) ? getDayColor(day) : colors.secondary },
                                                ]} />
                                            </Pressable>
                                            );
                                        })}
                                    </View>
                                </View>
                                );
                            })}
                        </View>
                    </ScrollView>
                </View>
                <View style={styles.activityLegend}>
                    <Text style={[styles.activityLegendText, { color: colors.secondaryText }]}>{lessLabel}</Text>
                    {[0, 0.25, 0.5, 0.75, 1].map((level) => (
                        <View key={level} style={[styles.activityCell, { backgroundColor: level === 0 ? colors.secondary : getCellColor(level * maxValue) }]} />
                    ))}
                    <Text style={[styles.activityLegendText, { color: colors.secondaryText }]}>{moreLabel}</Text>
                </View>
                <View style={styles.activityLegend}>
                    <Text style={[styles.activityLegendText, { color: colors.secondaryText }]}>{t("app.progress.slower_runs")}</Text>
                    {[0.25, 0.5, 0.75, 1].map((level) => (
                        <View key={level} style={[styles.activityCell, { backgroundColor: shade(runColor, level) }]} />
                    ))}
                    <Text style={[styles.activityLegendText, { color: colors.secondaryText }]}>{t("app.progress.faster_runs")}</Text>
                </View>
            </View>
        </View>
    );
}

/** Every training day of the last year, coloured by volume, time or run pace. */
export function ActivityCalendar({ year }: { year: number }) {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const [workouts, setWorkouts] = useState<WorkoutCalendarProps["workouts"]>([]);

    useEffect(() => {
        let active = true;
        async function load() {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) return;
            const { data, error } = await supabase
                .from("workouts")
                .select("id, start_time, end_time, title, sets(weight_kg, reps, duration_s, distance_km, exercises(name))")
                .eq("user_id", user.id).order("start_time", { ascending: false }).limit(1000);
            if (error) console.error("Error loading activity:", error);
            if (!active) return;
            setWorkouts(withoutRepeatedRuns((data ?? []) as any[]).map((workout: any) => {
                const all: any[] = workout.sets ?? [];
                // Treadmill sets at 0 km (e.g. walking warm-ups) don't count as running.
                const sets = all.filter((set) => !(mentions(set.exercises?.name, TREADMILL_WORDS) && !(Number(set.distance_km) > 0)));
                const runs = sets.filter((set) => isRunName(set.exercises?.name));
                return {
                    id: workout.id,
                    start_time: workout.start_time,
                    title: workout.title,
                    runKm: runs.reduce((sum, set) => sum + (Number(set.distance_km) || 0), 0),
                    runSeconds: runs.reduce((sum, set) => sum + (Number(set.duration_s) || 0), 0),
                    isRun: all.length ? sets.length > 0 && runs.length === sets.length : isRunName(workout.title),
                    volume: all.reduce((sum, set) => sum + (Number(set.weight_kg) || 0) * (Number(set.reps) || 0), 0),
                    durationMinutes: workout.end_time ? Math.max(0, (Date.parse(workout.end_time) - Date.parse(workout.start_time)) / 60000) : 0,
                };
            }));
        }
        load();
        return () => { active = false; };
    }, []);

    if (!workouts.length) return null;
    return (
        <WorkoutCalendar
            workouts={workouts}
            colors={colors}
            onWorkoutPress={(id) => router.push(`/app/workout/${id}` as any)}
            lessLabel={t("app.dashboard.activity.less")}
            moreLabel={t("app.dashboard.activity.more")}
            weekdayLabels={[t("app.dashboard.activity.monday"), t("app.dashboard.activity.wednesday"), t("app.dashboard.activity.friday")]}
            volumeLabel={t("app.dashboard.activity.volume")}
            timeLabel={t("app.dashboard.activity.time")}
            year={year}
        />
    );
}

const styles = StyleSheet.create({
    activityCard: { marginTop: 8 },
    activityGrid: {
        width: "100%",
        flexDirection: "row",
        alignItems: "flex-start",
        justifyContent: "center",
    },
    activityMatrixContent: {
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingRight: 4,
        paddingBottom: 12,
    },
    activityMatrixScroll: {
        flex: 1,
    },
    activityDayLabels: {
        position: "relative",
        width: 28,
        height: 143,
        marginRight: 8,
    },
    activityMonthSpacer: {
        height: 16,
    },
    activitySelection: { minHeight: 82, justifyContent: "center", marginVertical: 6 },
    activityHint: { fontSize: 14, lineHeight: 20 },
    activityDayLabel: {
        position: "absolute",
        left: 0,
        fontSize: 12,
        lineHeight: 12,
    },
    activityMondayLabel: { top: 16 },
    activityWednesdayLabel: { top: 50 },
    activityFridayLabel: { top: 84 },
    activityWeeks: {
        flexDirection: "row",
        gap: 4,
        alignSelf: "center",
    },
    activityWeek: {
        position: "relative",
        width: 13,
        height: 131,
    },
    activityCells: {
        gap: 4,
        marginTop: 16,
    },
    activityMonthLabel: {
        position: "absolute",
        left: 0,
        height: 16,
        width: 40,
        fontSize: 12,
        lineHeight: 14,
        zIndex: 1,
    },
    activityCell: {
        width: 13,
        height: 13,
        borderRadius: 2,
    },
    /** Lifting day that also included a run. */
    activityCellMixed: {
        borderWidth: 2,
    },
    activityCellSelected: {
        borderWidth: 2,
    },
    activityCellWrapper: {
        position: "relative",
        width: 13,
        height: 13,
        alignItems: "center",
        justifyContent: "center",
        overflow: "visible",
    },
    activityLegend: {
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        marginTop: 8,
    },
    activityLegendText: {
        fontSize: 12,
        marginHorizontal: 2,
    },
});
