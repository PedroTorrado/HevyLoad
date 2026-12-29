import { Ionicons } from "@expo/vector-icons";
import { loadAsync } from "expo-font";
import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { addDays, parseISO } from "date-fns";
import { DISPLAY, Text } from "../../components/text";
import { Ring, WeekPlan } from "../../components/glance";
import { Board, Button, Choices, KilometreBlocks, Panel, Screen, Section, SessionGlyph, type } from "../../components/ui";
import { MiniBars } from "../../components/year-graphs";
import { getLocalYYYYMMDD } from "../../lib/date-utils";
import { useHardware } from "../../lib/hardware";
import { BUILDS, DONE_MARKS, NUMBER_STYLES, PALETTES, READY_LOOKS, SESSION_COLORS, surpriseLook, type Look } from "../../lib/look";
import { Colors, NUMBERS, useTheme } from "../../lib/theme";

const names = <T extends object>(choices: T) => Object.keys(choices) as (keyof T & string)[];

/** A made-up week and countdown, so every choice can be seen before leaving the page. */
function Sample() {
    const { t } = useTranslation();
    const { colors } = useTheme();
    // Any Monday will do: only the first letters of the days are shown.
    const monday = parseISO("2024-01-01");
    const plan = [["weight_training", "completed"], ["running", "completed"], ["other", "completed"], ["weight_training", "planned"], ["running", "planned"], null, ["other", "planned"]];
    const days = plan.map((item, index) => ({ day: getLocalYYYYMMDD(addDays(monday, index)), items: item ? [{ id: String(index), mode: item[0], status: item[1] }] : [] }));
    const bars = [[3, 2, 1], [4, 2, 0], [2, 3, 2], [4, 3, 1], [5, 2, 2], [3, 4, 1], [5, 3, 2]];
    return (
        <View accessible accessibilityRole="image" accessibilityLabel={t("app.look.preview")}>
            <View importantForAccessibility="no-hide-descendants" aria-hidden>
                <View style={styles.sampleTop}>
                    <Ring part={0.7} size={116} color={colors.shape} summary="">
                        <Text style={[styles.count, { color: colors.text }]}>12</Text>
                        <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.goals.days", { count: 12 })}</Text>
                    </Ring>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={[styles.big, { color: colors.text }]}>142.5 kg</Text>
                        <View style={{ marginTop: 8 }}><MiniBars parts={bars.map(([other, run, mixed]) => [{ value: other, color: colors.tint }, { value: run, color: colors.run }, { value: mixed, color: colors.mixed }])} /></View>
                    </View>
                </View>
                <WeekPlan days={days} today={days[3].day} describe={() => ""} />
                <View style={{ marginTop: 14 }}><KilometreBlocks distance={5} /></View>
            </View>
        </View>
    );
}

/** A whole look as a little device: its screen, its three colours and its background. */
function ReadyLook({ ready, scheme }: { ready: Look; scheme: "light" | "dark" }) {
    const own = { ...Colors[scheme], ...PALETTES[ready.palette][scheme], ...SESSION_COLORS[ready.sessions][scheme] };
    const keys = ready.build === "hardware", display = ready.numbers === "display";
    return (
        <View style={[styles.device, { backgroundColor: own.background, borderColor: own.rule, borderRadius: keys ? 8 : 18 }]}>
            <Text style={{ fontFamily: NUMBER_STYLES[ready.numbers].family, fontSize: 26, lineHeight: 34, textAlign: "center", borderRadius: 4, color: display ? DISPLAY.lit : own.text, backgroundColor: display ? DISPLAY.back : "transparent" }}>125</Text>
            <View style={styles.deviceKeys}>
                {[own.tint, own.run, own.mixed].map((color) => <View key={color} style={{ flex: 1, height: 14, borderRadius: keys ? 3 : 7, backgroundColor: color, boxShadow: keys ? `0 2px 0 ${scheme === "dark" ? "#000000" : own.control}` : undefined }} />)}
            </View>
        </View>
    );
}

/** Pictures to choose from, each with its name underneath. */
function Pictures<T extends string>({ options, value, onChange, label, draw }: { options: T[]; value: T | undefined; onChange: (value: T) => void; label: (value: T) => string; draw: (value: T) => ReactNode }) {
    const { colors } = useTheme();
    const hardware = useHardware();
    return (
        <View accessibilityRole="radiogroup" style={styles.pictures}>
            {options.map((option) => {
                const chosen = option === value;
                return (
                    <Pressable key={option} accessibilityRole="radio" accessibilityLabel={label(option)} aria-checked={chosen} onPress={() => onChange(option)} style={({ pressed }) => [styles.picture, [2, 4].includes(options.length) && styles.half, { backgroundColor: colors.surface, borderColor: chosen ? colors.shape : colors.border, opacity: pressed && !hardware ? 0.7 : 1 }, hardware && { ...hardware.key(pressed || chosen), borderWidth: 2, ...(chosen && { borderColor: colors.shape }) }]}>
                        <View style={styles.drawing}>{draw(option)}</View>
                        <Text numberOfLines={1} style={[type.small, { color: chosen ? colors.text : colors.secondaryText, fontWeight: chosen ? "700" : "400" }]}>{label(option)}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

export default function LookPage() {
    const { t } = useTranslation();
    const { colors, isDark, themeMode, setThemeMode, look, changeLook } = useTheme();
    const scheme = isDark ? "dark" : "light";
    const ready = names(READY_LOOKS).find((name) => names(look).every((part) => look[part] === READY_LOOKS[name][part]));

    // Every number style is drawn here, so all of them are needed.
    useEffect(() => {
        loadAsync(Object.fromEntries(Object.values(NUMBER_STYLES).map(({ family, file }) => [family, file]))).catch((error) => console.error("Error loading the number styles:", error));
    }, []);

    return (
        <Screen title={t("app.look.title")} wide back>
            <Board>
                <Panel boxed>
                    <Sample />
                    <View style={styles.actions}>
                        <Button label={t("app.look.surprise")} onPress={() => changeLook(surpriseLook(look))} />
                    </View>
                </Panel>
                <Section title={t("app.look.ready")}>
                    <Pictures
                        options={names(READY_LOOKS)}
                        value={ready}
                        onChange={(name) => changeLook(READY_LOOKS[name])}
                        label={(name) => t(`app.look.ready_looks.${name}`)}
                        draw={(name) => <ReadyLook ready={READY_LOOKS[name]} scheme={scheme} />}
                    />
                </Section>
                <Section column="right" title={t("app.look.build")}>
                    <Choices value={look.build} onChange={(build) => changeLook({ build })} options={names(BUILDS).map((value) => ({ value, label: t(`app.look.builds.${value}`) }))} />
                </Section>
                <Section column="right" title={t("app.look.palette")}>
                    <Pictures
                        options={names(PALETTES)}
                        value={look.palette}
                        onChange={(palette) => changeLook({ palette })}
                        label={(name) => t(`app.look.palettes.${name}`)}
                        draw={(name) => {
                            const own = { ...Colors[scheme], ...PALETTES[name][scheme] };
                            return (
                                <View style={[styles.swatch, { backgroundColor: own.background, borderColor: own.rule }]}>
                                    <Text style={{ fontFamily: NUMBERS, fontSize: 24, lineHeight: 28, color: own.text }}>10</Text>
                                    <View style={{ width: 26, height: 5, borderRadius: 3, backgroundColor: own.shape }} />
                                </View>
                            );
                        }}
                    />
                </Section>
                <Section title={t("app.look.sessions")}>
                    <Pictures
                        options={names(SESSION_COLORS)}
                        value={look.sessions}
                        onChange={(sessions) => changeLook({ sessions })}
                        label={(name) => t(`app.look.session_sets.${name}`)}
                        draw={(name) => {
                            const own = SESSION_COLORS[name][scheme];
                            return <View style={styles.marks}><SessionGlyph mode="weight_training" color={own.tint} /><SessionGlyph mode="running" color={own.run} /><SessionGlyph mode="other" color={own.mixed} /></View>;
                        }}
                    />
                    <View style={styles.legend}>
                        {([["other", colors.tint], ["run", colors.run], ["mixed", colors.mixed]] as const).map(([kind, color]) => (
                            <View key={kind} style={styles.legendItem}>
                                <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color }} />
                                <Text style={[type.small, { color: colors.text }]}>{t(`app.look.kinds.${kind}`)}</Text>
                            </View>
                        ))}
                    </View>
                </Section>
                <Section column="right" title={t("app.look.numbers")}>
                    <Pictures
                        options={names(NUMBER_STYLES)}
                        value={look.numbers}
                        onChange={(numbers) => changeLook({ numbers })}
                        label={(name) => t(`app.look.number_styles.${name}`)}
                        draw={(name) => <Text style={{ fontFamily: NUMBER_STYLES[name].family, fontSize: 38, lineHeight: 46, color: colors.text }}>125</Text>}
                    />
                </Section>
                <Section title={t("app.look.done")}>
                    <Pictures
                        options={names(DONE_MARKS)}
                        value={look.done}
                        onChange={(done) => changeLook({ done })}
                        label={(name) => t(`app.look.done_marks.${name}`)}
                        draw={(name) => <View style={[styles.done, { backgroundColor: colors.success }]}><Ionicons name={DONE_MARKS[name]} size={21} color={colors.onColor} /></View>}
                    />
                </Section>
                <Section column="right" title={t("app.look.mode")}>
                    <Choices value={themeMode} onChange={setThemeMode} options={(["auto", "light", "dark"] as const).map((value) => ({ value, label: t(`app.profile.theme_${value}`) }))} />
                </Section>
            </Board>
            <Text style={[type.small, { color: colors.secondaryText, marginTop: 24 }]}>{t("app.look.hint")}</Text>
        </Screen>
    );
}

const styles = StyleSheet.create({
    sampleTop: { flexDirection: "row", alignItems: "center", gap: 20, marginBottom: 16 },
    count: { fontFamily: NUMBERS, fontSize: 50, lineHeight: 50 },
    big: { fontFamily: NUMBERS, fontSize: 46, lineHeight: 54 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 20 },
    pictures: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 8 },
    picture: { flexGrow: 1, flexBasis: 92, maxWidth: 180, minHeight: 92, alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 12, paddingHorizontal: 6, borderRadius: 14, borderWidth: 2 },
    half: { flexBasis: "40%", maxWidth: "none" as any },
    device: { width: 118, borderWidth: 1.5, padding: 9, gap: 8 },
    deviceKeys: { flexDirection: "row", gap: 5 },
    drawing: { minHeight: 52, alignItems: "center", justifyContent: "center" },
    swatch: { width: 52, height: 52, borderRadius: 26, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
    marks: { flexDirection: "row", alignItems: "center", gap: 8 },
    done: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
    legend: { flexDirection: "row", flexWrap: "wrap", columnGap: 18, rowGap: 4, marginTop: 12 },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 7 },
});
