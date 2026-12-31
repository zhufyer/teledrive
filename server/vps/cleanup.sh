#!/bin/bash
# nothing is kept: any cached file older than 20 min is deleted every minute
while true; do find /opt/tgapi/stage -mindepth 1 -maxdepth 1 -mmin +360 -exec rm -rf {} + 2>/dev/null; find /opt/tgapi/data /opt/tgapi/tmp -type f \( -path '*/documents/*' -o -path '*/videos/*' -o -path '*/photos/*' -o -path '*/music/*' -o -path '*/voice/*' -o -path '*/animations/*' -o -path '*/temp/*' -o -path '/opt/tgapi/tmp/*' \) -mmin +20 -delete 2>/dev/null; sleep 60; done
