export const BAR_WEIGHT_KG = 20;

export interface Plate {
    weight: number;
    color: string;
    height: number;
    width: number;
}

const PLATES: Plate[] = [
    { weight: 25, color: "#FF3B30", height: 72, width: 14 },
    { weight: 20, color: "#0A84FF", height: 72, width: 13 },
    { weight: 15, color: "#FFCC00", height: 62, width: 12 },
    { weight: 10, color: "#4CD964", height: 52, width: 11 },
    { weight: 5, color: "#FFFFFF", height: 40, width: 9 },
    { weight: 2.5, color: "#888888", height: 32, width: 7 },
    { weight: 1.25, color: "#666666", height: 26, width: 6 },
];

/** Plates for one side of a 20 kg bar, heaviest first, using the lifter's preferred big plate. */
export function platesPerSide(totalKg: number, bigPlate: 20 | 25): Plate[] {
    let remaining = Math.max(0, totalKg - BAR_WEIGHT_KG) / 2;
    const plates: Plate[] = [];
    for (const plate of PLATES) {
        if (plate.weight > 15 && plate.weight !== bigPlate) continue;
        while (remaining >= plate.weight - 0.001) {
            plates.push(plate);
            remaining -= plate.weight;
        }
    }
    return plates;
}
