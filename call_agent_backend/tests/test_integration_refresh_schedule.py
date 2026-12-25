from datetime import datetime

import pytest

from routers.integration_refresh import next_time


@pytest.mark.parametrize("zone,times,now,expected", [
    ("Asia/Kolkata", ["03:00", "15:30"], "2026-12-22T07:00", "2026-12-22T10:00"),
    ("Asia/Kolkata", ["03:00"], "2026-12-22T07:00", "2026-12-22T21:30"),
    # Skip the missing spring time and run only once in the repeated autumn hour.
    ("America/New_York", ["02:30"], "2026-03-08T05:00", "2026-03-09T06:30"),
    ("America/New_York", ["01:30"], "2026-11-01T05:31", "2026-11-02T06:30"),
])
def test_next_run_uses_workspace_clock(zone, times, now, expected):
    assert next_time({"zone": zone, "times": times}, datetime.fromisoformat(now)) == datetime.fromisoformat(expected)
