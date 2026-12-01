"""The server's consent rules and the app's purpose text must describe the same agreement.

``app/domain/consent.py`` decides what can be agreed to; ``src/sync/consent-text.ts`` is what the
person reads. If the wording version or a source's metrics change on one side only, the app would
record agreement to something the server does not offer (refused), or the server would accept
agreement to text the person never saw. This test reads the TypeScript source directly.
"""

from __future__ import annotations

import re
from pathlib import Path

from app.domain.consent import CURRENT_PURPOSE_VERSION, PROVIDER_METRICS

TEXT = (Path(__file__).resolve().parents[2] / "src" / "sync" / "consent-text.ts").read_text(encoding="utf-8")


def _list(source: str) -> set[str]:
    return set(re.findall(r"'([A-Za-z]+)'", source))


def test_purpose_version_is_the_one_the_app_shows() -> None:
    match = re.search(r"export const CONSENT_PURPOSE_VERSION = '([^']+)';", TEXT)
    assert match is not None
    assert match.group(1) == CURRENT_PURPOSE_VERSION


def test_each_source_offers_the_same_metrics_on_both_sides() -> None:
    hc = re.search(r"const HC_METRICS: HealthMetricKey\[\] = \[(.*?)\];", TEXT, re.S)
    assert hc is not None
    app: dict[str, set[str]] = {}
    for provider, metrics in re.findall(
        r"provider: '([a-z_]+)',.*?metrics: (HC_METRICS|\[[^\]]*\])", TEXT, re.S
    ):
        app[provider] = _list(hc.group(1)) if metrics == "HC_METRICS" else _list(metrics)
    assert app == {p: set(m) for p, m in PROVIDER_METRICS.items()}
