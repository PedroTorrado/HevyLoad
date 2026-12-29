import assert from "node:assert/strict";
import { test } from "node:test";
import { matchSaved } from "./import-match.ts";

const file = (title, time) => ({ title, start_time: new Date(time), sets: [{ exercise_title: title }] });
const saved = (id, title, start_time) => ({ id, title, start_time });
const ids = (...values) => [...matchSaved(...values).values()].map((workout) => workout.id);

test("a workout that was saved with its seconds is not added again from Hevy's file", () => {
    assert.deepEqual(ids([file("Upper", "2026-12-28T10:00:00Z")], [saved("a", "Upper", "2026-12-28T10:00:41+00:00")], false), ["a"]);
    assert.deepEqual(ids([file("Upper", "2026-12-28T10:01:00Z")], [saved("a", "Upper", "2026-12-28T10:00:41+00:00")], false), []);
});

test("a run from Strava joins the closest run of that day, and never a strength workout", () => {
    const day = [saved("gym", "Legs", "2026-12-28T07:10:00Z"), saved("early", "Easy run", "2026-12-28T07:04:00Z"), saved("late", "Evening Run", "2026-12-28T18:00:00Z")];
    assert.deepEqual(ids([file("Morning", "2026-12-28T07:12:00Z")], day, true), ["early"]);
    assert.deepEqual(ids([file("Morning", "2026-12-28T07:12:00Z")], day, false), []);
    assert.deepEqual(ids([file("Morning", "2026-12-27T07:12:00Z")], day, true), []);
    assert.deepEqual(ids([file("Morning", "2026-12-28T07:12:00Z")], [saved("belt", "Treadmill", "2026-12-28T07:00:41Z")], true), ["belt"]);
});

test("two runs in a file never join the same saved run", () => {
    assert.deepEqual(ids([file("One", "2026-12-28T07:00:00Z"), file("Two", "2026-12-28T09:00:00Z")], [saved("a", "Run", "2026-12-28T07:05:00Z")], true), ["a"]);
});
