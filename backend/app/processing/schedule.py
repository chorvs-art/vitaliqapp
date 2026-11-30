"""When a user's nightly run is due: 03:00 in the user's own time zone (System Map)."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

RUN_LOCAL_TIME = time(3, 0)
DEFAULT_TZ = "Asia/Manila"


def user_zone(name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(name or DEFAULT_TZ)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo(DEFAULT_TZ)


def run_day(now: datetime, tz: ZoneInfo) -> date:
    """The day a run at ``now`` evaluates: the last complete local day."""
    return now.astimezone(tz).date() - timedelta(days=1)


def is_due(now: datetime, tz: ZoneInfo, last_run_day: date | None) -> bool:
    """Due once 03:00 local has passed and the previous local day has not been processed yet.
    A run missed at 03:00 (worker down) is picked up by the next tick, not skipped."""
    local = now.astimezone(tz)
    if local.time() < RUN_LOCAL_TIME:
        return False
    return last_run_day is None or last_run_day < run_day(now, tz)
