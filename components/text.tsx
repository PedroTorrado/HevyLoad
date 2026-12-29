import { StyleSheet, Text as PlainText, type TextProps, type TextStyle } from "react-native";
import { NUMBERS, useTheme } from "../lib/theme";

/** A small screen: always dark, whatever is around it. */
export const DISPLAY = { back: "#0E0E10", lit: "#FF5436" };

/** Text as the chosen look prints it. Use this one instead of React Native's own. */
export function Text({ style, ...props }: TextProps) {
    const { look } = useTheme();
    const hardware = look.build === "hardware", display = look.numbers === "display";
    if (!hardware && !display) return <PlainText {...props} style={style} />;

    const { fontFamily, fontSize = 14, fontWeight, textTransform }: TextStyle = StyleSheet.flatten(style) ?? {};
    let extra: TextStyle | null = null;
    if (fontFamily === NUMBERS) {
        // Only the big numbers get a screen of their own: many small ones would be too much.
        if (display && fontSize >= 34) {
            // These digits are wider than the usual ones, so the biggest shrink to stay inside a ring, and long ones to stay in a tile.
            const long = String(props.children).length;
            const size = Math.round(fontSize * (fontSize >= 50 ? (long > 2 ? 0.7 : 0.85) : long > 7 ? 0.88 : 1));
            extra = { fontSize: size, lineHeight: Math.round(size * 1.2), color: DISPLAY.lit, backgroundColor: DISPLAY.back, borderRadius: 6, paddingHorizontal: Math.round(size * 0.2), overflow: "hidden", maxWidth: 360 };
        }
    } else if (hardware) {
        const bold = Number(fontWeight) >= 600 || fontWeight === "bold";
        // Text that can be copied keeps its capitals, because they would be lost in the copy.
        extra = { textTransform: textTransform ?? (props.selectable ? "none" : "lowercase"), fontWeight: fontSize >= 24 ? "300" : bold ? "600" : "400" };
    }
    return <PlainText {...props} style={[style, extra]} />;
}
