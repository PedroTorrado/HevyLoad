// The plan rules read strength from the reps that were possible, so easier planned sets don't look like lost strength.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { newDatabase } from "./new-database.mjs";

let db, user, squat;
const rows = async (sql, values) => (await db.query(sql, values)).rows;
/** The best estimate from these sets alone, each [kg, reps, rpe, set type]. */
async function best(...sets) {
    await rows("delete from workouts where user_id = $1", [user]);
    const [workout] = await rows("insert into workouts (user_id, title, start_time) values ($1, 'Legs', now() - interval '1 day') returning id", [user]);
    for (const [kg, reps, rpe = null, kind = "normal"] of sets) {
        await rows("insert into sets (user_id, workout_id, exercise_id, weight_kg, reps, rpe, set_type) values ($1, $2, $3, $4, $5, $6, $7)", [user, workout.id, squat, kg, reps, rpe, kind]);
    }
    const [row] = await rows("select plan_best_e1rm($1, plan_name_key('Squat (Barbell)'), now() - interval '42 days', now()) as kg", [user]);
    return row.kg === null ? null : Number(row.kg);
}

before(async () => {
    db = await newDatabase();
    [{ id: user }] = await rows("insert into auth.users (email) values ('lifter@example.com') returning id");
    [{ id: squat }] = await rows("insert into exercises (user_id, name) values ($1, 'Squat (Barbell)') returning id", [user]);
});
after(() => db?.close());

test("reps in reserve count as reps that were possible", async () => {
    assert.equal(await best([135, 5, 7.5]), 164.8);
    assert.equal(await best([140, 4, 8]), await best([140, 6]));
    assert.equal(await best([170, 1, 10]), 170);
});

test("a set without an RPE, or an easy one, counts as before", async () => {
    assert.equal(await best([135, 5]), 151.9);
    assert.equal(await best([135, 5, 4]), 151.9);
});

test("the RPE is left out where the formula stops being reliable, and warm-ups never count", async () => {
    assert.equal(await best([100, 10, 7]), await best([100, 10]));
    assert.equal(await best([200, 1, 8, "warmup"]), null);
});
