"""Reads runs from Garmin Connect on this PC. It only ever reads, and it talks to nobody but Garmin.

    garmin.py login            one-time sign-in; the password is not saved, only Garmin's login token
    garmin.py runs --days 14   prints recent runs as JSON, ready for import.sql
    garmin.py logout           deletes the saved token
    garmin.py app-login        the same sign-in, driven by the app through api.js

The token is kept in ~/.hevyload-garmin, outside the project, so it can't be committed.
"""

import argparse
import getpass
import json
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

HOME = Path.home() / ".hevyload-garmin"
TOKEN = HOME / "garmin_tokens.json"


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

    HOME.mkdir(exist_ok=True)
    print("Sign in to Garmin Connect. Your password goes only to Garmin and is not saved.\n")
    garmin = Garmin(input("Garmin email: ").strip(), getpass.getpass("Password (hidden while you type): "),
                    prompt_mfa=lambda: input("Code Garmin sent you: ").strip())
    garmin.login()
    garmin.client.dump(str(TOKEN))
    print("\nConnected. You can close this and tell Claude to update.")


def app_login() -> None:
    """Sign in with details sent as JSON lines on standard input, answering with JSON lines."""
    from garminconnect import Garmin
    from garminconnect.exceptions import GarminConnectAuthenticationError, GarminConnectTooManyRequestsError

    def say(**message) -> None:
        print(json.dumps(message), flush=True)

    asked = False

    def ask_code() -> str:
        nonlocal asked
        asked = True
        say(status="code")
        return json.loads(sys.stdin.readline())["code"]

    try:
        details = json.loads(sys.stdin.readline())
        garmin = Garmin(details["email"], details["password"], prompt_mfa=ask_code)
        garmin.login()
        garmin.client.dump(str(TOKEN))
        say(status="connected")
    except GarminConnectTooManyRequestsError:
        say(status="error", reason="wait")
    except GarminConnectAuthenticationError:
        say(status="error", reason="code" if asked else "credentials")
    except Exception:  # Never echo the error: it could repeat what was typed.
        say(status="error", reason="failed")


def connect():
    from garminconnect import Garmin

    if not TOKEN.exists():
        sys.exit("Not signed in to Garmin. Run: garmin.py login")
    garmin = Garmin()
    garmin.login(str(TOKEN))
    garmin.client.dump(str(TOKEN))  # Garmin renews the token as it is used.
    return garmin


def runs(days: int) -> None:
    garmin = connect()
    today = date.today()
    found = []
    for activity in garmin.get_activities_by_date((today - timedelta(days=days)).isoformat(), today.isoformat(), "running"):
        laps = (garmin.get_activity_splits(str(activity["activityId"])) or {}).get("lapDTOs") or []
        if run := to_run(activity, laps):
            found.append(run)
    print(json.dumps(found, ensure_ascii=True))


def main() -> None:
    parser = argparse.ArgumentParser(description="Read runs from Garmin Connect")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("login")
    commands.add_parser("logout")
    commands.add_parser("app-login")
    commands.add_parser("runs").add_argument("--days", type=int, default=14)
    args = parser.parse_args()
    if args.command == "app-login":
        return app_login()
    if args.command == "logout":
        TOKEN.unlink(missing_ok=True)
        print("Signed out on this PC.")
        return
    try:
        login() if args.command == "login" else runs(args.days)
    except KeyboardInterrupt:
        sys.exit("\nStopped.")
    except Exception as error:  # A short reason is more use here than a stack trace.
        sys.exit(f"\nGarmin: {error}")


if __name__ == "__main__":
    main()
