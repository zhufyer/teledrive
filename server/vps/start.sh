#!/bin/bash
cd /opt/tgapi
tmux has-session -t tunnel 2>/dev/null || tmux new-session -d -s tunnel /opt/tgapi/run-tunnel.sh
tmux has-session -t cleanup 2>/dev/null || tmux new-session -d -s cleanup /opt/tgapi/cleanup.sh
tmux has-session -t stage 2>/dev/null || tmux new-session -d -s stage /opt/tgapi/run-stage.sh
[ -f nginx.pid ] && kill -0 $(cat nginx.pid) 2>/dev/null || nginx -c /opt/tgapi/nginx.conf
if [ -s .env ]; then tmux has-session -t botapi 2>/dev/null || tmux new-session -d -s botapi /opt/tgapi/run-botapi.sh; else echo "missing /opt/tgapi/.env"; fi
