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
    aluminium: {
        light: { background: "#E2E2DE", surface: "#F3F3F0", card: "#F3F3F0", secondaryBackground: "#EAEAE6", text: "#1C1C1E", shape: "#3A3A3D", rule: "#8E8E8A", secondaryText: "#55555A", accentText: "#55555A", border: "#BDBDB8", control: "#7C7C7A", primary: "#1C1C1E", secondary: "#CBCBC6", error: "#C20013", success: "#14692B", suggestion: "#FFD94A" },
        dark: { background: "#141416", surface: "#2A2A2D", card: "#2A2A2D", secondaryBackground: "#1D1D20", text: "#F2F2EE", shape: "#D6D6D2", rule: "#5A5A5E", secondaryText: "#B2B2B0", accentText: "#B2B2B0", border: "#3C3C40", control: "#8A8A8C", primary: "#F2F2EE", secondary: "#38383D" },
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
    knobs: { light: { tint: "#1558C0", run: "#D63E0A", mixed: "#0A9080" }, dark: { tint: "#3F8CFF", run: "#FF5A2B", mixed: "#00A3AD" } },
} as const;

/**
 * Sleep, heart and energy on the Health page. There is a set for each set of session colours, so that none of them
 * looks like a session or like done.
 */
export const HEALTH_COLORS = {
    classic: { light: { sleep: "#6D28C9", heart: "#C41E63", energy: "#0089BD" }, dark: { sleep: "#A97BFF", heart: "#FF5C8D", energy: "#36C5F0" } },
    dusk: { light: { sleep: "#23409E", heart: "#C41E63", energy: "#2684E0" }, dark: { sleep: "#6F8FEA", heart: "#FF6A8E", energy: "#5CCBFF" } },
    candy: { light: { sleep: "#6D28C9", heart: "#A8321E", energy: "#008A96" }, dark: { sleep: "#A97BFF", heart: "#FF7A62", energy: "#35CFD8" } },
    berry: { light: { sleep: "#0F5180", heart: "#A839DE", energy: "#028A9B" }, dark: { sleep: "#4C9BFF", heart: "#E9A0FF", energy: "#22C7B2" } },
    knobs: { light: { sleep: "#6D28C9", heart: "#B5186A", energy: "#0084B8" }, dark: { sleep: "#B08AFF", heart: "#FF5FA8", energy: "#4CCBF5" } },
} as const satisfies Record<keyof typeof SESSION_COLORS, unknown>;

/** Lettering for the big numbers. They are all narrow, so a long number fits whichever is chosen. */
export const NUMBER_STYLES = {
    tall: { family: "BarlowCondensed", file: require("@expo-google-fonts/barlow-condensed/600SemiBold/BarlowCondensed_600SemiBold.ttf") },
    stencil: { family: "BigShouldersStencil", file: require("@expo-google-fonts/big-shoulders-stencil/800ExtraBold/BigShouldersStencil_800ExtraBold.ttf") },
    scoreboard: { family: "Jersey15", file: require("@expo-google-fonts/jersey-15/400Regular/Jersey15_400Regular.ttf") },
    chalk: { family: "CaveatBrush", file: require("@expo-google-fonts/caveat-brush/400Regular/CaveatBrush_400Regular.ttf") },
    /** Digits only, on a small screen when they are big. Letters are in the usual lettering. */
    display: { family: "HevyDisplay", file: require("../assets/fonts/Display.ttf") },
} as const;

/** What stands on the green circle of a session that is done. */
export const DONE_MARKS = { tick: "checkmark", star: "star", flame: "flame", bolt: "flash", rocket: "rocket", paw: "paw" } as const;

/** How things are made: soft and round, or with keys, lamps and printed labels like a machine. */
export const BUILDS = { soft: {}, hardware: {} } as const;

export interface Look {
    build: keyof typeof BUILDS;
    palette: keyof typeof PALETTES;
    sessions: keyof typeof SESSION_COLORS;
    numbers: keyof typeof NUMBER_STYLES;
    done: keyof typeof DONE_MARKS;
}

export const FIRST_LOOK: Look = { build: "soft", palette: "slate", sessions: "classic", numbers: "tall", done: "tick" };

/** Whole looks that go together, set with one tap. */
export const READY_LOOKS = {
    original: FIRST_LOOK,
    machine: { build: "hardware", palette: "aluminium", sessions: "knobs", numbers: "display", done: "tick" },
} as const satisfies Record<string, Look>;

const CHOICES = { build: BUILDS, palette: PALETTES, sessions: SESSION_COLORS, numbers: NUMBER_STYLES, done: DONE_MARKS };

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
