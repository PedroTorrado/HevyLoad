// Draws assets/fonts/Display.ttf: the seven-segment digits of the "Display" number style. Letters come from the usual lettering.
// Run again after a change: node scripts/make-display-font.mjs
import { Buffer } from "node:buffer";
import { writeFileSync } from "node:fs";

const EM = 1000, HEIGHT = 700, WIDTH = 372, THICK = 88, GAP = 9, SIDE = 34, SLANT = 0.09;
const half = THICK / 2, right = WIDTH - half, middle = HEIGHT / 2;

// Points run clockwise, as TrueType wants for filled shapes.
const across = (y) => [[half + GAP, y], [THICK + GAP, y + half], [WIDTH - THICK - GAP, y + half], [right - GAP, y], [WIDTH - THICK - GAP, y - half], [THICK + GAP, y - half]];
const upright = (x, from, to) => [[x, from + GAP], [x - half, from + half + GAP], [x - half, to - half - GAP], [x, to - GAP], [x + half, to - half - GAP], [x + half, from + half + GAP]];
const box = (x, y, size) => [[x, y], [x, y + size], [x + size, y + size], [x + size, y]];
const SEGMENTS = {
    a: across(HEIGHT - half), g: across(middle), d: across(half),
    f: upright(half, middle, HEIGHT - half), b: upright(right, middle, HEIGHT - half),
    e: upright(half, half, middle), c: upright(right, half, middle),
};
const DIGITS = ["abcdef", "bc", "abged", "abgcd", "fgbc", "afgcd", "afgedc", "abc", "abcdefg", "abcdfg"];
const whole = WIDTH + 2 * SIDE;
const glyphs = [
    { codes: [], width: whole, shapes: [] },
    { codes: [0x20, 0xa0], width: 190, shapes: [] },
    ...DIGITS.map((parts, digit) => ({ codes: [48 + digit], width: whole, shapes: [...parts].map((part) => SEGMENTS[part]) })),
    { codes: [0x3a], width: 180, shapes: [box(12, 470, 86), box(12, 144, 86)] },
    { codes: [0x2e, 0x2c], width: 160, shapes: [box(4, 0, 86)] },
    { codes: [0x2d, 0x2013, 0x2212], width: whole, shapes: [SEGMENTS.g] },
    { codes: [0x2f], width: 400, shapes: [[[20, 0], [250, HEIGHT], [330, HEIGHT], [100, 0]]] },
];

const bytes = (size, fill) => { const buffer = Buffer.alloc(size); fill(buffer); return buffer; };
const words = (...values) => bytes(values.length * 2, (buffer) => values.forEach((value, index) => buffer.writeUInt16BE(value & 0xffff, index * 2)));
const padded = (buffer) => Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4)]);

const drawn = glyphs.map(({ shapes }) => {
    if (!shapes.length) return { data: Buffer.alloc(0), box: [0, 0, 0, 0], points: 0, contours: 0 };
    const placed = shapes.map((shape) => shape.map(([x, y]) => [Math.round(x + SIDE + (y - middle) * SLANT), Math.round(y)]));
    const points = placed.flat(), xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    const frame = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    let end = -1;
    const steps = (values) => words(...values.map((value, index) => value - (index ? values[index - 1] : 0)));
    const data = padded(Buffer.concat([words(placed.length, ...frame), words(...placed.map((shape) => (end += shape.length))), words(0), Buffer.alloc(points.length, 1), steps(xs), steps(ys)]));
    return { data, box: frame, points: points.length, contours: placed.length };
});
const inked = drawn.filter((glyph) => glyph.points);
const edge = (index, pick) => pick(...inked.map((glyph) => glyph.box[index]));
const frame = [edge(0, Math.min), edge(1, Math.min), edge(2, Math.max), edge(3, Math.max)];

const map = glyphs.flatMap(({ codes }, index) => codes.map((code) => [code, index])).sort((one, other) => one[0] - other[0]);
const parts = [...map.map(([code, index]) => [code, code, index - code]), [0xffff, 0xffff, 1]];
const power = 2 ** Math.floor(Math.log2(parts.length));
const table4 = [parts.length * 2, power * 2, Math.log2(power), (parts.length - power) * 2, ...parts.map((part) => part[1]), 0, ...parts.map((part) => part[0]), ...parts.map((part) => part[2]), ...parts.map(() => 0)];

const names = [[1, "HevyLoad Display"], [2, "Regular"], [3, "HevyLoad Display 1.0"], [4, "HevyLoad Display"], [5, "Version 1.000"], [6, "HevyLoadDisplay"]];
let at = 0;
const text = names.map(([id, value]) => { const data = Buffer.from(value, "utf16le").swap16(); const record = words(3, 1, 0x409, id, data.length, at); at += data.length; return { data, record }; });

let offset = 0;
const tables = {
    "OS/2": bytes(96, (buffer) => {
        const put = (position, value) => buffer.writeUInt16BE(value & 0xffff, position);
        [[0, 4], [2, whole], [4, 400], [6, 5], [10, 650], [12, 600], [16, 75], [18, 650], [20, 600], [24, 350], [26, 50], [28, 300]].forEach(([position, value]) => put(position, value));
        buffer.writeUInt32BE(1, 42);
        buffer.write("HVLD", 58, "latin1");
        [[62, 0x40], [64, map[0][0]], [66, map[map.length - 1][0]], [68, 850], [70, -150], [72, 0], [74, 850], [76, 150], [86, 500], [88, HEIGHT], [92, 0x20], [94, 1]].forEach(([position, value]) => put(position, value));
        buffer.writeUInt32BE(1, 78);
    }),
    cmap: Buffer.concat([words(0, 1, 3, 1, 0, 12), words(4, 6 + table4.length * 2, 0, ...table4)]),
    glyf: Buffer.concat(drawn.map((glyph) => glyph.data)),
    head: bytes(54, (buffer) => {
        buffer.writeUInt32BE(0x10000, 0); buffer.writeUInt32BE(0x10000, 4); buffer.writeUInt32BE(0x5f0f3cf5, 12);
        buffer.writeUInt16BE(3, 16); buffer.writeUInt16BE(EM, 18);
        frame.forEach((value, index) => buffer.writeInt16BE(value, 36 + index * 2));
        buffer.writeUInt16BE(8, 46); buffer.writeInt16BE(2, 48); buffer.writeInt16BE(1, 50);
    }),
    hhea: words(1, 0, 850, -150, 0, whole, frame[0], 0, frame[2], 1, 0, 0, 0, 0, 0, 0, 0, glyphs.length),
    hmtx: words(...glyphs.flatMap(({ width }, index) => [width, drawn[index].box[0]])),
    loca: bytes((drawn.length + 1) * 4, (buffer) => drawn.forEach((glyph, index) => buffer.writeUInt32BE(offset += glyph.data.length, (index + 1) * 4))),
    maxp: words(1, 0, glyphs.length, Math.max(...drawn.map((glyph) => glyph.points)), Math.max(...drawn.map((glyph) => glyph.contours)), 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0),
    name: Buffer.concat([words(0, names.length, 6 + names.length * 12), ...text.map((item) => item.record), ...text.map((item) => item.data)]),
    post: bytes(32, (buffer) => buffer.writeUInt32BE(0x30000, 0)),
};

const sum = (buffer) => { let total = 0; for (let index = 0; index < buffer.length; index += 4) total = (total + buffer.readUInt32BE(index)) >>> 0; return total; };
const tags = Object.keys(tables), near = 2 ** Math.floor(Math.log2(tags.length));
let place = 12 + tags.length * 16;
const records = tags.map((tag) => bytes(16, (buffer) => {
    buffer.write(tag, 0, "latin1"); buffer.writeUInt32BE(sum(padded(tables[tag])), 4); buffer.writeUInt32BE(place, 8); buffer.writeUInt32BE(tables[tag].length, 12);
    place += padded(tables[tag]).length;
}));
const font = Buffer.concat([words(0x0001, 0, tags.length, near * 16, Math.log2(near), (tags.length - near) * 16), ...records, ...tags.map((tag) => padded(tables[tag]))]);
font.writeUInt32BE((0xb1b0afba - sum(font)) >>> 0, font.readUInt32BE(12 + tags.indexOf("head") * 16 + 8) + 8);
writeFileSync(new URL("../assets/fonts/Display.ttf", import.meta.url), font);
console.log(`Display.ttf, ${font.length} bytes, ${glyphs.length} glyphs`);
