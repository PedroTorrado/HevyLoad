import assert from "node:assert/strict";
import { test } from "node:test";
import { betterLoad, guideLoad, repsInReserve } from "./effort.ts";

test("a target RPE becomes reps in reserve", () => {
    assert.equal(repsInReserve({ reps: "5", rpe: 8 }), "2");
    assert.equal(repsInReserve({ reps: "6-8", rpe: 7.5 }), "2–3");
    assert.equal(repsInReserve({ reps: "10/side", rpe: 6 }), "4");
    assert.equal(repsInReserve({ reps: "1", rpe: 10 }), "0");
});

test("time, distance and a missing RPE have no reps in reserve", () => {
    for (const reps of ["500 m", "20-30s", "15-20 min", "windows", undefined]) assert.equal(repsInReserve({ reps, rpe: 8 }), null);
    assert.equal(repsInReserve({ reps: "5" }), null);
});

test("a plain weight is a guide once there is an RPE", () => {
    assert.deepEqual(guideLoad({ load: "135 kg", rpe: 7.5 }), { text: "135 kg", isGuide: true });
    assert.deepEqual(guideLoad({ load: "150-155 kg, no straps", rpe: 7 }), { text: "150-155 kg, no straps", isGuide: true });
    assert.deepEqual(guideLoad({ load: "135 kg" }), { text: "135 kg", isGuide: false });
    assert.deepEqual(guideLoad({ load: "2x20 kg", rpe: 7 }), { text: "2x20 kg", isGuide: false });
});

test("the RPE written in a load is not shown twice", () => {
    assert.equal(guideLoad({ load: "RPE 7", rpe: 7 }).text, "");
    assert.equal(guideLoad({ load: "RPE 7-8, heavier than January", rpe: 7.5 }).text, "Heavier than January");
    assert.deepEqual(guideLoad({ load: "75 kg est. (RPE 8)", rpe: 8 }), { text: "75 kg est.", isGuide: false });
    assert.equal(guideLoad({ load: "~60-67.5 kg, RPE 8.5", rpe: 8.5 }).text, "~60-67.5 kg");
    assert.equal(guideLoad({ load: "Heavy, RPE 8, no misses", rpe: 8 }).text, "Heavy, no misses");
});

test("a weight that doesn't fit the max gets a better one", () => {
    const back = { reps: "5", load: "72.5 kg", rpe: 7 };
    assert.equal(betterLoad(back, 102.3), 80);
    assert.equal(betterLoad({ ...back, load: "77.5 kg" }, 102.3), null);
    assert.equal(betterLoad({ reps: "8-10", load: "90 kg", rpe: 8 }, 100), 67.5);
    assert.equal(betterLoad({ reps: "3", load: "80-90 kg", rpe: 8 }, 100), null);
    for (const lift of [{ ...back, load: "Heavy" }, { ...back, load: "72.5 kg, no straps" }, { ...back, reps: "30 s" }, { ...back, rpe: undefined }, { ...back, reps: "12", rpe: 7 }]) assert.equal(betterLoad(lift, 100), null);
});
