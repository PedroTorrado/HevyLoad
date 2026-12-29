import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Text } from "./text";
import type { Stat } from "../lib/health-stats";
import { compareWithUsual, measureOf, recentRange, usual, type HealthDay, type Measure, type Recovery } from "../lib/recovery";
import { useHardware } from "../lib/hardware";
import { useThemeColor } from "../lib/theme";
import { Gauge } from "./glance";
import { type } from "./ui";

/** "10 h 53", "43 bpm" or "12,400". */
export function useStatText() {
    const { i18n } = useTranslation();
    return (stat: Stat, value: number) => {
        if (stat === "sleep") {
            const minutes = Math.round(value * 60);
            return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
        }
        const number = value.toLocaleString(i18n.language, { maximumFractionDigits: stat === "vo2max" || stat === "breaths" ? 1 : 0 });
        return stat === "resting_hr" ? `${number} bpm` : stat === "active_minutes" ? `${number} min` : stat === "active_kcal" ? `${number} kcal` : number;
    };
}

export const STATE_ICONS = { usual: "checkmark-circle", learning: "hourglass", watch: "alert-circle", easier: "bed" } as const;

/** What each measure is about, which gives its colour, and its picture. */
export const MEASURES = {
    sleep: { about: "sleep", icon: "moon" },
    breaths: { about: "sleep", icon: "cloudy-night" },
    resting_hr: { about: "heart", icon: "heart" },
    stress: { about: "heart", icon: "pulse" },
    vo2max: { about: "heart", icon: "fitness" },
    battery: { about: "energy", icon: "battery-charging" },
    steps: { about: "energy", icon: "footsteps" },
    active_minutes: { about: "energy", icon: "stopwatch" },
    active_kcal: { about: "energy", icon: "flame" },
} as const satisfies Record<Stat, { about: "sleep" | "heart" | "energy"; icon: ComponentProps<typeof Ionicons>["name"] }>;

/** The picture of a measure on its own colour. */
export function MeasureBadge({ stat, size = 30 }: { stat: Stat; size?: number }) {
    const colors = useThemeColor();
    const hardware = useHardware();
    return (
        <View accessible={false} style={[{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: colors[MEASURES[stat].about] }, hardware?.pad]}>
            <Ionicons name={MEASURES[stat].icon} size={size * 0.56} color={colors.onColor} />
        </View>
    );
}

/** Whether there is a usual value to compare any of the dials with. */
export const hasUsual = (days: HealthDay[], recovery: Recovery) => (["sleep", "resting_hr", "battery"] as const).some((measure) => measureOf(recovery.day, measure) !== null && usual(days, measure, recovery.day.day) !== null);

/** Sleep, resting heart rate and Body Battery as dials, each with a notch at what is usual. */
export function RecoveryGauges({ days, recovery }: { days: HealthDay[]; recovery: Recovery }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const say = useStatText();
    const gauges = (["sleep", "resting_hr", "battery"] as const).flatMap((measure) => {
        const value = measureOf(recovery.day, measure);
        if (value === null) return [];
        const range = recentRange(days, measure, recovery.day.day);
        const [low, high] = measure === "sleep" ? [0, 10] : measure === "battery" ? [0, 100] : [range.low - 5, range.high + 5];
        return [{ measure, value, normal: usual(days, measure, recovery.day.day), low, high }];
    });
    if (!gauges.length) return null;
    return (
        <View style={styles.gauges}>
            {gauges.map((item) => (
                <Gauge
                    key={item.measure}
                    value={item.value}
                    low={item.low}
                    high={item.high}
                    usual={item.normal}
                    color={colors[MEASURES[item.measure].about]}
                    icon={MEASURES[item.measure].icon}
                    text={say(item.measure, item.value)}
                    label={t(`app.recovery.short.${item.measure}`)}
                    summary={`${t(`app.recovery.stat.${item.measure}`)}: ${say(item.measure, item.value)}${item.normal === null ? "" : `. ${t("app.recovery.usual", { value: say(item.measure, item.normal) })}`}`}
                />
            ))}
        </View>
    );
}

/** One of today's numbers, where it falls between the lowest and highest of the last four weeks, and what that means. */
export function MeasureToday({ days, day, measure }: { days: HealthDay[]; day: HealthDay; measure: Measure }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const say = useStatText();
    const value = measureOf(day, measure);
    if (value === null) return null;
    const normal = usual(days, measure, day.day);
    const { low, high } = recentRange(days, measure, day.day);
    const place = (number: number) => `${((number - low) / (high - low)) * 100}%` as const;
    return (
        <View style={[styles.measure, { borderTopColor: colors.border }]}>
            <View style={styles.head}>
                <Text style={[type.strong, { flexShrink: 1, color: colors.text }]}>{t(`app.recovery.stat.${measure}`)}</Text>
                <Text style={[type.figure, { color: colors.text }]}>{say(measure, value)}</Text>
            </View>
            {normal !== null && high > low ? (
                <View accessible accessibilityLabel={t("app.recovery.usual", { value: say(measure, normal) })}>
                    <View style={styles.strip}>
                        <View style={[styles.track, { backgroundColor: colors.border }]} />
                        <View style={[styles.usual, { left: place(normal), backgroundColor: colors.text }]} />
                        <View style={[styles.today, { left: place(value), backgroundColor: colors[MEASURES[measure].about], borderColor: colors.background }]} />
                    </View>
                    <View style={styles.head}>
                        <Text style={[type.small, { color: colors.secondaryText }]}>{say(measure, low)}</Text>
                        <Text style={[type.small, { color: colors.text, fontWeight: "600" }]}>{t("app.recovery.usual", { value: say(measure, normal) })}</Text>
                        <Text style={[type.small, { color: colors.secondaryText }]}>{say(measure, high)}</Text>
                    </View>
                </View>
            ) : null}
            {normal !== null ? <Text style={[type.body, { color: colors.text, marginTop: 6 }]}>{t(`app.recovery.meaning.${measure}.${compareWithUsual(measure, value, normal)}`)}</Text> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    gauges: { flexDirection: "row", justifyContent: "space-around", gap: 8, marginTop: 18, marginBottom: 8 },
    measure: { borderTopWidth: 1, paddingVertical: 16 },
    head: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 },
    // Room at both ends, so the dot stays inside.
    strip: { height: 28, marginHorizontal: 9, justifyContent: "center" },
    track: { position: "absolute", left: -9, right: -9, height: 6, borderRadius: 3 },
    usual: { position: "absolute", width: 3, height: 18, marginLeft: -1.5, borderRadius: 1.5 },
    today: { position: "absolute", width: 18, height: 18, marginLeft: -9, borderRadius: 9, borderWidth: 2 },
});
