import { useTranslation } from "react-i18next";
import { StyleSheet, Text, View } from "react-native";
import { describeEdit, mainBarbellLift, prescription, type ChangeLine, type PlanChange, type PlanSession } from "../lib/plan";
import { useThemeColor } from "../lib/theme";
import { KilometreBlocks, LoadedBar, type, useDateText } from "./ui";

/** "5 km at 6:50-7:15/km, about 35 min" or "8 exercises, about 40 min". */
export function useSessionSummary() {
    const { t } = useTranslation();
    return (session: Pick<PlanSession, "details">) => {
        const { distance_km, duration_minutes, pace, exercises } = session.details ?? {};
        const what = distance_km ? `${distance_km} km` : exercises?.length ? t("app.plan.exercises", { count: exercises.length }) : "";
        const paceText = distance_km && pace && pace.length <= 24 ? ` ${t("app.plan.at", { pace })}` : "";
        return [what + paceText, duration_minutes ? t("app.plan.minutes", { count: duration_minutes }) : ""].filter(Boolean).join(", ");
    };
}

/** The full prescription: main lift or distance drawn, then every exercise, then the notes. */
export function SessionPrescription({ session }: { session: PlanSession }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const details = session.details ?? {};
    const lift = mainBarbellLift(details);
    return (
        <View>
            {lift ? (
                <View style={{ marginTop: 14 }}>
                    <Text style={[type.strong, { color: colors.text }]}>{lift.name}</Text>
                    <LoadedBar weight={lift.weight} />
                </View>
            ) : null}
            {details.distance_km ? <KilometreBlocks distance={details.distance_km} /> : null}
            {details.pace ? <Text style={[type.strong, { color: colors.text, marginTop: 10 }]}>{details.pace}</Text> : null}
            {details.exercises?.length ? (
                <View style={{ marginTop: 14 }}>
                    {details.exercises.map((exercise, index) => (
                        <View key={`${exercise.name}-${index}`} style={[styles.exercise, { borderTopColor: colors.border }]}>
                            <View style={styles.exerciseHead}>
                                <Text style={[type.strong, styles.exerciseName, { color: colors.text }]}>{exercise.name}</Text>
                                <Text style={[type.strong, { color: colors.text, fontVariant: ["tabular-nums"] }]}>{prescription(exercise)}</Text>
                            </View>
                            {exercise.load ? <Text style={[type.small, { color: colors.secondaryText }]}>{exercise.load}</Text> : null}
                        </View>
                    ))}
                </View>
            ) : null}
            {([["warmup", details.warmup], ["cooldown", details.cooldown], ["notes", details.notes], ["result", session.completion_notes]] as const).map(([key, value]) => value ? (
                <View key={key} style={{ marginTop: 14 }}>
                    <Text style={[type.strong, { color: colors.text }]}>{t(`app.plan.${key}`)}</Text>
                    <Text style={[type.body, { color: colors.secondaryText }]}>{value}</Text>
                </View>
            ) : null)}
        </View>
    );
}

/** The old and new value of everything a change touches. */
export function ChangeLines({ change }: { change: PlanChange }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const show = (line: ChangeLine, value: string) => {
        if (line.field === "date") return dateText(value, "EEEE d MMMM");
        if (line.field === "distance") return `${value} km`;
        if (line.field === "duration") return `${value} min`;
        if (line.field === "status") return t(`app.plan.status.${value}`);
        return value;
    };
    const lines = describeEdit(change.before, change.after);
    if (!lines.length) return null;
    return (
        <View style={{ marginTop: 10, gap: 10 }}>
            {lines.map((line, index) => (
                <View key={index}>
                    <Text style={[type.small, { color: colors.secondaryText }]}>{line.name ?? t(`app.plan.field.${line.field}`)}</Text>
                    {line.from ? <Text style={[type.body, { color: colors.secondaryText, textDecorationLine: "line-through" }]}>{show(line, line.from)}</Text> : null}
                    <Text style={[type.strong, { color: colors.text }]}>{line.to ? show(line, line.to) : t("app.plan.removed")}</Text>
                </View>
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    exercise: { borderTopWidth: 1, paddingVertical: 10 },
    exerciseHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 16 },
    exerciseName: { flex: 1 },
});
