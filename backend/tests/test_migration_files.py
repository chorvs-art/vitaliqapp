"""File-level guards for supabase/ that need no database. The behaviour of the migrations is
tested against real PostgreSQL in tests/postgres/; these only stop known-dangerous text from
coming back."""

from __future__ import annotations

import re
from pathlib import Path

SUPABASE = Path(__file__).resolve().parents[2] / "supabase"
MIGRATIONS = sorted((SUPABASE / "migrations").glob("[0-9][0-9][0-9][0-9]_*.sql"))


def _strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return "\n".join(line.split("--", 1)[0] for line in text.splitlines())


def test_run_all_contains_no_executable_sql() -> None:
    text = (SUPABASE / "run-all.sql").read_text(encoding="utf-8")
    assert _strip_comments(text).strip() == ""
    assert "DEPRECATED" in text
    assert "supabase/migrations/" in text


def test_migrations_are_numbered_without_gaps() -> None:
    numbers = [int(p.name[:4]) for p in MIGRATIONS]
    assert numbers == list(range(1, len(numbers) + 1))
    assert len(numbers) >= 11


def test_latest_downsample_definition_is_not_the_merging_one() -> None:
    defining = [p for p in MIGRATIONS if "function public.downsample_old_readings" in p.read_text("utf-8")]
    assert defining, "no migration defines downsample_old_readings"
    latest = _strip_comments(defining[-1].read_text(encoding="utf-8")).lower()
    body = latest[latest.index("function public.downsample_old_readings") :]
    body = body[: body.index("$fn$;")]
    if "delete from" in body or "avg(" in body:
        # Only the stream-aware version (0015) may delete or average: it must group by stream_key,
        # skip rows without one, and never touch sleep sessions or heart-rate series records.
        assert "r.stream_key is not null" in body
        assert "group by 1, 2, 3, 4, 5" in body and "r.stream_key, r.metric, r.quality" in body
        assert "'sleepsession'" not in body and "'heartrate'" not in body


def test_security_migrations_have_no_data_changing_statements() -> None:
    for name in ("0009", "0010", "0011"):
        [path] = [p for p in MIGRATIONS if p.name.startswith(name)]
        code = _strip_comments(path.read_text(encoding="utf-8")).lower()
        for forbidden in (
            r"\bdelete\s+from\b",
            r"\btruncate\b",
            r"\bupdate\s+public\.",
            r"\bdrop\s+table\b",
            r"\binsert\s+into\b",
            r"\bdisable\s+row\s+level\s+security\b",
            r"\bgrant\b",
        ):
            assert not re.search(forbidden, code), f"{path.name}: {forbidden}"


def test_0012_only_revokes_and_only_postgres_public_defaults() -> None:
    [path] = [p for p in MIGRATIONS if p.name.startswith("0012")]
    code = _strip_comments(path.read_text(encoding="utf-8")).lower()
    for forbidden in (
        r"\bgrant\b",
        r"\bdelete\s+from\b",
        r"\bupdate\s+public\.",
        r"\binsert\s+into\b",
        r"\bdrop\b",
        r"\bcreate\b",
        r"\bdisable\s+row\s+level\s+security\b",
        r"supabase_admin",
        r"\bfrom\s+public\b",  # PUBLIC privileges are not touched by 0012
    ):
        assert not re.search(forbidden, code), forbidden
    defaults = re.findall(r"alter\s+default\s+privileges[^;]*;", code)
    assert len(defaults) == 2
    for statement in defaults:
        assert re.search(r"for\s+role\s+postgres\s+in\s+schema\s+public\s+revoke\b", statement), statement
        assert "functions" not in statement


def test_0013_avoids_workarounds_and_weak_randomness() -> None:
    [path] = [p for p in MIGRATIONS if p.name.startswith("0013")]
    code = _strip_comments(path.read_text(encoding="utf-8")).lower()
    for forbidden in (
        r"#variable_conflict",
        r"\brandom\(\)",
        r"\bdblink\b",
        r"\bdelete\s+from\b",
        r"\btruncate\b",
        r"\bdrop\s+table\b",
        r"\balter\s+table\b",
        r"\bexecute\s+format\b",  # no dynamic SQL
    ):
        assert not re.search(forbidden, code), forbidden
    assert re.findall(r"\bdrop\s+function\b[^;]*;", code) == [
        "drop function if exists public.redeem_invite(text);"
    ]
    assert "extensions.gen_random_bytes(5)" in code
    for fn in ("issue_invite(public.metric_key[], text, interval)", "redeem_invite(text)"):
        assert f"revoke all on function public.{fn} from public, anon;" in code
        assert f"grant execute on function public.{fn} to authenticated;" in code
