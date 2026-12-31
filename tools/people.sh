#!/bin/sh
# Builds the people in parallel: tools/people.sh [name...]
[ $# -gt 0 ] || set -- grandpa teen dad mom
pids=
for name in "$@"; do
  "${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}" -b --python-exit-code 1 \
    -P art/blender/people.py -- "$name" &
  pids="$pids $!"
done
status=0
for pid in $pids; do wait "$pid" || status=1; done
exit $status
