# Market Lab dashboard. Build context = repo root:  docker compose up -d --build
FROM python:3.10-slim

# Bind on all interfaces inside the container so the published port works;
# app.py defaults to 127.0.0.1 for local (non-Docker) runs.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MARKETLAB_HOST=0.0.0.0

WORKDIR /app

# Dependencies first, for layer caching (requirements: numpy, pandas, tzdata)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Application source (see .dockerignore for what stays out of the image)
COPY . /app

# Run as an unprivileged user; data/ is the only writable path (mounted as a volume)
RUN useradd --create-home marketlab \
    && mkdir -p /app/data \
    && chown -R marketlab:marketlab /app
USER marketlab

EXPOSE 8810
VOLUME /app/data

# The server answers /api/status as soon as it is up (the first data fetch happens in the background)
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8810/api/status', timeout=4)" || exit 1

CMD ["python", "app.py"]