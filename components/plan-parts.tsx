import { Ionicons } from "@expo/vector-icons";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./text";
import { betterLoad, guideLoad, repsInReserve, shareOfMax } from "../lib/effort";
import { liftGoals, liftName, type PlanGoal } from "../lib/plan-goals";
import { describeEdit, mainBarbellLift, prescription, type ChangeLine, type PlanChange, type PlanSession } from "../lib/plan";
import { KINDS, useKindColor, useThemeColor, type Kind } from "../lib/theme";
import { Button, KilometreBlocks, LoadedBar, TextLink, type, useDateText } from "./ui";
import { goalName } from "./goal";
import { GarminSend, StepList } from "./run-steps";
import { hoursText } from "../lib/year-stats";

/** Text that starts at three lines, with the rest one tap away. */
export function LongText({ text, strong = false, full = false }: { text: string; strong?: boolean; full?: boolean }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const [all, setAll] = useState(false);
    const long = !full && (text.length > 150 || text.split("\n").length > 3);
    return (
        <View>
            <Text numberOfLines={long && !all ? 3 : undefined} style={[type.body, { color: strong ? colors.text : colors.secondaryText }]}>{text}</Text>
            {long ? <TextLink label={t(all ? "app.plan.less" : "app.plan.more")} onPress={() => setAll(!all)} /> : null}
        </View>
    );
}

/** A change that was made to the plan. Undoing it changes the plan again, so that asks first. Without `onUndo` it only shows the change. */
export function MadeChange({ busy, onUndo, ruled = false, children }: { busy: boolean; onUndo?: () => void; ruled?: boolean; children: ReactNode }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const [asking, setAsking] = useState(false);
    return (
        <View style={[styles.made, ruled && { borderTopWidth: 1, borderTopColor: colors.border }]}>
            <View style={styles.madeRow}>
                {children}
                {onUndo && !asking ? <TextLink label={t("app.plan.undo")} onPress={() => setAsking(true)} /> : null}
            </View>
            {onUndo && asking ? (
                <View style={{ marginTop: 10 }}>
                    <Text accessibilityRole="alert" style={[type.strong, { color: colors.text }]}>{t("app.plan.undo_ask")}</Text>
                    <View style={styles.madeActions}>
                        <Button label={t("app.plan.undo_yes")} disabled={busy} onPress={onUndo} />
                        <Button label={t("app.plan.undo_no")} kind="quiet" disabled={busy} onPress={() => setAsking(false)} />
                    </View>
                </View>
            ) : null}
        </View>
    );
}

export interface PlanWeekBar { week: number; parts: Record<Kind, number>; test: boolean; waiting: boolean }

/** The whole plan, one bar a week: strength at the bottom, then running, then mixed. A flag marks a week with a test, a coloured column a week with a suggestion waiting. */
export function PlanBars({ weeks, current, selected, onSelect, describe }: { weeks: PlanWeekBar[]; current: number; selected: number; onSelect: (week: number) => void; describe: (week: PlanWeekBar) => string }) {
    const colors = useThemeColor();
    const color = useKindColor();
    const most = Math.max(...weeks.map((week) => KINDS.reduce((sum, kind) => sum + week.parts[kind], 0)), 1);
    return (
        <View style={styles.bars}>
            {weeks.map((week) => (
                <Pressable key={week.week} accessibilityRole="button" accessibilityLabel={describe(week)} accessibilityState={{ selected: week.week === selected }} onPress={() => onSelect(week.week)} style={[styles.bar, week.waiting && { backgroundColor: colors.suggestion }]}>
                    {week.test ? <Ionicons name="flag" size={11} color={week.week === selected ? colors.text : colors.secondaryText} style={{ marginBottom: 3 }} /> : null}
                    <View style={{ width: "100%", maxWidth: 30, gap: 1, opacity: week.week === selected ? 1 : 0.45 }}>
                        {[...KINDS].reverse().map((kind) => week.parts[kind] > 0 ? <View key={kind} style={{ height: Math.max(3, (week.parts[kind] / most) * 104), borderRadius: 3, backgroundColor: color(kind) }} /> : null)}
                    </View>
                    <Text numberOfLines={1} style={[styles.barName, { color: week.week === current ? colors.text : colors.secondaryText, fontWeight: week.week === current ? "700" : "400" }]}>{week.week === current || ((week.week === 1 || week.week % 5 === 0) && Math.abs(week.week - current) > 1) ? week.week : " "}</Text>
                </Pressable>
            ))}
        </View>
    );
}

/** "5 km at 6:50-7:15/km, about 35 min" or "8 exercises, about 40 min". Above a full prescription, which has the pace, `withPace` is false. */
export function useSessionSummary() {
    const { t } = useTranslation();
    return (session: Pick<PlanSession, "details">, withPace = true) => {
        const { distance_km, duration_minutes, pace, exercises } = session.details ?? {};
        const what = distance_km ? `${distance_km} km` : exercises?.length ? t("app.plan.exercises", { count: exercises.length }) : "";
        const paceText = withPace && distance_km && pace && pace.length <= 24 ? ` ${t("app.plan.at", { pace })}` : "";
        return [what + paceText, duration_minutes ? t("app.plan.minutes", { count: duration_minutes }) : ""].filter(Boolean).join(", ");
    };
}

/** The effort to aim for: RPE, and the reps that leaves in reserve on a lift. */
function Effort({ exercise, lifting }: { exercise: { reps?: string; rpe?: number }; lifting: boolean }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    if (!exercise.rpe) return null;
    const left = lifting ? repsInReserve(exercise) : null;
    return (
        <View accessible accessibilityLabel={left ? t("app.plan.effort", { rpe: exercise.rpe, reps: left }) : `RPE ${exercise.rpe}`} style={styles.effort}>
            <Text style={[type.strong, { color: colors.text, fontVariant: ["tabular-nums"] }]}>{`RPE ${exercise.rpe}`}</Text>
            {left ? <Text style={[type.small, { color: colors.secondaryText, fontVariant: ["tabular-nums"] }]}>{`RIR ${left}`}</Text> : null}
        </View>
    );
}

/** What a workout's lift is building towards, and how close it is now. */
function LiftGoal({ goal }: { goal: PlanGoal }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const now = Math.floor((goal.max_kg ?? 0) * (shareOfMax(goal.reps ?? 1) ?? 0));
    return (
        <View accessible style={styles.goal}>
            <Ionicons name="flag" size={18} color={colors.text} />
            <View style={{ flex: 1 }}>
                <Text style={[type.strong, { color: colors.text }]}>{goalName(goal)}</Text>
                <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.plan.goal_now", { weight: now })}</Text>
            </View>
            <View style={{ alignItems: "flex-end" }}>
                <Text style={[type.strong, { color: colors.text, fontVariant: ["tabular-nums"] }]}>{goal.target_text}</Text>
                <Text style={[type.small, { color: colors.secondaryText }]}>{dateText(goal.target_date, "d MMM")}</Text>
            </View>
        </View>
    );
}

/** The prescription: main lift or distance drawn, then every exercise, then the notes. `full` leaves nothing folded away.
 *  With `goals`, it also shows what each lift is building towards, and says when a weight coming up doesn't fit the lifter's own sets. */
export function SessionPrescription({ session, full = false, goals = [] }: { session: PlanSession; full?: boolean; goals?: PlanGoal[] }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const [around, setAround] = useState(false);
    const details = session.details ?? {};
    const lifting = session.mode === "weight_training";
    const lift = mainBarbellLift(details);
    const towards = lifting ? liftGoals(goals, details.exercises, session.date) : [];
    // Later weeks count on getting stronger, so only the next two weeks are compared with the max now.
    const soon = session.status === "planned" && differenceInCalendarDays(parseISO(session.date), new Date()) <= 14;
    const pacedSteps = details.run_steps?.some((step) => (step.type === "repeat" ? step.steps : [step]).some((part) => part.pace_s_per_km));
    return (
        <View>
            {towards.map((goal) => <LiftGoal key={goal.id} goal={goal} />)}
            {lift ? (
                <View style={{ marginTop: 14 }}>
                    <View style={styles.exerciseHead}>
                        <Text style={[type.strong, styles.exerciseName, { color: colors.text }]}>{lift.name}</Text>
                        <Effort exercise={lift.exercise} lifting={lifting} />
                    </View>
                    <LoadedBar weight={lift.weight} />
                </View>
            ) : null}
            {details.distance_km ? <KilometreBlocks distance={details.distance_km} /> : null}
            {details.pace && !pacedSteps ? <Text style={[type.strong, { color: colors.text, marginTop: 10 }]}>{details.pace}</Text> : null}
            {details.run_steps ? <StepList steps={details.run_steps} /> : null}
            <GarminSend session={session} />
            {details.exercises?.length ? (
                <View style={{ marginTop: 14 }}>
                    {details.exercises.map((exercise, index) => {
                        const load = guideLoad(exercise);
                        const goal = soon && towards.find((item) => item.exercise === liftName(exercise.name));
                        const better = goal && goal.max_kg ? betterLoad(exercise, goal.max_kg) : null;
                        return <View key={`${exercise.name}-${index}`} style={[styles.exercise, { borderTopColor: colors.border }]}>
                            <View style={styles.exerciseHead}>
                                <Text style={[type.strong, styles.exerciseName, { color: colors.text }]}>{exercise.name}</Text>
                                <Text style={[type.strong, { color: colors.text, fontVariant: ["tabular-nums"] }]}>{prescription(exercise)}</Text>
                            </View>
                            {load.text || exercise.rpe ? (
                                <View style={styles.exerciseHead}>
                                    <Text style={[type.small, styles.exerciseName, { color: colors.secondaryText }]}>{lifting && load.isGuide ? t("app.plan.guide", { load: load.text }) : load.text}</Text>
                                    <Effort exercise={exercise} lifting={lifting} />
                                </View>
                            ) : null}
                            {better ? <Text style={[type.small, { color: colors.text, fontWeight: "600" }]}>{t("app.plan.better", { weight: better })}</Text> : null}
                        </View>;
                    })}
                </View>
            ) : null}
            {([["notes", details.notes], ["result", session.completion_notes]] as const).map(([key, value]) => value ? (
                <View key={key} style={{ marginTop: 14 }}>
                    <Text style={[type.strong, { color: colors.text }]}>{t(`app.plan.${key}`)}</Text>
                    <LongText text={value} full={full} />
                </View>
            ) : null)}
            {details.warmup || details.cooldown ? (
                <View style={{ marginTop: full ? 14 : 10 }}>
                    {full ? null : <Pressable accessibilityRole="button" accessibilityState={{ expanded: around }} onPress={() => setAround(!around)} style={({ pressed }) => [styles.around, { opacity: pressed ? 0.6 : 1 }]}>
                        <Text style={[type.strong, { color: colors.text }]}>{t("app.plan.around")}</Text>
                        <Ionicons name={around ? "chevron-up" : "chevron-down"} size={16} color={colors.secondaryText} />
                    </Pressable>}
                    {around || full ? ([["warmup", details.warmup], ["cooldown", details.cooldown]] as const).map(([key, value]) => value ? (
                        <View key={key} style={{ marginBottom: 10 }}>
                            <Text style={[full ? type.strong : type.small, { color: colors.text, fontWeight: "600" }]}>{t(`app.plan.${key}`)}</Text>
                            <Text style={[type.body, { color: colors.secondaryText }]}>{value}</Text>
                        </View>
                    ) : null) : null}
                </View>
            ) : null}
        </View>
    );
}

/** What a change does: distances and times as two bars, the rest as the old value next to the new one. */
export function ChangeLines({ change }: { change: PlanChange }) {
    const { t, i18n } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const show = (line: ChangeLine, value: string) => {
        if (line.field === "date") return dateText(value, "EEE d MMM");
        if (line.field === "distance") return `${value} km`;
        if (line.field === "duration") return hoursText(Number(value));
        if (line.field === "status") return t(`app.plan.status.${value}`);
        return value;
    };
    function renderLine(line: ChangeLine) {
        const { from, to } = line;
        if (to && ["notes", "warmup", "cooldown"].includes(line.field)) return <LongText text={to} strong />;
        const sizes = [Number(from), Number(to)];
        if (from && to && (line.field === "distance" || line.field === "duration") && sizes.every((size) => size > 0)) {
            return [from, to].map((value, index) => (
                <View key={index} style={styles.compare}>
                    <View style={{ flex: 1 }}><View style={{ width: `${(sizes[index] / Math.max(...sizes)) * 100}%`, height: 12, borderRadius: 6, backgroundColor: index ? colors.shape : colors.control }} /></View>
                    <Text style={[index ? type.strong : type.body, styles.compareValue, { color: index ? colors.text : colors.secondaryText }]}>{show(line, value)}</Text>
                </View>
            ));
        }
        return (
            <View style={styles.swap}>
                {from ? <Text style={[type.body, { flexShrink: 1, color: colors.secondaryText, textDecorationLine: "line-through" }]}>{show(line, from)}</Text> : null}
                {from ? <Ionicons name="arrow-forward" size={15} color={colors.secondaryText} /> : null}
                <Text style={[type.strong, { flexShrink: 1, color: colors.text }]}>{to ? show(line, to) : t("app.plan.removed")}</Text>
            </View>
        );
    }
    const lines = describeEdit(change.before, change.after, i18n.language);
    if (!lines.length) return null;
    return (
        <View style={{ marginTop: 14, gap: 12 }}>
            {lines.map((line, index) => (
                <View key={index}>
                    <Text style={[type.small, { color: colors.secondaryText }]}>{line.name ?? t(`app.plan.field.${line.field}`)}</Text>
                    {renderLine(line)}
                </View>
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    made: { paddingVertical: 12 },
    madeRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    madeActions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 10 },
    bars: { flexDirection: "row", alignItems: "flex-end", gap: 3, marginTop: 10 },
    bar: { flex: 1, minWidth: 0, height: 146, borderRadius: 4, alignItems: "center", justifyContent: "flex-end" },
    barName: { fontSize: 12, lineHeight: 16, height: 16, marginTop: 5, overflow: "visible", minWidth: 18, textAlign: "center" },
    around: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40 },
    compare: { flexDirection: "row", alignItems: "center", gap: 12 },
    compareValue: { width: 72, textAlign: "right" },
    swap: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8 },
    goal: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 12 },
    exercise: { borderTopWidth: 1, paddingVertical: 10 },
    exerciseHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 16 },
    exerciseName: { flex: 1 },
    effort: { flexDirection: "row", alignItems: "baseline", gap: 8 },
});
