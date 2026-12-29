import { getDayOfYear, parseISO } from "date-fns";
import { useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";
import { useHardware } from "../lib/hardware";
import { Text } from "./text";
import { NUMBERS, useThemeColor } from "../lib/theme";
import type { YearWeek } from "../lib/year-stats";
import { GAP, type, useDateText, useIsPhone, useIsWide } from "./ui";

/** 0 to 1 once, when the graph appears. Straight to 1 for people who prefer less motion. */
export function useGrow() {
    const [grown, setGrown] = useState(0);
    useEffect(() => {
        let frame = 0;
        let active = true;
        const start = Date.now();
        const step = () => {
            const part = Math.min(1, (Date.now() - start) / 700);
            setGrown(1 - (1 - part) ** 3);
            if (part < 1 && active) frame = requestAnimationFrame(step);
        };
        AccessibilityInfo.isReduceMotionEnabled().catch(() => true).then((still) => {
            if (!active) return;
            if (still) setGrown(1);
            else step();
        });
        // Pages in the background get no animation frames, so make sure the graph is always drawn.
        const end = setTimeout(() => { if (active) setGrown(1); }, 900);
        return () => { active = false; cancelAnimationFrame(frame); clearTimeout(end); };
    }, []);
    return grown;
}

/** The app's own lettering; text inside a drawing doesn't pick it up by itself. */
export const FONT = Platform.OS === "web" ? "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" : undefined;

const BOX = 360, MIDDLE = BOX / 2, INNER = 82, REACH = 72;
const angleOf = (date: string) => ((getDayOfYear(parseISO(date)) - 1) / 366) * 2 * Math.PI - Math.PI / 2;
const at = (angle: number, radius: number) => ({ x: MIDDLE + Math.cos(angle) * radius, y: MIDDLE + Math.sin(angle) * radius });

/** The year as a clock: January at the top, one spoke a week, longer for more hours. Strength inside, running at the tip. */
export function YearWheel({ year, weeks, total, label, hours, summary }: { year: number; weeks: YearWeek[]; total: number; label: string; hours: (minutes: number) => string; summary: string }) {
    const colors = useThemeColor();
    const dateText = useDateText();
    const { width: screen } = useWindowDimensions();
    const phone = useIsPhone();
    const wide = useIsWide();
    const size = phone ? Math.min(screen - 58, 380) : wide ? 440 : 420;
    const grown = useGrow();
    const [picked, setPicked] = useState<string | null>(null);
    const most = Math.max(...weeks.map((week) => week.run + week.other), 1);
    const chosen = weeks.find((week) => week.first === picked);

    function pick(event: { nativeEvent: { offsetX: number; offsetY: number } }) {
        const x = event.nativeEvent.offsetX - size / 2, y = event.nativeEvent.offsetY - size / 2;
        if (Math.hypot(x, y) < (INNER - 14) * size / BOX) return setPicked(null);
        const turn = (Math.atan2(y, x) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI);
        const day = (turn / (2 * Math.PI)) * 366;
        const near = weeks.reduce((best, week) => Math.abs(getDayOfYear(parseISO(week.first)) + 2.5 - day) < Math.abs(getDayOfYear(parseISO(best.first)) + 2.5 - day) ? week : best);
        setPicked(near.first);
    }

    return (
        <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={summary}
            onPointerMove={pick as any}
            onPointerDown={pick as any}
            onPointerLeave={() => setPicked(null)}
            style={{ width: size, height: size, alignSelf: "center" }}
        >
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <Svg width={size} height={size} viewBox={`0 0 ${BOX} ${BOX}`}>
                    {weeks.map((week) => {
                        const angle = angleOf(week.first) + (2.5 / 366) * 2 * Math.PI;
                        const strength = INNER + (week.other / most) * REACH * grown;
                        const tip = strength + (week.run / most) * REACH * grown;
                        const from = at(angle, INNER), middle = at(angle, strength), to = at(angle, tip);
                        const faded = chosen && chosen !== week ? 0.35 : 1;
                        const track = at(angle, INNER + REACH);
                        return [
                            <Line key={`${week.first}-track`} x1={from.x} y1={from.y} x2={track.x} y2={track.y} stroke={colors.secondary} strokeWidth={1.5} opacity={0.7} />,
                            week.run >= 1 ? <Line key={`${week.first}-run`} x1={middle.x} y1={middle.y} x2={to.x} y2={to.y} stroke={colors.run} strokeWidth={6.5} strokeLinecap="round" opacity={faded} /> : null,
                            week.other >= 1 ? <Line key={`${week.first}-other`} x1={from.x} y1={from.y} x2={middle.x} y2={middle.y} stroke={colors.tint} strokeWidth={6.5} strokeLinecap="round" opacity={faded} /> : null,
                        ];
                    })}
                    {Array.from({ length: 12 }, (_, index) => {
                        const month = `${year}-${String(index + 1).padStart(2, "0")}-01`;
                        const spot = at(angleOf(month) + Math.PI / 12, INNER + REACH + 15);
                        return <SvgText fontFamily={FONT} key={month} x={spot.x} y={spot.y + 4} fontSize={12} fontWeight="600" textAnchor="middle" fill={colors.secondaryText}>{dateText(month, "MMMMM").toUpperCase()}</SvgText>;
                    })}
                </Svg>
                <View style={[StyleSheet.absoluteFill, styles.centre]}>
                    <Text style={[chosen ? styles.week : styles.total, { color: colors.text }]}>{chosen ? hours(chosen.run + chosen.other) : total}</Text>
                    <Text style={[type.small, { color: colors.secondaryText }]}>{chosen ? `${dateText(chosen.first, "d MMM")} – ${dateText(chosen.last, "d MMM")}` : label}</Text>
                </View>
            </View>
        </View>
    );
}

/** The year wheel as a small picture, for a link to the whole year. */
export function SmallYearWheel({ weeks, size }: { weeks: YearWeek[]; size: number }) {
    const colors = useThemeColor();
    const grown = useGrow();
    const most = Math.max(...weeks.map((week) => week.run + week.other), 1);
    const inner = 62, reach = 92, edge = MIDDLE - inner - reach - 5;
    return (
        <View accessible={false}>
            <Svg width={size} height={size} viewBox={`${edge} ${edge} ${BOX - 2 * edge} ${BOX - 2 * edge}`}>
                {weeks.map((week) => {
                    const angle = angleOf(week.first) + (2.5 / 366) * 2 * Math.PI;
                    const strength = inner + (week.other / most) * reach * grown;
                    const from = at(angle, inner), middle = at(angle, strength), to = at(angle, strength + (week.run / most) * reach * grown);
                    return [
                        week.run + week.other < 1 ? <Circle key={`${week.first}-none`} cx={from.x} cy={from.y} r={3} fill={colors.secondary} /> : null,
                        week.run >= 1 ? <Line key={`${week.first}-run`} x1={middle.x} y1={middle.y} x2={to.x} y2={to.y} stroke={colors.run} strokeWidth={7} strokeLinecap="round" /> : null,
                        week.other >= 1 ? <Line key={`${week.first}-other`} x1={from.x} y1={from.y} x2={middle.x} y2={middle.y} stroke={colors.tint} strokeWidth={7} strokeLinecap="round" /> : null,
                    ];
                })}
            </Svg>
        </View>
    );
}

/** A number, one or two words and a picture. Only tiles that can be tapped are in a box. `corner` is for a change, `selected` for tiles that choose something. */
export function Tile({ value, label, corner, mark, color, selected, full = false, onPress, children }: { value: string; label: string; corner?: ReactNode; /** A picture above the number, with the corner next to it. */ mark?: ReactNode; /** Of the edge while it is selected. */ color?: string; selected?: boolean; /** The whole width on a phone. */ full?: boolean; onPress?: () => void; children?: ReactNode }) {
    const colors = useThemeColor();
    const phone = useIsPhone();
    const hardware = useHardware();
    return (
        <Pressable
            accessibilityRole={onPress ? "button" : undefined}
            accessibilityState={selected === undefined ? undefined : { selected }}
            disabled={!onPress}
            onPress={onPress}
            style={({ pressed }) => [styles.tile, onPress ? [styles.tileBox, phone && styles.tilePhone, { backgroundColor: colors.surface, borderColor: selected ? color ?? colors.shape : colors.border }] : { borderTopWidth: 1, borderTopColor: colors.rule, paddingTop: 10 }, phone && full && { flexBasis: "100%" }, { opacity: pressed && !hardware ? 0.7 : 1 }, onPress && hardware && { ...hardware.key(pressed || Boolean(selected)), ...(selected && { borderColor: color ?? colors.text, borderWidth: 1.5 }) }]}
        >
            {mark ? <View style={styles.tileMark}>{mark}{corner}</View> : null}
            <Text style={[phone ? styles.valuePhone : styles.value, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
            <View style={styles.tileLabel}>
                <Text style={[type.small, { flexShrink: 1, color: colors.secondaryText }]}>{label}</Text>
                {mark ? null : corner}
            </View>
            {children ? <View style={styles.picture}>{children}</View> : null}
        </Pressable>
    );
}

/** Two tiles side by side, or all in one row where the full width of a computer is free. */
export function Tiles({ column, row = false, children }: { column?: "left" | "right" | "all"; /** Always side by side, for a few short ones. */ row?: boolean; children: ReactNode }) {
    const wide = useIsWide();
    const oneRow = row || (wide && column === "all");
    return <View style={[styles.tiles, oneRow && { flexWrap: "nowrap" }, row && !wide && { gap: 10 }]}>{children}</View>;
}

/** A row of bars with no axis: only the shape matters. The highest one stands out, or the last with `latest`. */
export function MiniBars({ parts, height = 44, latest = false }: { parts: { value: number; color: string }[][]; height?: number; latest?: boolean }) {
    const colors = useThemeColor();
    const totals = parts.map((bar) => bar.reduce((sum, part) => sum + part.value, 0));
    const most = Math.max(...totals, 0.001);
    return (
        <View style={[styles.mini, { height }, parts.length > 14 && { gap: 1.5 }]} accessible={false}>
            {parts.map((bar, index) => (
                <View key={index} style={styles.miniBar}>
                    {totals[index] > 0 ? [...bar].reverse().map((part, at) => part.value > 0 ? (
                        <View key={at} style={{ height: Math.max(2, (part.value / most) * height), backgroundColor: part.color, borderRadius: 3, opacity: (latest ? index === parts.length - 1 : totals[index] === most) ? 1 : 0.55 }} />
                    ) : null) : <View style={{ height: 3, borderRadius: 2, backgroundColor: colors.secondary }} />}
                </View>
            ))}
        </View>
    );
}

/** Workouts added up through the year, against the year before. */
export function Race({ now, before, year }: { now: number[]; before: number[]; year: number }) {
    const colors = useThemeColor();
    const [width, setWidth] = useState(0);
    const height = 150, top = 12, right = 44;
    const most = Math.max(now[now.length - 1], before[before.length - 1], 1);
    const x = (day: number) => 3 + (day / 365) * (width - right - 6);
    const y = (value: number) => height - 4 - (value / most) * (height - top - 8);
    const path = (line: number[]) => line.map((value, day) => `${day ? "L" : "M"}${x(day).toFixed(1)} ${y(value).toFixed(1)}`).join("");
    const end = { x: x(now.length - 1), y: y(now[now.length - 1]) };
    const old = { x: x(before.length - 1), y: y(before[before.length - 1]) };
    /** Both years can end at nearly the same spot. */
    const apart = Math.abs(end.y - old.y) < 17 ? (end.y <= old.y ? 1 : -1) * (17 - Math.abs(end.y - old.y)) / 2 : 0;
    return (
        <View style={{ height, marginTop: 6 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)} accessible={false}>
            {width ? (
                <Svg width={width} height={height}>
                    <Path d={`${path(now)}L${end.x} ${height - 4}L${x(0)} ${height - 4}Z`} fill={colors.shape} opacity={0.12} />
                    <Path d={path(before)} stroke={colors.control} strokeWidth={2} fill="none" strokeDasharray="4 4" />
                    <Path d={path(now)} stroke={colors.shape} strokeWidth={3} fill="none" strokeLinejoin="round" />
                    <Circle cx={end.x} cy={end.y} r={5} fill={colors.shape} stroke={colors.background} strokeWidth={2} />
                    <SvgText fontFamily={FONT} x={width} y={old.y + 4 + apart} fontSize={13} textAnchor="end" fill={colors.secondaryText}>{year - 1}</SvgText>
                    <SvgText fontFamily={FONT} x={width} y={end.y + 4 - apart} fontSize={13} fontWeight="700" textAnchor="end" fill={colors.text}>{year}</SvgText>
                </Svg>
            ) : null}
        </View>
    );
}

/** One circle for each day of the week: the bigger, the more often trained. */
export function WeekdayBubbles({ counts, names }: { counts: number[]; names: string[] }) {
    const colors = useThemeColor();
    const most = Math.max(...counts, 1);
    return (
        <View style={styles.bubbles}>
            {counts.map((count, index) => {
                const size = count ? Math.max(12, Math.sqrt(count / most) * 100) : 6;
                return (
                    <View key={index} style={styles.bubble} accessible accessibilityLabel={`${names[index]}: ${count}`}>
                        <View style={styles.bubbleSpace}>
                            <View style={{ width: `${size}%`, aspectRatio: 1, borderRadius: 99, alignItems: "center", justifyContent: "center", backgroundColor: count === most ? colors.shape : count ? colors.shape + "2E" : colors.secondary }}>
                                {count ? <Text style={[styles.count, { color: count === most ? colors.background : colors.text }]}>{count}</Text> : null}
                            </View>
                        </View>
                        <Text style={[type.small, { color: count === most ? colors.text : colors.secondaryText, fontWeight: count === most ? "700" : "400" }]}>{names[index].charAt(0).toUpperCase()}</Text>
                    </View>
                );
            })}
        </View>
    );
}

/** One dot for each day in a row. */
export function Dots({ count, color }: { count: number; color: string }) {
    return <View style={styles.dots} accessible={false}>{Array.from({ length: Math.min(count, 28) }, (_, index) => <View key={index} style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color }} />)}</View>;
}

const styles = StyleSheet.create({
    centre: { alignItems: "center", justifyContent: "center" },
    total: { fontFamily: NUMBERS, fontSize: 74, lineHeight: 74 },
    week: { fontFamily: NUMBERS, fontSize: 42, lineHeight: 46 },
    tiles: { flexDirection: "row", flexWrap: "wrap", gap: 18, marginTop: GAP },
    tile: { flexGrow: 1, flexShrink: 1, flexBasis: "40%", minWidth: 0 },
    tileBox: { padding: 18, borderRadius: 14, borderWidth: 1.5 },
    tilePhone: { padding: 14 },
    tileMark: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 },
    tileLabel: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 10 },
    value: { fontFamily: NUMBERS, fontSize: 46, lineHeight: 56, fontVariant: ["tabular-nums"] },
    valuePhone: { fontFamily: NUMBERS, fontSize: 38, lineHeight: 46, fontVariant: ["tabular-nums"] },
    picture: { flex: 1, justifyContent: "flex-end", marginTop: 14 },
    mini: { flexDirection: "row", alignItems: "flex-end", gap: 3 },
    miniBar: { flex: 1, justifyContent: "flex-end", gap: 1 },
    bubbles: { flexDirection: "row", gap: 6, marginTop: 6 },
    bubble: { flex: 1, alignItems: "center", gap: 6 },
    bubbleSpace: { width: "100%", maxWidth: 60, aspectRatio: 1, alignItems: "center", justifyContent: "center" },
    count: { fontSize: 13, fontWeight: "700" },
    dots: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
});
