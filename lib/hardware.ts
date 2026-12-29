import type { ViewStyle } from "react-native";
import { useTheme } from "./theme";

/** Shapes of the "Hardware" build: keys that go down, and panels set into a casing. Null in the usual build. */
export function useHardware() {
    const { look, isDark, colors } = useTheme();
    if (look.build !== "hardware") return null;
    const edge = isDark ? "#000000" : colors.control;
    const shine = (color?: string) => `rgba(255,255,255,${isDark || color ? 0.16 : 0.9})`;
    return {
        /** A key, or with `color` one that is lit or printed in that colour. */
        key: (down: boolean, color?: string): ViewStyle => ({
            borderRadius: 7, borderWidth: 1, borderColor: edge, backgroundColor: color ?? colors.surface,
            transform: [{ translateY: down ? 2 : 0 }],
            boxShadow: down ? "inset 0 1px 3px rgba(0,0,0,0.4)" : `inset 0 1px 0 ${shine(color)}, 0 3px 0 ${edge}`,
        }),
        panel: { borderRadius: 10, borderWidth: 1, borderColor: edge, boxShadow: `inset 0 1px 0 ${shine()}` } as ViewStyle,
        /** Bars and pads lose their round ends. */
        corner: { borderRadius: 2 } as ViewStyle,
        pad: { borderRadius: 7 } as ViewStyle,
    };
}

/** A dashed line that shows `lit` of `count` lamps along `length`. */
export function lamps(length: number, count: number, lit = count) {
    const step = length / count;
    return lit > 0 ? `${`${step * 0.66} ${step * 0.34} `.repeat(lit)}0 ${length}` : `0 ${length}`;
}
