import { useTranslation } from "react-i18next";
import { StyleSheet, Text, View } from "react-native";
import { type PlanGoal } from "../lib/plan-goals";
import { useThemeColor } from "../lib/theme";
import { KilometreBlocks, LoadedBar, type } from "./ui";

export function goalName(goal: PlanGoal) {
    return goal.label.replace(" (Barbell)", "");
}

/** A target with its loaded bar or kilometres, and how it is going once there is a result. */
export function GoalDetail({ goal }: { goal: PlanGoal }) {
    const { t } = useTranslation();
    const colors = useThemeColor();

    const dot = goal.status === "behind" ? "#FF9500" : ["achieved", "ahead", "on_track"].includes(goal.status) ? colors.success : null;
    return (
        <View style={styles.goal}>
            <View style={styles.heading}>
                <Text style={[type.heading, { color: colors.text }]}>{goalName(goal)}</Text>
                <Text style={[type.figure, { color: colors.text }]}>{goal.target_text}</Text>
            </View>
            {goal.kind === "lift_rm" ? <LoadedBar weight={goal.target} /> : null}
            {goal.kind === "run_time" ? <KilometreBlocks distance={parseFloat(goal.label)} seconds={goal.target} /> : null}
            {goal.status !== "no_data" ? (
                <View style={styles.state}>
                    {dot ? <View style={[styles.dot, { backgroundColor: dot }]} /> : null}
                    <Text style={[styles.stateText, { color: colors.text }]}>{t(`app.goals.status.${goal.status}`, { value: goal.current_text })}</Text>
                </View>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    goal: { marginTop: 18 },
    heading: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: 12 },
    state: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 },
    dot: { width: 8, height: 8, borderRadius: 4 },
    stateText: { flex: 1, fontSize: 15, lineHeight: 21 },
});
