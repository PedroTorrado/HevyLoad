import { Ionicons } from "@expo/vector-icons";
import { format, parseISO } from "date-fns";
import { enUS, pt as ptLocale } from "date-fns/locale";
import { useRouter } from "expo-router";
import type { ComponentProps, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatSeconds } from "../lib/plan-goals";
import { BAR_WEIGHT_KG, platesPerSide } from "../lib/plates";
import { usePreferences } from "../lib/preferences";
import { useThemeColor } from "../lib/theme";

/** Formats an ISO date (yyyy-MM-dd or full timestamp) in the app's language. */
export function useDateText() {
    const { i18n } = useTranslation();
    const locale = i18n.language?.startsWith("pt") ? ptLocale : enUS;
    return (date: string | Date, pattern: string) => format(typeof date === "string" ? parseISO(date) : date, pattern, { locale });
}

/** Phones get tighter spacing, and the menu at the bottom, within reach of the thumb. */
export const useIsPhone = () => useWindowDimensions().width < 768;

/** Page frame: a large title that scrolls with the content. Tab pages leave out `back`. */
export function Screen({ title, back = false, action, children }: { title: string; back?: boolean; action?: ReactNode; children: ReactNode }) {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const colors = useThemeColor();
    const { t } = useTranslation();
    const phone = useIsPhone();
    return (
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={[styles.screen, { paddingTop: insets.top + (phone ? 12 : 24) }]}>
            <View style={styles.titleRow}>
                {back ? (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("app.nav.back")}
                        onPress={() => router.canGoBack() ? router.back() : router.replace("/app/dashboard")}
                        style={styles.back}
                    >
                        <Ionicons name="chevron-back" size={26} color={colors.text} />
                    </Pressable>
                ) : null}
                <Text accessibilityRole="header" style={[styles.title, phone && styles.titlePhone, { color: colors.text }]}>{title}</Text>
                {action}
            </View>
            {children}
        </ScrollView>
    );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
    const colors = useThemeColor();
    const phone = useIsPhone();
    return (
        <View style={[styles.section, phone && styles.sectionPhone]}>
            <View style={styles.sectionHead}>
                <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>{title}</Text>
                {action}
            </View>
            {children}
        </View>
    );
}

export function Button({ label, onPress, kind = "primary", disabled = false }: { label: string; onPress: () => void; kind?: "primary" | "quiet" | "danger"; disabled?: boolean }) {
    const colors = useThemeColor();
    const color = kind === "primary" ? colors.background : kind === "danger" ? colors.error : colors.text;
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => [
                styles.button,
                { borderColor: kind === "primary" ? colors.text : colors.control, backgroundColor: kind === "primary" ? colors.text : "transparent", opacity: disabled ? 0.45 : pressed ? 0.7 : 1 },
            ]}
        >
            <Text style={[styles.buttonText, { color }]}>{label}</Text>
        </Pressable>
    );
}

export function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
    const colors = useThemeColor();
    return (
        <Pressable accessibilityRole="button" onPress={onPress} hitSlop={8} style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}>
            <Text style={[styles.linkText, { color: colors.tint }]}>{label}</Text>
        </Pressable>
    );
}

/** Three small marks: upright plates for strength, leaning strides for runs, one of each for mixed work. */
export function SessionGlyph({ mode, color }: { mode: string; color: string }) {
    const lean = (index: number) => mode === "running" || (mode !== "weight_training" && index === 2);
    return (
        <View style={styles.glyph} accessible={false}>
            {[18, 14, 9].map((height, index) => (
                <View key={height} style={{ width: 5, height: lean(index) ? 14 : height, borderRadius: 1.5, backgroundColor: color, transform: lean(index) ? [{ skewX: "-18deg" }] : [] }} />
            ))}
        </View>
    );
}

/** One end of the bar, loaded with the plates to put on each side. */
export function LoadedBar({ weight, caption = true }: { weight: number; caption?: boolean }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const { plateType } = usePreferences();
    const plates = platesPerSide(weight, plateType);
    const perSide = plates.map((plate) => plate.weight).join(" + ");
    return (
        <View>
            <View style={styles.bar} accessible={false}>
                <View style={[styles.barShaft, { backgroundColor: colors.secondaryText }]} />
                <View style={[styles.barCollar, { backgroundColor: colors.secondaryText }]} />
                {plates.map((plate, index) => (
                    <View key={index} style={[styles.plate, { height: plate.height, width: plate.width, backgroundColor: plate.color }]} />
                ))}
                <View style={[styles.barSleeve, { backgroundColor: colors.secondaryText }]} />
            </View>
            {caption && perSide ? <Text style={[styles.caption, { color: colors.secondaryText }]}>{t("app.goals.per_side", { plates: perSide, bar: BAR_WEIGHT_KG })}</Text> : null}
        </View>
    );
}

/** A run laid out as its kilometres; the last block is shorter when the distance is not whole. */
export function KilometreBlocks({ distance, seconds }: { distance: number; seconds?: number }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    if (!(distance > 0)) return null;
    const whole = Math.floor(distance + 0.05);
    const rest = distance - whole;
    const blocks = [...Array.from({ length: whole }, () => 1), ...(rest > 0.05 ? [rest] : [])];
    return (
        <View>
            <View style={styles.blocks} accessible={false}>
                {blocks.map((size, index) => <View key={index} style={[styles.block, { flex: size, backgroundColor: colors.tint }]} />)}
            </View>
            {seconds ? <Text style={[styles.caption, { color: colors.secondaryText }]}>{t("app.goals.pace_each_km", { pace: formatSeconds(seconds / distance) })}</Text> : null}
        </View>
    );
}

/** The whole plan as one bar per week. Taller weeks hold a test. */
export function WeekStrip({ weeks, current, tall, selected, onSelect }: { weeks: number; current: number; tall: Set<number>; selected?: number; onSelect?: (week: number) => void }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    return (
        <View style={styles.weeks}>
            {Array.from({ length: weeks }, (_, index) => {
                const week = index + 1;
                const color = week === current ? colors.tint : week < current ? colors.text : colors.secondaryText;
                const bar = <View style={{ width: "100%", height: tall.has(week) ? 36 : 16, borderRadius: 2, backgroundColor: color, opacity: week > current && week !== selected ? 0.45 : 1 }} />;
                if (!onSelect) return <View key={week} style={styles.week}>{bar}</View>;
                return (
                    <Pressable key={week} accessibilityRole="button" accessibilityLabel={t("app.goals.week_of", { week, weeks })} accessibilityState={{ selected: week === selected }} onPress={() => onSelect(week)} style={styles.week}>
                        {bar}
                        <View style={{ height: 3, marginTop: 5, borderRadius: 2, backgroundColor: week === selected ? colors.text : "transparent" }} />
                    </Pressable>
                );
            })}
        </View>
    );
}

export function Loading() {
    const colors = useThemeColor();
    return <ActivityIndicator size="large" color={colors.tint} style={{ marginTop: 80 }} />;
}

/** A sentence for an empty or failed state, with what to do next. */
export function Notice({ text, action, onAction }: { text: string; action?: string; onAction?: () => void }) {
    const colors = useThemeColor();
    return (
        <View style={{ marginTop: 16, gap: 18, alignItems: "flex-start" }}>
            <Text style={[type.body, { color: colors.text }]}>{text}</Text>
            {action && onAction ? <Button label={action} onPress={onAction} /> : null}
        </View>
    );
}

export function IconButton({ icon, label, onPress, disabled = false }: { icon: ComponentProps<typeof Ionicons>["name"]; label: string; onPress: () => void; disabled?: boolean }) {
    const colors = useThemeColor();
    return (
        <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.6 : 1 }]}>
            <Ionicons name={icon} size={22} color={disabled ? colors.border : colors.text} />
        </Pressable>
    );
}

/** One choice out of a few. The chosen one is underlined, like the tab bar. */
export function Choices<T extends string | number>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
    const colors = useThemeColor();
    return (
        <View accessibilityRole="radiogroup" style={styles.choices}>
            {options.map((option) => {
                const chosen = option.value === value;
                return (
                    <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: chosen }} onPress={() => onChange(option.value)} style={styles.choice}>
                        <Text style={{ fontSize: 15, fontWeight: chosen ? "800" : "500", color: chosen ? colors.text : colors.secondaryText }}>{option.label}</Text>
                        <View style={{ height: 3, marginTop: 4, borderRadius: 2, backgroundColor: chosen ? colors.tint : "transparent" }} />
                    </Pressable>
                );
            })}
        </View>
    );
}

export function Field({ label, style, ...input }: { label: string } & ComponentProps<typeof TextInput>) {
    const colors = useThemeColor();
    return (
        <View style={{ marginTop: 18 }}>
            <Text style={[type.small, { color: colors.text, fontWeight: "600", marginBottom: 6 }]}>{label}</Text>
            <TextInput
                accessibilityLabel={label}
                placeholderTextColor={colors.secondaryText}
                {...input}
                style={[styles.field, { color: colors.text, borderColor: colors.control }, style]}
            />
        </View>
    );
}

/** A line in a ruled list. */
export function Row({ title, detail, value, valueDetail, leading, onPress }: { title: string; detail?: string | null; value?: string; valueDetail?: string; leading?: ReactNode; onPress?: () => void }) {
    const colors = useThemeColor();
    return (
        <Pressable accessibilityRole={onPress ? "button" : undefined} disabled={!onPress} onPress={onPress} style={({ pressed }) => [styles.row, { borderTopColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
            {leading}
            <View style={{ flex: 1 }}>
                <Text style={[type.strong, { color: colors.text }]}>{title}</Text>
                {detail ? <Text style={[type.small, { color: colors.secondaryText }]}>{detail}</Text> : null}
            </View>
            {value ? (
                <View style={{ alignItems: "flex-end" }}>
                    <Text style={[type.strong, { color: colors.text, fontVariant: ["tabular-nums"] }]}>{value}</Text>
                    {valueDetail ? <Text style={[type.small, { color: colors.secondaryText }]}>{valueDetail}</Text> : null}
                </View>
            ) : null}
        </Pressable>
    );
}

/** Shares of a whole as plain bars, longest first. */
export function ShareBars({ items }: { items: { name: string; count: number; label: string }[] }) {
    const colors = useThemeColor();
    const most = Math.max(...items.map((item) => item.count), 1);
    return (
        <View style={{ gap: 14, marginTop: 6 }}>
            {items.map((item) => (
                <View key={item.name}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
                        <Text style={[type.small, { flexShrink: 1, color: colors.text, fontWeight: "600" }]}>{item.name}</Text>
                        <Text style={[type.small, { color: colors.secondaryText }]}>{item.label}</Text>
                    </View>
                    <View style={{ width: `${(item.count / most) * 100}%`, height: 8, marginTop: 4, borderTopRightRadius: 4, borderBottomRightRadius: 4, backgroundColor: colors.tint }} />
                </View>
            ))}
        </View>
    );
}

/** One bar per month. The chosen month is read out above the bars. */
export function MonthBars({ months, format: show, selected, onSelect }: { months: { date: string; value: number }[]; format: (value: number) => string; selected: string; onSelect: (date: string) => void }) {
    const colors = useThemeColor();
    const dateText = useDateText();
    const most = Math.max(...months.map((month) => month.value), 1);
    const chosen = months.find((month) => month.date === selected) ?? months[months.length - 1];
    if (!chosen) return null;
    return (
        <View style={{ marginTop: 12 }}>
            <Text style={[type.figure, { color: colors.text }]}>{show(chosen.value)}</Text>
            <Text style={[type.small, { color: colors.secondaryText }]}>{dateText(chosen.date, "MMMM yyyy")}</Text>
            <View style={[styles.months, { borderBottomColor: colors.control }]}>
                {months.map((month) => (
                    <Pressable
                        key={month.date}
                        accessibilityRole="button"
                        accessibilityLabel={`${dateText(month.date, "MMMM yyyy")}, ${show(month.value)}`}
                        accessibilityState={{ selected: month === chosen }}
                        onPress={() => onSelect(month.date)}
                        onHoverIn={() => onSelect(month.date)}
                        style={styles.month}
                    >
                        <View style={{ width: "100%", maxWidth: 24, height: month.value > 0 ? Math.max(3, (month.value / most) * 130) : 0, borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: colors.tint, opacity: month === chosen ? 1 : 0.45 }} />
                    </Pressable>
                ))}
            </View>
            <View style={{ flexDirection: "row", gap: 4 }} accessible={false}>
                {months.map((month) => <Text key={month.date} style={[styles.monthName, { color: month === chosen ? colors.text : colors.secondaryText }]}>{dateText(month.date, "MMMMM")}</Text>)}
            </View>
        </View>
    );
}

export const type = StyleSheet.create({
    display: { fontSize: 34, lineHeight: 38, fontWeight: "900", letterSpacing: -0.8 },
    heading: { fontSize: 20, lineHeight: 26, fontWeight: "800", letterSpacing: -0.3 },
    figure: { fontSize: 28, lineHeight: 34, fontWeight: "900", letterSpacing: -0.6, fontVariant: ["tabular-nums"] },
    strong: { fontSize: 16, lineHeight: 22, fontWeight: "700" },
    body: { fontSize: 16, lineHeight: 23 },
    small: { fontSize: 14, lineHeight: 20 },
});

const styles = StyleSheet.create({
    screen: { width: "100%", maxWidth: 728, alignSelf: "center", paddingHorizontal: 24, paddingBottom: 56 },
    back: { width: 44, height: 44, marginLeft: -10, marginRight: -24, justifyContent: "center" },
    titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 },
    title: { flex: 1, fontSize: 34, lineHeight: 40, fontWeight: "900", letterSpacing: -0.8 },
    titlePhone: { fontSize: 28, lineHeight: 34 },
    section: { marginTop: 44 },
    sectionPhone: { marginTop: 32 },
    sectionHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 16, marginBottom: 8 },
    sectionTitle: { flexShrink: 1, fontSize: 20, lineHeight: 26, fontWeight: "800", letterSpacing: -0.3 },
    button: { minHeight: 44, justifyContent: "center", paddingHorizontal: 18, borderRadius: 8, borderWidth: 1 },
    buttonText: { fontSize: 15, fontWeight: "700", textAlign: "center" },
    link: { minHeight: 32, justifyContent: "center" },
    linkText: { fontSize: 15, fontWeight: "700" },
    caption: { fontSize: 14, lineHeight: 20, marginTop: 10 },
    glyph: { width: 24, height: 22, flexDirection: "row", alignItems: "center", gap: 2 },
    bar: { flexDirection: "row", alignItems: "center", height: 72, marginTop: 10, gap: 2 },
    barShaft: { flex: 1, height: 5, borderTopLeftRadius: 3, borderBottomLeftRadius: 3 },
    barCollar: { width: 6, height: 20, borderRadius: 2 },
    barSleeve: { width: 44, height: 10, borderTopRightRadius: 3, borderBottomRightRadius: 3 },
    plate: { borderRadius: 3, borderWidth: 1, borderColor: "rgba(0,0,0,0.25)" },
    blocks: { flexDirection: "row", gap: 4, marginTop: 14 },
    block: { height: 14, borderRadius: 3, transform: [{ skewX: "-18deg" }] },
    weeks: { flexDirection: "row", alignItems: "flex-end", gap: 3, minHeight: 44, marginTop: 20 },
    iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    choices: { flexDirection: "row", flexWrap: "wrap", columnGap: 22, marginTop: 4 },
    choice: { minHeight: 44, justifyContent: "center" },
    field: { minHeight: 48, borderWidth: 1, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
    row: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 56, borderTopWidth: 1, paddingVertical: 12 },
    months: { flexDirection: "row", gap: 4, height: 140, marginTop: 12, borderBottomWidth: 1 },
    month: { flex: 1, alignItems: "center", justifyContent: "flex-end" },
    monthName: { flex: 1, fontSize: 13, lineHeight: 20, textAlign: "center" },
    week: { flex: 1, maxWidth: 24, minHeight: 44, justifyContent: "flex-end" },
});
