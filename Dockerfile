FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TZ=Asia/Kolkata

WORKDIR /app

# Install cron and tzdata so 20:00 triggers at 8:00 PM IST
RUN apt-get update \
    && apt-get install -y --no-install-recommends cron tzdata \
    && ln -snf /usr/share/zoneinfo/$TZ /etc/localtime \
    && echo $TZ > /etc/timezone \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r requirements.txt

COPY . .

# Schedule daily refresh at 8:00 PM IST (20:00)
RUN printf 'SHELL=/bin/sh\nPATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\nTZ=Asia/Kolkata\n0 20 * * * root cd /app && python -m lab.setup >> /app/data/cron-setup.log 2>&1\n' > /etc/cron.d/market-lab-setup \
    && chmod 0644 /etc/cron.d/market-lab-setup

EXPOSE 8810

ENTRYPOINT ["/app/entrypoint.sh"]
