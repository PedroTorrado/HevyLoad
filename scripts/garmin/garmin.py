"""Talks to Garmin Connect for the app. It saves nothing here and talks to nobody but Garmin.

    garmin.py login   signs in: takes {"email", "password"}, then {"code"} if Garmin asks for one
    garmin.py read    takes {"token", "days"} and answers with recent runs, and each day's sleep, heart rate and stress
    garmin.py push    takes {"token", "workout", "date"}, puts that workout in the calendar and answers with its "workout_id"
    garmin.py remove  takes {"token", "workout_id"} and deletes that workout

All take JSON lines on standard input and answer with JSON lines. api.js and read.js run it, and store.js keeps the
tokens. Errors are never repeated in an answer, because they could contain what was typed.
"""

import json
import sys
from datetime import date, datetime, timedelta, timezone


def say(**message) -> None:
    print(json.dumps(message), flush=True)


def hear() -> dict:
    return json.loads(sys.stdin.readline())


def pace(seconds: float, km: float) -> str:
    per_km = round(seconds / km)
    return f"{per_km // 60}:{per_km % 60:02d} /km"


def km_splits(laps: list[dict]) -> list[dict]:
    """The watch's automatic 1 km laps. Any other kind of lap isn't a kilometre split, so it gives none."""
    laps = [lap for lap in laps if lap.get("distance") and lap.get("duration")]
    full = laps[:-1] if laps and laps[-1]["distance"] < 950 else laps
    if not full or any(not 950 <= lap["distance"] <= 1050 for lap in full):
        return []
    return [{"kilometer": i, "seconds": round(lap["duration"]), "pace": pace(lap["duration"], lap["distance"] / 1000)}
            for i, lap in enumerate(full, 1)]


def zones(activity: dict) -> list[int]:
    """Seconds in each of Garmin's five heart rate zones, easiest first."""
    seconds = [round(activity.get(f"hrTimeInZone_{zone}") or 0) for zone in range(1, 6)]
    return seconds if any(seconds) else []


def within(value, low: float, high: float):
    """Garmin sends -1 or 0 when the watch wasn't worn. The database refuses what is out of range, so it is left out."""
    return value if isinstance(value, (int, float)) and low <= value <= high else None


def clock(milliseconds) -> str | None:
    """The local time on the watch. Garmin gives it as if it were UTC, so it is kept without a time zone."""
    if not isinstance(milliseconds, (int, float)) or milliseconds <= 0:
        return None
    return datetime.fromtimestamp(milliseconds / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def read_days(garmin, first: date, last: date) -> list[dict]:
    """One entry for each day Garmin knows something about. A night belongs to the day it ends."""
    days: dict[str, dict] = {}

    def add(day, **values) -> None:
        values = {key: value for key, value in values.items() if value is not None}
        if day and values:
            days.setdefault(day, {"day": day}).update(values)

    while first <= last:  # Garmin limits how many days one request can cover.
        start, end = first.isoformat(), min(first + timedelta(days=27), last).isoformat()
        for row in garmin.get_sleep_daily(start, end) or []:
            night = row.get("values") or {}
            slept = within(night.get("totalSleepTimeInSeconds"), 1, 86400)
            if slept:
                add(row.get("calendarDate"), sleep_seconds=slept, deep_seconds=within(night.get("deepTime"), 0, 86400), rem_seconds=within(night.get("remTime"), 0, 86400),
                    awake_seconds=within(night.get("awakeTime"), 0, 86400), sleep_start=clock(night.get("localSleepStartTimeInMillis")), sleep_end=clock(night.get("localSleepEndTimeInMillis")))
        for row in garmin.get_rhr_daily(start, end) or []:
            rate = within(row.get("value"), 20, 200)
            add(row.get("calendarDate"), resting_hr=rate and round(rate))
        for row in garmin.get_daily_body_battery_stats(start, end) or []:
            battery = row.get("values") or {}
            add(row.get("calendarDate"), battery_high=within(battery.get("highBodyBattery"), 1, 100), battery_low=within(battery.get("lowBodyBattery"), 1, 100))
        for row in garmin.get_daily_stress_stats(start, end) or []:
            add(row.get("calendarDate"), stress=within((row.get("values") or {}).get("overallStressLevel"), 1, 100))
        for row in garmin.get_daily_steps(start, end) or []:
            add(row.get("calendarDate"), steps=within(row.get("totalSteps"), 1, 200000))
        for row in garmin.get_daily_intensity_minutes_stats(start, end) or []:
            add(row.get("calendarDate"), moderate_minutes=within(row.get("moderateValue"), 0, 1440), vigorous_minutes=within(row.get("vigorousValue"), 0, 1440))
        for row in garmin.get_daily_respiration_stats(start, end) or []:
            breaths = within(row.get("avgSleepRespiration"), 4, 60)
            add(row.get("calendarDate"), sleep_breaths=breaths and round(breaths, 1))
        for row in (garmin.get_daily_stats(start, end, "CALORIES") or {}).get("values") or []:
            burned = within((row.get("values") or {}).get("activeCalories"), 1, 20000)
            add(row.get("calendarDate"), active_kcal=burned and round(burned))
        for row in garmin.get_max_metrics_range(start, end) or []:
            best = row.get("generic") or {}
            add(best.get("calendarDate"), vo2max=within(best.get("vo2MaxPreciseValue") or best.get("vo2MaxValue"), 10, 99.9))
        first += timedelta(days=28)
    return [days[day] for day in sorted(days)]


def to_run(activity: dict, laps: list[dict]) -> dict | None:
    """One Garmin activity in the shape HevyLoad stores, or None when it isn't a usable run."""
    kind = (activity.get("activityType") or {}).get("typeKey") or ""
    metres, seconds = activity.get("distance") or 0, activity.get("duration") or 0
    if "running" not in kind or metres <= 0 or seconds <= 0:
        return None
    start = datetime.strptime(activity["startTimeGMT"][:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    elapsed = max(activity.get("elapsedDuration") or 0, seconds)
    data = {
        "garminId": activity["activityId"],
        "distanceKm": round(metres / 1000, 3),
        "durationSeconds": round(seconds),
        "averageHeartRate": activity.get("averageHR"),
        "maxHeartRate": activity.get("maxHR"),
        "averageSpeed": activity.get("averageSpeed"),
        "maxSpeed": activity.get("maxSpeed"),
        "elevationGain": activity.get("elevationGain"),
        "splits": km_splits(laps),
        "heartRateZones": zones(activity),
    }
    return {
        "title": activity.get("activityName") or "Run",
        "start_time": start.isoformat(),
        "end_time": (start + timedelta(seconds=round(elapsed))).isoformat(),
        "activity_data": {key: value for key, value in data.items() if value not in (None, [])},
    }


def login() -> None:
    from garminconnect import Garmin
    from garminconnect.exceptions import GarminConnectAuthenticationError, GarminConnectTooManyRequestsError

    asked = False

    def ask_code() -> str:
        nonlocal asked
        asked = True
        say(status="code")
        return hear()["code"]

    try:
        details = hear()
        garmin = Garmin(details["email"], details["password"], prompt_mfa=ask_code)
        garmin.login()
        if not garmin.client.di_refresh_token:  # Signed in, but with nothing that could be used again later.
            return say(status="error", reason="failed")
        say(status="connected", token=garmin.client.dumps())
    except GarminConnectTooManyRequestsError:
        say(status="error", reason="wait")
    except GarminConnectAuthenticationError:
        say(status="error", reason="code" if asked else "credentials")
    except Exception:
        say(status="error", reason="failed")


def with_token(work) -> None:
    """Signs in with the saved token, does the work, and answers with what it returns."""
    from garminconnect import Garmin
    from garminconnect.exceptions import GarminConnectAuthenticationError, GarminConnectTooManyRequestsError

    asked = hear()
    garmin = Garmin()

    def token() -> str:
        """Garmin replaces the token as it is used, so the newest one goes back even when something failed."""
        return garmin.client.dumps() if garmin.client.di_refresh_token else asked["token"]

    try:
        garmin.login(asked["token"])
        done = work(garmin, asked)
        say(status="ok", token=token(), **done)
    except GarminConnectTooManyRequestsError:
        say(status="error", reason="wait", token=token())
    except GarminConnectAuthenticationError:
        say(status="error", reason="renew", token=token())
    except Exception:
        say(status="error", reason="failed", token=token())


def read(garmin, asked: dict) -> dict:
    today, found = date.today(), []
    first = today - timedelta(days=asked["days"])
    for activity in garmin.get_activities_by_date(first.isoformat(), today.isoformat(), "running"):
        laps = (garmin.get_activity_splits(str(activity["activityId"])) or {}).get("lapDTOs") or []
        if run := to_run(activity, laps):
            found.append(run)
    return {"runs": found, "days": read_days(garmin, first, today)}


def push(garmin, asked: dict) -> dict:
    made = garmin.upload_workout(asked["workout"])["workoutId"]
    try:
        garmin.schedule_workout(made, asked["date"])
    except Exception:
        garmin.delete_workout(made)  # A workout without a day is no use, so it doesn't stay behind.
        raise
    return {"workout_id": made}


def remove(garmin, asked: dict) -> dict:
    from garminconnect.exceptions import GarminConnectNotFoundError

    try:
        garmin.delete_workout(asked["workout_id"])
    except GarminConnectNotFoundError:
        pass  # The person already deleted it in Garmin Connect.
    return {}


if __name__ == "__main__":
    command = sys.argv[1]
    login() if command == "login" else with_token({"read": read, "push": push, "remove": remove}[command])
