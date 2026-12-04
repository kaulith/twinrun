#!/bin/sh
# usage: pass.sh record <apk> <dir> | pass.sh replay <apk> <dir> <recording>
# Run from the dogfood checkout with the app/ overlay; credentials in MAESTRO_API_KEY/SECRET.
set -eu
mode=$1 apk=$2 dir=$3
spike=$(cd "$(dirname "$0")" && pwd)
twinrun=$spike/../../dist/cli.js
mkdir -p "$dir"
if [ "$mode" = record ]; then
  addons="-s $spike/../s1/remap.py -s $spike/record.py --set recording=$dir/recording.flows --set blocked=$dir/blocked.jsonl"
else
  addons="-s $spike/live.py -s $spike/../s1/remap.py --set recording=$4 --set misses=$dir/misses.jsonl --set answered_live=$dir/live.jsonl"
fi
PYTHONUNBUFFERED=1 mitmdump --listen-host 127.0.0.1 -p 8080 --set connection_strategy=lazy \
  --set remap_host=dev.localhost --set remap_upstream=http://127.0.0.1:8000 \
  --set backend_hosts=dev.localhost $addons > "$dir/mitmdump.log" 2>&1 &
proxy=$!
trap 'adb -s emulator-5554 shell settings put global http_proxy :0; kill -INT $proxy; wait $proxy || true' EXIT
until grep -q "proxy listening" "$dir/mitmdump.log"; do sleep 0.5; done
adb -s emulator-5554 shell settings put global http_proxy 10.0.2.2:8080
adb -s emulator-5554 uninstall io.github.kaulith.helpdeskanalytics > /dev/null 2>&1 || true
adb -s emulator-5554 install -g "$apk" > /dev/null
start=$(date +%s)
node "$twinrun" capture --serial emulator-5554 --screen dashboard --screen ticket_detail --screen leaderboard --out "$dir"
echo "$mode pass: $(( $(date +%s) - start )) s" | tee "$dir/time.txt"
