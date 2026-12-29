/** What Claude (or another assistant) needs to know to write a plan file. The app copies it from Plan file. */
export const PLAN_REQUEST = `Write my training plan as one JSON file for the HevyLoad app.

First ask me about my goals, the events I have entered and their dates, how many days a week I can train, my equipment, my current best lifts and runs, and any injuries. Never guess these. Then answer with only the JSON, in this shape:

{
  "name": "Spring strength and 10 km",
  "mode": "combined",
  "start_date": "2027-01-04",
  "duration_weeks": 12,
  "events": [{ "name": "City 10 km", "date": "2027-03-28", "location": "Riverside Park", "category": "Open" }],
  "overview": { "objective": "One sentence", "weekly_structure": "One sentence", "progression": "One sentence" },
  "sessions": [
    {
      "date": "2027-01-04", "mode": "weight_training", "title": "Lower strength",
      "details": {
        "exercises": [{ "name": "Squat (Barbell)", "sets": 4, "reps": "5", "load": "80 kg", "rpe": 7 }],
        "notes": "Optional"
      }
    },
    {
      "date": "2027-01-05", "mode": "running", "title": "Easy run",
      "details": { "distance_km": 6, "duration_minutes": 38, "pace": "6:10-6:30/km" }
    },
    {
      "date": "2027-03-22", "mode": "weight_training", "title": "Squat test",
      "details": { "exercises": [{ "name": "Squat (Barbell): build to a 3RM", "sets": 1, "reps": "3", "load": "100 kg" }] }
    },
    {
      "date": "2027-03-28", "mode": "running", "title": "10 km race",
      "details": { "distance_km": 10, "notes": "Target 52:00" }
    }
  ]
}

Rules:
- The plan's mode is running, weight_training, combined or other. A session's mode is running, weight_training, other or rest.
- Dates are YYYY-MM-DD. Every session falls between start_date and the end of the last week. Leave rest days out.
- Program strength by effort: give every lift a target rpe (8 means 2 reps in reserve), and a load that fits it as a guide.
- Weights are in kg, distances in km. Use the exercise names from the Hevy app, so finished workouts match the plan.
- HevyLoad makes my goals from the test sessions. For a lift, put "test" in the title, "3RM" (or 1RM, 5RM) in the exercise name, and the target weight in load. For a run, put the distance and "race" or "time trial" in the title, and "Target 52:00" in notes.
- Put "deload" or "taper" in the title of an easier week's sessions.
- "events" lists every race or competition, and may be empty. location, category and target are optional. For a race that isn't only a run, put my target time in target, like "1:10:00", and add a session on the day of the race: HevyLoad makes a goal from it.`;
