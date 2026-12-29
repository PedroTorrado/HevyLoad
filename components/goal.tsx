import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Text } from "./text";
import { useHardware } from "../lib/hardware";
import type { GoalStatus, PlanGoal } from "../lib/plan-goals";
import { kindOf, useKindColor, useThemeColor } from "../lib/theme";
import { KilometreBlocks, LoadedBar, type } from "./ui";
import { useGrow } from "./year-graphs";

export function goalName(goal: PlanGoal) {
    return goal.label.replace(" (Barbell)", "");
}

/** The kind of session a target belongs to. */
export const goalMode = (goal: PlanGoal) => goal.kind === "run_time" ? "running" : goal.kind === "lift_rm" ? "weight_training" : "other";

const ICONS: Record<GoalStatus, ComponentProps<typeof Ionicons>["name"] | null> = {
    achieved: "trophy", ahead: "trending-up", on_track: "checkmark-circle", in_progress: "ellipse", behind: "time", no_data: null,
};

/** How much of the way from the starting value to the target is done. Null when that can't be said. */
export function goalPart(goal: PlanGoal): number | null {
    if (goal.status === "achieved") return 1;
    const { baseline, current, target } = goal;
    if (baseline === null || current === null || (goal.direction === "increase" ? baseline >= target : baseline <= target)) return null;
    return Math.min(1, Math.max(0, (current - baseline) / (target - baseline)));
}

/** The way from the starting value to the target, filled as far as it has come. */
export function GoalTrack({ goal, ends = false }: { goal: PlanGoal; ends?: boolean }) {
    const colors = useThemeColor();
    const grown = useGrow();
    const color = useKindColor()(kindOf(goalMode(goal)));
    const part = goalPart(goal);
    const hardware = useHardware();
    if (part === null) return null;
    return (
        <View accessible={false}>
            {hardware ? (
                <View style={styles.lamps}>
                    {Array.from({ length: 24 }, (_, index) => <View key={index} style={[styles.lamp, { backgroundColor: index < Math.max(1, Math.round(part * grown * 24)) ? color : colors.secondary }]} />)}
                </View>
            ) : (
                <View style={[styles.track, { backgroundColor: colors.secondary }]}>
                    <View style={{ width: `${Math.max(3, part * 100 * grown)}%`, height: "100%", borderRadius: 6, backgroundColor: color }} />
                </View>
            )}
            {ends && goal.baseline_text ? (
                <View style={styles.between}>
                    <Text style={[type.small, { color: colors.secondaryText }]}>{goal.baseline_text}</Text>
                    <Text style={[type.small, { color: colors.secondaryText }]}>{goal.target_text}</Text>
                </View>
            ) : null}
        </View>
    );
}

/** "On track" and the value now, or nothing before there is a result. */
export function GoalState({ goal }: { goal: PlanGoal }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const color = ["achieved", "ahead", "on_track"].includes(goal.status) ? colors.success : colors.text;
    const icon = ICONS[goal.status];
    if (!icon) return null;
    // A race has a result, not a value for now.
    const state = goal.kind === "race_time" && goal.status !== "achieved" ? "result" : goal.status;
    return (
        <View accessible accessibilityLabel={t(`app.goals.status.${state}`, { value: goal.current_text })} style={styles.state}>
            <Ionicons name={icon} size={16} color={color} />
            <Text style={[type.small, { color: colors.text, fontWeight: "600" }]}>{t(`app.goals.short.${state}`)}</Text>
            <Text style={[type.small, { color: colors.secondaryText }]}>{goal.current_text}</Text>
        </View>
    );
}

/** The loaded bar or the kilometres of a target. */
export function GoalPicture({ goal }: { goal: PlanGoal }) {
    if (goal.kind === "lift_rm") return <LoadedBar weight={goal.target} />;
    if (goal.kind === "run_time") return <KilometreBlocks distance={parseFloat(goal.label)} seconds={goal.target} />;
    return null;
}

/** A target in full: what it is, how it looks, and how far along it is. */
export function GoalDetail({ goal }: { goal: PlanGoal }) {
    const colors = useThemeColor();
    return (
        <View style={{ marginTop: 18 }}>
            <View style={styles.between}>
                <Text style={[type.heading, { flexShrink: 1, color: colors.text }]}>{goalName(goal)}</Text>
                <Text style={[type.figure, { color: colors.text }]}>{goal.target_text}</Text>
            </View>
            <GoalPicture goal={goal} />
            {goal.status === "no_data" ? null : <View style={{ marginTop: 14, gap: 8 }}><GoalState goal={goal} /><GoalTrack goal={goal} ends /></View>}
        </View>
    );
}

const styles = StyleSheet.create({
    track: { height: 12, borderRadius: 6, overflow: "hidden" },
    lamps: { flexDirection: "row", gap: 3 },
    lamp: { flex: 1, height: 12, borderRadius: 1.5 },
    between: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: 12 },
    state: { flexDirection: "row", alignItems: "center", gap: 6 },
});
