/** Everything a lifter can change about how the app looks. Each choice is a light and a dark version of the same idea. */

/** Background, text and plain shapes. Slate is what the app starts with, so it changes nothing. */
export const PALETTES = {
    slate: { light: {}, dark: {} },
    sand: {
        light: { background: "#F4F0E8", surface: "#FEFCF8", card: "#FEFCF8", secondaryBackground: "#F9F6F0", text: "#43352A", shape: "#756352", rule: "#CABDAC", secondaryText: "#665A4E", accentText: "#665A4E", border: "#DED4C6", control: "#8B7E70", primary: "#43352A", secondary: "#E3DACC" },
        dark: { background: "#15110D", surface: "#251F19", card: "#251F19", secondaryBackground: "#1D1813", text: "#FAF5EE", shape: "#DACBB9", rule: "#5C4F42", secondaryText: "#BFB2A3", accentText: "#BFB2A3", border: "#40362C", control: "#94877A", primary: "#FAF5EE", secondary: "#3A3027" },
    },
    plum: {
        light: { background: "#F4EFF6", surface: "#FEFBFF", card: "#FEFBFF", secondaryBackground: "#F9F5FB", text: "#3D2B4C", shape: "#6F577F", rule: "#C7B8D0", secondaryText: "#61546B", accentText: "#61546B", border: "#DCCFE3", control: "#897A94", primary: "#3D2B4C", secondary: "#E3D7E9" },
        dark: { background: "#130D18", surface: "#241B2B", card: "#241B2B", secondaryBackground: "#1B1422", text: "#FAF5FD", shape: "#D6C4E0", rule: "#584765", secondaryText: "#BCADC6", accentText: "#BCADC6", border: "#3D3047", control: "#93829F", primary: "#FAF5FD", secondary: "#382B42" },
    },
    moss: {
        light: { background: "#EFF2EA", surface: "#FBFDF8", card: "#FBFDF8", secondaryBackground: "#F5F7F1", text: "#2F3A2B", shape: "#5E6B55", rule: "#B9C3AE", secondaryText: "#566050", accentText: "#566050", border: "#D2DAC9", control: "#7E8976", primary: "#2F3A2B", secondary: "#D9E0D0" },
        dark: { background: "#0E120C", surface: "#1D231A", card: "#1D231A", secondaryBackground: "#161B13", text: "#F6FAF2", shape: "#C9D4BE", rule: "#4B5743", secondaryText: "#B0BCA6", accentText: "#B0BCA6", border: "#343D2E", control: "#86917C", primary: "#F6FAF2", secondary: "#2E3728" },
    },
    iron: {
        light: { background: "#F1F1F1", surface: "#FDFDFD", card: "#FDFDFD", secondaryBackground: "#F7F7F7", text: "#3A3A3A", shape: "#666666", rule: "#BFBFBF", secondaryText: "#5C5C5C", accentText: "#5C5C5C", border: "#D6D6D6", control: "#828282", primary: "#3A3A3A", secondary: "#DCDCDC" },
        dark: { background: "#000000", surface: "#1A1A1A", card: "#1A1A1A", secondaryBackground: "#101010", text: "#F7F7F7", shape: "#CFCFCF", rule: "#4A4A4A", secondaryText: "#B3B3B3", accentText: "#B3B3B3", border: "#333333", control: "#8A8A8A", primary: "#F7F7F7", secondary: "#2C2C2C" },
    },
} as const;

/**
 * Strength, running and mixed. Every set has been checked so its three colours can be told apart by colour-blind
 * people too. Green is in none of them: it always means done.
 */
export const SESSION_COLORS = {
    classic: { light: { tint: "#0066D6", run: "#B85600", mixed: "#0C9A89" }, dark: { tint: "#1F8CFF", run: "#E0812F", mixed: "#0E9F8E" } },
    dusk: { light: { tint: "#6D3BC9", run: "#C2570A", mixed: "#0E8FA0" }, dark: { tint: "#9A6BFF", run: "#E0812F", mixed: "#12A3A3" } },
    candy: { light: { tint: "#C21E6B", run: "#A06A00", mixed: "#2B7BD6" }, dark: { tint: "#E8539A", run: "#C08A00", mixed: "#3D8BFF" } },
    berry: { light: { tint: "#5B3FC4", run: "#C2255C", mixed: "#A06A00" }, dark: { tint: "#8F63F0", run: "#E8539A", mixed: "#C08A00" } },
} as const;

/** Lettering for the big numbers. They are all narrow, so a long number fits whichever is chosen. */
export const NUMBER_STYLES = {
    tall: { family: "BarlowCondensed", file: require("@expo-google-fonts/barlow-condensed/600SemiBold/BarlowCondensed_600SemiBold.ttf") },
    stencil: { family: "BigShouldersStencil", file: require("@expo-google-fonts/big-shoulders-stencil/800ExtraBold/BigShouldersStencil_800ExtraBold.ttf") },
    scoreboard: { family: "Jersey15", file: require("@expo-google-fonts/jersey-15/400Regular/Jersey15_400Regular.ttf") },
    chalk: { family: "CaveatBrush", file: require("@expo-google-fonts/caveat-brush/400Regular/CaveatBrush_400Regular.ttf") },
} as const;

/** What stands on the green circle of a session that is done. */
export const DONE_MARKS = { tick: "checkmark", star: "star", flame: "flame", bolt: "flash", rocket: "rocket", paw: "paw" } as const;

export interface Look {
    palette: keyof typeof PALETTES;
    sessions: keyof typeof SESSION_COLORS;
    numbers: keyof typeof NUMBER_STYLES;
    done: keyof typeof DONE_MARKS;
}

export const FIRST_LOOK: Look = { palette: "slate", sessions: "classic", numbers: "tall", done: "tick" };

const CHOICES = { palette: PALETTES, sessions: SESSION_COLORS, numbers: NUMBER_STYLES, done: DONE_MARKS };

/** A saved look, with anything missing or no longer offered put back to how the app starts. */
export function readLook(saved: string | null): Look {
    let found: Partial<Record<keyof Look, string>> = {};
    try { found = JSON.parse(saved ?? "") ?? {}; } catch { /* nothing saved yet */ }
    const look: Record<string, string> = { ...FIRST_LOOK };
    for (const part of Object.keys(CHOICES) as (keyof Look)[]) {
        const value = found[part];
        if (typeof value === "string" && Object.hasOwn(CHOICES[part], value)) look[part] = value;
    }
    return look as unknown as Look;
}

/** A new look with every part different from the one now. */
export function surpriseLook(now: Look): Look {
    const look: Record<string, string> = {};
    for (const part of Object.keys(CHOICES) as (keyof Look)[]) {
        const others = Object.keys(CHOICES[part]).filter((name) => name !== now[part]);
        look[part] = others[Math.floor(Math.random() * others.length)];
    }
    return look as unknown as Look;
}
