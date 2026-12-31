#!/bin/bash
while true; do python3 /opt/tgapi/stage.py >> /opt/tgapi/stage.log 2>&1; sleep 2; done
