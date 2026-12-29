import { useRef, useState } from "react";
import { Platform, View, type GestureResponderEvent } from "react-native";
import Svg, { Defs, Line, LinearGradient, Rect, Stop, Text as SvgText } from "react-native-svg";
import { useThemeColor } from "../lib/theme";
import { niceStep } from "./line-chart";
import { useDateText } from "./ui";
import { useGrow } from "./year-graphs";

export interface DayBar {
    day: string;
    /** Null where there is nothing for that day. */
    from: number;
    to: number | null;
}

const HEIGHT = 190;
const PAD = { left: 44, right: 14, top: 10, bottom: 28 };

/** One bar for each day, from `from` to `to`. Moving or dragging across it picks a day. The dashed line is the average. */
export function DayBars({ bars, color, selected, onSelect, label, average, tick = String }: { bars: DayBar[]; color: string; selected: string; onSelect: (day: string) => void; label: string; average?: number; tick?: (value: number) => string }) {
    const colors = useThemeColor();
    const dateText = useDateText();
    const grown = useGrow();
    const [width, setWidth] = useState(0);
    const left = useRef(0);
    const surface = useRef<View>(null);

    const most = Math.max(...bars.map((bar) => bar.to ?? 0), 1);
    const step = niceStep(most);
    const high = Math.ceil(most / step) * step;
    const ticks = Array.from({ length: Math.round(high / step) + 1 }, (_, index) => index * step);
    const plot = Math.max(1, width - PAD.left - PAD.right);
    const slot = plot / bars.length;
    const thick = Math.min(24, Math.max(2, slot - 2));
    const x = (index: number) => PAD.left + (index + 0.5) * slot;
    const y = (value: number) => PAD.top + (1 - value / high) * (HEIGHT - PAD.top - PAD.bottom);

    function pick(position: number) {
        const bar = bars[Math.min(bars.length - 1, Math.max(0, Math.floor((position - PAD.left) / slot)))];
        if (bar && bar.to !== null && bar.day !== selected) onSelect(bar.day);
    }
    const touch = (event: GestureResponderEvent) => pick(event.nativeEvent.pageX - left.current);
    const named = bars.length > 2 ? [0, Math.floor((bars.length - 1) / 2), bars.length - 1] : bars.map((_, index) => index);

    return (
        <View
            ref={surface}
            accessible
            accessibilityRole="image"
            accessibilityLabel={label}
            onLayout={(event) => {
                setWidth(event.nativeEvent.layout.width);
                surface.current?.measureInWindow((windowX) => { left.current = windowX; });
            }}
            onStartShouldSetResponder={() => true}
            onResponderGrant={touch}
            onResponderMove={touch}
            {...(Platform.OS === "web" ? {
                onPointerMove: (event: any) => pick(event.nativeEvent.clientX - event.currentTarget.getBoundingClientRect().left),
            } : null)}
            style={{ height: HEIGHT, marginTop: 8, marginHorizontal: -4 }}
        >
            {width > 0 ? (
                <Svg width={width} height={HEIGHT} style={{ pointerEvents: "none" }}>
                    {/* Fuller towards the top, so a high bar also stands out by its colour. */}
                    <Defs><LinearGradient id="day-bars" gradientUnits="userSpaceOnUse" x1="0" y1={PAD.top} x2="0" y2={HEIGHT - PAD.bottom}><Stop offset={0} stopColor={color} /><Stop offset={1} stopColor={color} stopOpacity={0.45} /></LinearGradient></Defs>
                    {ticks.map((value) => <Line key={value} x1={PAD.left} x2={width - PAD.right} y1={y(value)} y2={y(value)} stroke={value ? colors.border : colors.control} strokeWidth={1} />)}
                    {ticks.map((value) => <SvgText key={`label-${value}`} x={PAD.left - 8} y={y(value) + 4} fontSize={12} fontFamily="system-ui" fill={colors.secondaryText} textAnchor="end">{tick(value)}</SvgText>)}
                    {bars.map((bar, index) => bar.to === null ? null : (
                        <Rect key={bar.day} x={x(index) - thick / 2} width={thick} y={y(bar.from) - Math.max(2, (y(bar.from) - y(bar.to)) * grown)} height={Math.max(2, (y(bar.from) - y(bar.to)) * grown)} rx={Math.min(5, thick / 3)} fill={bar.day === selected ? color : "url(#day-bars)"} opacity={bar.day === selected ? 1 : 0.7} />
                    ))}
                    {average !== undefined ? <Line x1={PAD.left} x2={width - PAD.right} y1={y(average)} y2={y(average)} stroke={colors.text} strokeWidth={2} strokeDasharray="5 4" /> : null}
                    {named.map((index, order) => (
                        <SvgText key={index} x={order === 0 && named.length > 1 ? PAD.left : order === named.length - 1 && named.length > 1 ? width - PAD.right : x(index)} y={HEIGHT - 6} fontSize={12} fontFamily="system-ui" fill={colors.secondaryText} textAnchor={named.length === 1 ? "middle" : order === 0 ? "start" : order === named.length - 1 ? "end" : "middle"}>
                            {dateText(bars[index].day, "d MMM")}
                        </SvgText>
                    ))}
                </Svg>
            ) : null}
        </View>
    );
}
