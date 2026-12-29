import { Ionicons } from "@expo/vector-icons";
import { addDays, getDaysInMonth, parseISO } from "date-fns";
import { useState, type ComponentProps, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, Line, LinearGradient, Path, Polygon, Rect, Stop, Text as SvgText } from "react-native-svg";
import { Text } from "./text";
import { usualClock } from "../lib/health-stats";
import { lamps, useHardware } from "../lib/hardware";
import type { HealthDay } from "../lib/recovery";
import { DONE_MARKS } from "../lib/look";
import { kindOf, NUMBERS, useKindColor, useTheme, useThemeColor } from "../lib/theme";
import { SessionGlyph, type, useDateText, useIsPhone } from "./ui";
import { FONT, useGrow } from "./year-graphs";

/** What kind of session it is, in the app's own marks: upright plates, leaning strides, or both. On green, the lifter's own mark once it is done. */
export function SessionMark({ mode, done = false }: { mode: string; done?: boolean }) {
    const { colors, look } = useTheme();
    const color = useKindColor()(kindOf(mode));
    const hardware = useHardware();
    return <View style={styles.mark} accessible={false}>{done ? <View style={[styles.doneMark, { backgroundColor: colors.success }, hardware?.pad]}><Ionicons name={DONE_MARKS[look.done]} size={15} color={colors.onColor} /></View> : <SessionGlyph mode={mode} color={color} scale={1.25} />}</View>;
}

/** How many lamps go around a ring in the "Hardware" build. */
const LAMPS = 36;

/** A ring filled up to `part`, with something in the middle. */
export function Ring({ part, size, color, summary, children }: { part: number; size: number; color: string; summary: string; children: ReactNode }) {
    const colors = useThemeColor();
    const grown = useGrow();
    const round = 2 * Math.PI * 52;
    const filled = Math.min(1, Math.max(0.01, part)) * grown;
    const hardware = useHardware();
    return (
        <View accessible accessibilityLabel={summary} style={{ width: size, height: size }}>
            <Svg width={size} height={size} viewBox="0 0 120 120">
                <Circle cx={60} cy={60} r={52} stroke={colors.secondary} strokeWidth={11} fill="none" strokeDasharray={hardware ? lamps(round, LAMPS) : undefined} transform="rotate(-90 60 60)" />
                <Circle cx={60} cy={60} r={52} stroke={color} strokeWidth={11} strokeLinecap={hardware ? "butt" : "round"} fill="none" strokeDasharray={hardware ? lamps(round, LAMPS, Math.max(1, Math.round(filled * LAMPS))) : `${filled * round} ${round}`} transform="rotate(-90 60 60)" />
            </Svg>
            <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>{children}</View>
        </View>
    );
}

export interface GridDay { run: number; other: number; count: number }

/** A month as a calendar: the bigger the circle, the longer the training. Orange is running; a day with both has an orange edge. */
export function MonthGrid({ month, days, today, selected, onSelect, describe }: { month: string; days: Map<string, GridDay>; today: string; selected: string; onSelect: (day: string) => void; describe: (day: string, data: GridDay) => string }) {
    const colors = useThemeColor();
    const dateText = useDateText();
    const first = parseISO(month);
    const before = (first.getDay() + 6) % 7;
    const most = Math.max(...[...days.values()].map((day) => day.run + day.other), 1);
    const hardware = useHardware();
    return (
        <View style={styles.grid}>
            {/* Any Monday will do: only the names of the days are used. */}
            {Array.from({ length: 7 }, (_, index) => <Text key={index} accessible={false} style={[type.small, styles.weekday, { color: colors.secondaryText }]}>{dateText(addDays(parseISO("2024-01-01"), index), "EEEEE").toUpperCase()}</Text>)}
            {Array.from({ length: before }, (_, index) => <View key={`before-${index}`} style={styles.cell} />)}
            {Array.from({ length: getDaysInMonth(first) }, (_, index) => {
                const day = `${month.slice(0, 8)}${String(index + 1).padStart(2, "0")}`;
                const data = days.get(day);
                const number = <Text style={[styles.dayNumber, { color: data ? colors.onColor : day === today ? colors.text : colors.secondaryText, fontWeight: data || day === today ? "700" : "400", opacity: day > today ? 0.55 : 1 }]}>{index + 1}</Text>;
                if (!data) return <View key={day} style={styles.cell}>{number}</View>;
                const size = 58 + 42 * Math.sqrt((data.run + data.other) / most);
                const running = data.run > data.other;
                return (
                    <Pressable key={day} accessibilityRole="button" accessibilityLabel={describe(day, data)} accessibilityState={{ selected: day === selected }} onPress={() => onSelect(day)} style={({ pressed }) => [styles.cell, { opacity: pressed ? 0.7 : 1 }]}>
                        <View style={[styles.halo, { borderColor: day === selected ? colors.text : "transparent" }, hardware && { borderRadius: 10 }]}>
                            <View style={[styles.blob, { width: `${size}%`, backgroundColor: running ? colors.run : colors.tint }, !running && data.run >= 1 && { borderWidth: 4, borderColor: colors.run }, hardware?.pad]}>{number}</View>
                        </View>
                    </Pressable>
                );
            })}
        </View>
    );
}

/** Trained that day, even if it wasn't exactly the plan. */
export const isDone = (status: string) => ["completed", "partial", "swapped"].includes(status);

export interface WeekItem { id: string; mode: string; status: string }

/** Monday to Sunday: a tick for what is done, an outline for what is still planned, a dot for rest. */
export function WeekPlan({ days, today, describe, onPick }: { days: { day: string; items: WeekItem[] }[]; today: string; describe: (day: string, items: WeekItem[]) => string; onPick?: (id: string) => void }) {
    const { colors, look } = useTheme();
    const kindColor = useKindColor();
    const hardware = useHardware();
    const dateText = useDateText();
    return (
        <View style={styles.weekPlan}>
            {days.map(({ day, items }) => (
                <Pressable key={day} accessible accessibilityRole={onPick && items.length ? "button" : undefined} accessibilityLabel={describe(day, items)} disabled={!onPick || !items.length} onPress={() => onPick?.(items[0].id)} style={({ pressed }) => [styles.weekDay, { opacity: pressed ? 0.6 : 1 }]}>
                    <Text style={[type.small, { color: day === today ? colors.text : colors.secondaryText, fontWeight: day === today ? "700" : "400" }]}>{dateText(day, "EEEEE").toUpperCase()}</Text>
                    {items.length ? items.map((item) => {
                        const done = isDone(item.status);
                        const open = item.status === "planned" && day >= today;
                        const now = open && day === today;
                        const color = done ? colors.success : open ? kindColor(kindOf(item.mode)) : colors.control;
                        return (
                            <View key={item.id} style={[styles.weekItem, { borderColor: color, backgroundColor: done || now ? color : "transparent" }, hardware && { ...hardware.key(false, done || now ? color : undefined), borderColor: color }]}>
                                {done ? <Ionicons name={DONE_MARKS[look.done]} size={20} color={colors.onColor} /> : <SessionGlyph mode={item.mode} color={now ? colors.onColor : color} scale={0.85} />}
                            </View>
                        );
                    }) : <View style={styles.weekRest}><View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.control }} /></View>}
                </Pressable>
            ))}
        </View>
    );
}

const START = -210, TURN = 240, CENTRE = 60, RADIUS = 50;
const spot = (part: number, radius: number) => {
    const angle = ((START + part * TURN) * Math.PI) / 180;
    return { x: CENTRE + Math.cos(angle) * radius, y: CENTRE + Math.sin(angle) * radius };
};
const arc = (part: number) => {
    const from = spot(0, RADIUS), to = spot(part, RADIUS);
    return `M${from.x} ${from.y}A${RADIUS} ${RADIUS} 0 ${part * TURN > 180 ? 1 : 0} 1 ${to.x} ${to.y}`;
};

/** A dial from `low` to `high`, filled up to the value. The notch is what is usual. */
export function Gauge({ value, low, high, usual, text, label, color, icon, summary }: { value: number; low: number; high: number; usual: number | null; text: string; label: string; color: string; icon: ComponentProps<typeof Ionicons>["name"]; summary: string }) {
    const colors = useThemeColor();
    const phone = useIsPhone();
    const grown = useGrow();
    const part = (number: number) => Math.min(1, Math.max(0.02, (number - low) / (high - low)));
    const hardware = useHardware();
    const sweep = (TURN / 360) * 2 * Math.PI * RADIUS;
    const notch = usual === null ? null : [spot(part(usual), RADIUS - 9), spot(part(usual), RADIUS + 9)];
    return (
        <View accessible accessibilityLabel={summary} style={styles.gauge}>
            <View style={styles.dial}>
                <Svg width="100%" height="100%" viewBox="0 0 120 104">
                    <Path d={arc(1)} stroke={color} opacity={0.2} strokeWidth={10} strokeLinecap={hardware ? "butt" : "round"} strokeDasharray={hardware ? lamps(sweep, 24) : undefined} fill="none" />
                    {hardware
                        ? <Path d={arc(1)} stroke={color} strokeWidth={10} strokeDasharray={lamps(sweep, 24, Math.max(1, Math.round(part(value) * grown * 24)))} fill="none" />
                        : <Path d={arc(part(value) * Math.max(0.02, grown))} stroke={color} strokeWidth={10} strokeLinecap="round" fill="none" />}
                    {/* A wider line in the page colour keeps the notch apart from the filled part. */}
                    {notch ? <Line x1={notch[0].x} y1={notch[0].y} x2={notch[1].x} y2={notch[1].y} stroke={colors.background} strokeWidth={9} /> : null}
                    {notch ? <Line x1={notch[0].x} y1={notch[0].y} x2={notch[1].x} y2={notch[1].y} stroke={colors.text} strokeWidth={3} strokeLinecap="round" /> : null}
                </Svg>
                <View style={[StyleSheet.absoluteFill, styles.middle]}>
                    <Text numberOfLines={1} style={[phone ? styles.readingPhone : styles.reading, { color: colors.text }]}>{text}</Text>
                </View>
            </View>
            <View style={styles.gaugeName}>
                <Ionicons name={icon} size={15} color={color} />
                <Text style={[type.small, { color: colors.secondaryText }]}>{label}</Text>
            </View>
        </View>
    );
}

/** Up or down, green when that is the good way. Never red: a dip is not an alarm. */
export function Change({ up, good, text }: { up: boolean; good: boolean; text: string }) {
    const colors = useThemeColor();
    const color = good ? colors.success : colors.secondaryText;
    return (
        <View style={styles.change}>
            <Ionicons name={up ? "arrow-up" : "arrow-down"} size={14} color={color} />
            <Text style={[type.small, { color, fontWeight: "600" }]}>{text}</Text>
        </View>
    );
}

/** The shape of a line, from its lowest to its highest. With a goal, a dashed line shows how far it still is. */
export function Spark({ values, color, height = 44, goal }: { values: (number | null)[]; color: string; height?: number; goal?: number }) {
    const colors = useThemeColor();
    const [width, setWidth] = useState(0);
    const known = values.flatMap((value, index) => value === null ? [] : [{ value, index }]);
    const all = [...known.map((item) => item.value), ...(goal === undefined ? [] : [goal])];
    const low = Math.min(...all), high = Math.max(...all);
    const x = (index: number) => 6 + (values.length > 1 ? index / (values.length - 1) : 0.5) * (width - 12);
    const y = (value: number) => 7 + (high > low ? (high - value) / (high - low) : 0.5) * (height - 14);
    const line = known.map((item, order) => `${order ? "L" : "M"}${x(item.index).toFixed(1)} ${y(item.value).toFixed(1)}`).join("");
    const last = known[known.length - 1];
    return (
        <View style={{ height }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)} accessible={false}>
            {width && last ? (
                <Svg width={width} height={height}>
                    {goal !== undefined ? <Line x1={0} x2={width} y1={y(goal)} y2={y(goal)} stroke={colors.control} strokeWidth={2} strokeDasharray="5 5" /> : null}
                    <Path d={`${line}L${x(last.index)} ${height}L${x(known[0].index)} ${height}Z`} fill={color} opacity={0.14} />
                    <Path d={line} stroke={color} strokeWidth={2.5} fill="none" strokeLinejoin="round" strokeLinecap="round" />
                    <Circle cx={x(last.index)} cy={y(last.value)} r={5} fill={color} stroke={colors.surface} strokeWidth={2} />
                </Svg>
            ) : null}
        </View>
    );
}

const NIGHTS = 236, SHORT = 7 * 3600;
const fromNoon = (time: string) => (usualClock([time])! + 720) % 1440;

/** The sky behind the nights, from the evening down to the morning. The same in light and dark, like the real one. */
const SKY = ["#1B1547", "#231A5E", "#3F2B7F", "#7A4583"];
const ON_SKY = "#FFFFFF", MOONLIGHT = "#CDBDFF";
/** Across and down, as parts of the sky, and the size. */
const STARS = [[0.06, 0.1, 1.2], [0.15, 0.3, 0.8], [0.23, 0.07, 1], [0.31, 0.2, 0.7], [0.42, 0.05, 1.3], [0.5, 0.26, 0.8], [0.58, 0.1, 0.9], [0.67, 0.05, 0.7], [0.74, 0.22, 1.2], [0.83, 0.08, 0.9], [0.91, 0.17, 1.3], [0.97, 0.05, 0.8], [0.11, 0.48, 0.7], [0.37, 0.42, 0.7], [0.63, 0.4, 0.7], [0.88, 0.44, 0.7]];

/** Each night on the sky as a bar from falling asleep down to waking up. Short nights are only outlined. */
export function NightBars({ nights, label }: { nights: HealthDay[]; label: string }) {
    const hardware = useHardware();
    const grown = useGrow();
    const dateText = useDateText();
    const [width, setWidth] = useState(0);
    const bars = nights.flatMap((night) => night.sleep_start && night.sleep_end ? [{ day: night.day, from: fromNoon(night.sleep_start), to: fromNoon(night.sleep_end), short: (night.sleep_seconds ?? SHORT) < SHORT }] : []).filter((bar) => bar.to > bar.from);
    if (!bars.length) return null;
    const first = Math.floor(Math.min(...bars.map((bar) => bar.from)) / 60) * 60, last = Math.ceil(Math.max(...bars.map((bar) => bar.to)) / 60) * 60;
    const y = (minutes: number) => 16 + ((minutes - first) / (last - first)) * (NIGHTS - 50);
    const slot = (width - 66) / bars.length, thick = Math.min(22, slot * 0.62);
    const x = (index: number) => 56 + (index + 0.5) * slot;
    const hours = Array.from({ length: Math.floor((last - first) / 180) + 1 }, (_, index) => first + index * 180);
    return (
        <View accessible accessibilityRole="image" accessibilityLabel={label} style={[{ height: NIGHTS, marginTop: 6, borderRadius: 14, overflow: "hidden", backgroundColor: SKY[1] }, hardware?.corner]} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
            {width ? (
                <Svg width={width} height={NIGHTS}>
                    <Defs><LinearGradient id="night-sky" x1="0" y1="0" x2="0" y2="1">{SKY.map((color, index) => <Stop key={color} offset={index / (SKY.length - 1)} stopColor={color} />)}</LinearGradient></Defs>
                    <Rect width={width} height={NIGHTS} fill="url(#night-sky)" />
                    {STARS.map(([across, down, size]) => <Circle key={across} cx={across * width} cy={down * NIGHTS} r={size} fill={ON_SKY} opacity={0.75} />)}
                    {hours.map((hour) => [
                        <Line key={hour} x1={56} x2={width - 10} y1={y(hour)} y2={y(hour)} stroke={ON_SKY} strokeWidth={1} opacity={0.18} />,
                        <SvgText key={`${hour}-name`} x={12} y={y(hour) + 4} fontSize={12} fontFamily={FONT} fill={ON_SKY}>{`${String(((hour + 720) % 1440) / 60).padStart(2, "0")}:00`}</SvgText>,
                    ])}
                    {bars.map((bar, index) => [
                        <Rect key={bar.day} x={x(index) - thick / 2} y={y(bar.from)} width={thick} height={(y(bar.to) - y(bar.from)) * Math.max(0.1, grown)} rx={hardware ? 2 : thick / 2} fill={MOONLIGHT} fillOpacity={bar.short ? 0.15 : 1} stroke={MOONLIGHT} strokeWidth={2} />,
                        <SvgText key={`${bar.day}-name`} x={x(index)} y={NIGHTS - 10} fontSize={12} fontFamily={FONT} textAnchor="middle" fill={ON_SKY}>{dateText(bar.day, "EEEEE").toUpperCase()}</SvgText>,
                    ])}
                </Svg>
            ) : null}
        </View>
    );
}

/** Where the work went: the further out a corner, the bigger its share. */
export function Radar({ items }: { items: { name: string; count: number; percent: number }[] }) {
    const colors = useThemeColor();
    const grown = useGrow();
    const most = Math.max(...items.map((item) => item.count), 1);
    const point = (index: number, part: number) => {
        const angle = (index / items.length) * 2 * Math.PI - Math.PI / 2;
        return { x: 180 + Math.cos(angle) * 92 * part, y: 128 + Math.sin(angle) * 92 * part };
    };
    const ring = (part: number) => items.map((_, index) => { const { x, y } = point(index, part); return `${x},${y}`; }).join(" ");
    return (
        <View accessible accessibilityRole="image" accessibilityLabel={items.map((item) => `${item.name} ${item.percent}%`).join(", ")} style={styles.radar}>
            <Svg width="100%" height="100%" viewBox="0 0 360 260">
                {[1, 2 / 3, 1 / 3].map((part) => <Polygon key={part} points={ring(part)} fill="none" stroke={colors.border} strokeWidth={1} />)}
                {items.map((item, index) => { const end = point(index, 1); return <Line key={item.name} x1={180} y1={128} x2={end.x} y2={end.y} stroke={colors.border} strokeWidth={1} />; })}
                <Polygon points={items.map((item, index) => { const { x, y } = point(index, (item.count / most) * grown); return `${x},${y}`; }).join(" ")} fill={colors.tint} fillOpacity={0.28} stroke={colors.tint} strokeWidth={2.5} strokeLinejoin="round" />
                {items.map((item, index) => {
                    const { x, y } = point(index, 1.13);
                    const anchor = Math.abs(x - 180) < 8 ? "middle" : x > 180 ? "start" : "end";
                    const top = y < 60 ? -10 : y > 200 ? 8 : 0;
                    return [
                        <SvgText key={item.name} x={x} y={y + top} fontSize={13} fontFamily={FONT} fill={colors.secondaryText} textAnchor={anchor}>{item.name}</SvgText>,
                        <SvgText key={`${item.name}-share`} x={x} y={y + top + 16} fontSize={15} fontWeight="700" fontFamily={FONT} fill={colors.text} textAnchor={anchor}>{`${item.percent}%`}</SvgText>,
                    ];
                })}
            </Svg>
        </View>
    );
}

const styles = StyleSheet.create({
    doneMark: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
    mark: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
    grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 4, marginTop: 6 },
    weekday: { width: `${100 / 7}%`, textAlign: "center", marginBottom: 2 },
    cell: { width: `${100 / 7}%`, height: 50, alignItems: "center", justifyContent: "center" },
    halo: { width: 50, height: 50, borderRadius: 25, borderWidth: 2, alignItems: "center", justifyContent: "center" },
    blob: { aspectRatio: 1, borderRadius: 25, alignItems: "center", justifyContent: "center" },
    dayNumber: { fontSize: 14, lineHeight: 18, fontVariant: ["tabular-nums"] },
    weekPlan: { flexDirection: "row", marginTop: 4 },
    weekDay: { flex: 1, alignItems: "center", gap: 6 },
    weekItem: { width: 38, height: 38, borderRadius: 19, borderWidth: 2, alignItems: "center", justifyContent: "center" },
    weekRest: { height: 38, justifyContent: "center" },
    gauge: { flex: 1, maxWidth: 170, alignItems: "center" },
    gaugeName: { flexDirection: "row", alignItems: "center", gap: 5 },
    dial: { width: "100%", aspectRatio: 120 / 104 },
    middle: { alignItems: "center", justifyContent: "center", paddingTop: "8%" },
    reading: { fontFamily: NUMBERS, fontSize: 36, lineHeight: 40 },
    readingPhone: { fontFamily: NUMBERS, fontSize: 25, lineHeight: 28 },
    change: { flexDirection: "row", alignItems: "center", gap: 2 },
    radar: { width: "100%", maxWidth: 460, aspectRatio: 360 / 260, alignSelf: "center" },
});
