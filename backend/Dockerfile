# VITALIQ backend. One image, two processes: the API and the nightly worker.
#
# The image carries no configuration and no secret. Every value in
# deploy/staging/README.md section 6 is supplied by the host's secret store at run time, so the
# same build can be promoted from staging to production without being rebuilt.
#
#   API     uvicorn app.main:create_app --factory --host 0.0.0.0 --port $PORT --proxy-headers
#   Worker  python -m app.worker
#
# The worker needs a SESSION connection (direct, or Supabase's session pooler) because its
# single-pass lock is a session advisory lock. The transaction pooler will not hold it.

FROM python:3.12-slim AS base

# PYTHONDONTWRITEBYTECODE: no .pyc in a read-only layer. PYTHONUNBUFFERED: logs appear in the
# host's log stream immediately rather than when a buffer fills.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# psycopg[binary] bundles libpq, so no build toolchain and no libpq-dev are needed. Only the CA
# bundle is added, for sslmode=verify-full against Supabase.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Dependencies first, in their own layer: requirements.lock changes far less often than app/,
# so an ordinary code change reuses this layer.
COPY requirements.lock ./
RUN python -m pip install --require-hashes=false -r requirements.lock

# pyproject is needed for the editable-style install; tests/ and scripts/ are deliberately not
# copied, so nothing test-only can run in a deployed container.
COPY pyproject.toml README.md ./
COPY app ./app
RUN python -m pip install -e . --no-deps

# Run as a non-root user. Done after the installs so the site-packages stay root-owned and the
# running process cannot modify its own dependencies.
RUN useradd --create-home --uid 10001 vitaliq \
    && chown -R vitaliq:vitaliq /app
USER vitaliq

# Hosts that inject $PORT (Railway, Render, Fly) override this; 8000 is the local default.
ENV PORT=8000
EXPOSE 8000

# Liveness only: /healthz touches no database, so a database outage does not restart the API.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import os,urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ.get('PORT','8000'), timeout=4).status == 200 else 1)"

# Default command is the API. The worker service overrides it with: python -m app.worker
# Shell form on purpose: $PORT has to expand at start time.
CMD uvicorn app.main:create_app --factory --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips '*'
