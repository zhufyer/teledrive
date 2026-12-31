#!/bin/bash
set -a; . /opt/tgapi/.env; set +a
while true; do /opt/tgapi/telegram-bot-api --local --api-id="$TELEGRAM_API_ID" --api-hash="$TELEGRAM_API_HASH" --http-port=8082 --http-ip-address=127.0.0.1 --dir=/opt/tgapi/data --temp-dir=/opt/tgapi/tmp --max-webhook-connections=10 -v 1 >> /opt/tgapi/botapi.log 2>&1; sleep 3; done
