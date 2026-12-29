import { useRef, useState } from "react";
import { Platform, View, type GestureResponderEvent } from "react-native";
import Svg, { Circle, Defs, Line, LinearGradient, Polygon, Polyline, Stop, Text as SvgText } from "react-native-svg";
import { useThemeColor } from "../lib/theme";
import { useDateText } from "./ui";

export interface ChartPoint {
    id: string;
    date: string;
    value: number;
    record: boolean;
}

const HEIGHT = 230;
const PAD = { left: 44, right: 14, top: 14, bottom: 30 };

export function niceStep(range: number) {
    const rough = Math.max(range, 1) / 4;
    const size = 10 ** Math.floor(Math.log10(rough));
    return [1, 2, 5, 10].map((times) => times * size).find((step) => step >= rough) ?? 10 * size;
}

/** Values over time. Moving or dragging across it picks the nearest day; rings mark new bests. */
export function LineChart({ points, color, filled = false, selected, onSelect, label }: { /** Only for a strength or running measure. */ color?: string; /** Colour under the line too. */ filled?: boolean; points: ChartPoint[]; selected: ChartPoint; onSelect: (point: ChartPoint) => void; label: string }) {
    const colors = useThemeColor();
    const ink = color ?? colors.shape;
    const dateText = useDateText();
    const [width, setWidth] = useState(0);
    const left = useRef(0);
    const surface = useRef<View>(null);

    const values = points.map((point) => point.value);
    const step = niceStep(Math.max(...values) - Math.min(...values));
    const low = Math.max(0, Math.floor(Math.min(...values) / step) * step);
    const high = Math.max(low + step, Math.ceil(Math.max(...values) / step) * step);
    const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, index) => low + index * step);

    const times = points.map((point) => Date.parse(point.date));
    const first = times[0];
    const span = times[times.length - 1] - first;
    const plot = Math.max(1, width - PAD.left - PAD.right);
    const x = (index: number) => PAD.left + (span ? (times[index] - first) / span : 0.5) * plot;
    const y = (value: number) => PAD.top + (1 - (value - low) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom);

    function pick(position: number) {
        let nearest = 0;
        points.forEach((_, index) => { if (Math.abs(x(index) - position) < Math.abs(x(nearest) - position)) nearest = index; });
        if (points[nearest].id !== selected.id) onSelect(points[nearest]);
    }
    const touch = (event: GestureResponderEvent) => pick(event.nativeEvent.pageX - left.current);
    const chosen = Math.max(0, points.findIndex((point) => point.id === selected.id));
    const years = new Date(first).getFullYear() !== new Date(times[times.length - 1]).getFullYear();
    const dates = span ? [0, 0.5, 1] : [0.5];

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
                    {ticks.map((tick) => (
                        <Line key={tick} x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} stroke={colors.border} strokeWidth={1} />
                    ))}
                    {ticks.map((tick) => (
                        <SvgText key={`label-${tick}`} x={PAD.left - 8} y={y(tick) + 4} fontSize={12} fontFamily="system-ui" fill={colors.secondaryText} textAnchor="end">{String(Math.round(tick * 10) / 10)}</SvgText>
                    ))}
                    {filled ? (
                        <>
                            <Defs><LinearGradient id="under-line" x1="0" y1="0" x2="0" y2="1"><Stop offset={0} stopColor={ink} stopOpacity={0.4} /><Stop offset={1} stopColor={ink} stopOpacity={0.04} /></LinearGradient></Defs>
                            <Polygon points={[`${x(0)},${y(low)}`, ...points.map((point, index) => `${x(index)},${y(point.value)}`), `${x(points.length - 1)},${y(low)}`].join(" ")} fill="url(#under-line)" />
                        </>
                    ) : null}
                    <Line x1={x(chosen)} x2={x(chosen)} y1={PAD.top} y2={HEIGHT - PAD.bottom} stroke={colors.control} strokeWidth={1} />
                    <Polyline points={points.map((point, index) => `${x(index)},${y(point.value)}`).join(" ")} fill="none" stroke={ink} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
                    {points.map((point, index) => point.record ? <Circle key={point.id} cx={x(index)} cy={y(point.value)} r={4} fill={colors.surface} stroke={colors.text} strokeWidth={2} /> : null)}
                    <Circle cx={x(chosen)} cy={y(points[chosen].value)} r={6} fill={ink} stroke={colors.background} strokeWidth={2} />
                    {dates.map((part) => (
                        <SvgText key={part} x={PAD.left + part * plot} y={HEIGHT - 8} fontSize={12} fontFamily="system-ui" fill={colors.secondaryText} textAnchor={part === 0 ? "start" : part === 1 ? "end" : "middle"}>
                            {dateText(new Date(first + span * part), years ? "MMM yyyy" : "d MMM")}
                        </SvgText>
                    ))}
                </Svg>
            ) : null}
        </View>
    );
}
