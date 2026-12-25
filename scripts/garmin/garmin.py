"""Talks to Garmin Connect for the app. It only ever reads, saves nothing, and talks to nobody but Garmin.

    garmin.py login   signs in: takes {"email", "password"}, then {"code"} if Garmin asks for one
    garmin.py runs    takes {"token", "days"} and answers with recent runs

Both take JSON lines on standard input and answer with JSON lines. api.js and sync.js run it, and store.js keeps the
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


def runs() -> None:
    from garminconnect import Garmin
    from garminconnect.exceptions import GarminConnectAuthenticationError, GarminConnectTooManyRequestsError

    asked = hear()
    garmin = Garmin()

    def token() -> str:
        """Garmin replaces the token as it is used, so the newest one goes back even when something failed."""
        return garmin.client.dumps() if garmin.client.di_refresh_token else asked["token"]

    try:
        garmin.login(asked["token"])
        today, found = date.today(), []
        first = today - timedelta(days=asked["days"])
        for activity in garmin.get_activities_by_date(first.isoformat(), today.isoformat(), "running"):
            laps = (garmin.get_activity_splits(str(activity["activityId"])) or {}).get("lapDTOs") or []
            if run := to_run(activity, laps):
                found.append(run)
        say(status="ok", token=token(), runs=found)
    except GarminConnectTooManyRequestsError:
        say(status="error", reason="wait", token=token())
    except GarminConnectAuthenticationError:
        say(status="error", reason="renew", token=token())
    except Exception:
        say(status="error", reason="failed", token=token())


if __name__ == "__main__":
    {"login": login, "runs": runs}[sys.argv[1]]()
