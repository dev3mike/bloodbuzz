#!/bin/sh
# Builds the pets in parallel: tools/pets.sh [name...]
[ $# -gt 0 ] || set -- dog cat
pids=
for name in "$@"; do
  "${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}" -b --python-exit-code 1 \
    -P art/blender/pets.py -- "$name" &
  pids="$pids $!"
done
status=0
for pid in $pids; do wait "$pid" || status=1; done
exit $status
