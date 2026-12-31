#!/bin/bash
while true; do cloudflared tunnel --no-autoupdate run --token "$(cat /opt/tgapi/tunnel.token)" >> /opt/tgapi/tunnel.log 2>&1; sleep 3; done
