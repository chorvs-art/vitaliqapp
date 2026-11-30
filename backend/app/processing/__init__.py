"""Server-side deterministic processing (System Map "Intelligence", nightly worker).

This is the target server algorithm: rolling 42-day mean / standard deviation baselines, at least
14 valid days, a three-day persistence rule and a three-metric pattern rule. It is deliberately
separate from the mobile on-device engine (``src/health/intelligence/``: 21-day median / MAD,
modified Z-score), which stays the offline implementation. The two are not equivalent.

No language model, retrieval or embedding is used here. Explanations are deterministic templates
that pass a safety gate (``explain.py``).
"""
