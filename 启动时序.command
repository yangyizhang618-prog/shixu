#!/bin/zsh
set -eu
cd -- "${0:A:h}"
url=http://127.0.0.1:8769
ready() {
  [[ "$(curl --max-time 1 -fsS "$url/shixu-local.txt" 2>/dev/null)" == shixu-v4-official ]]
}
if ! ready; then
  mkdir -p .local
  SHIXU_PORT=8769 nohup /usr/bin/python3 server.py >.local/server.log 2>&1 </dev/null &!
  for attempt in {1..30}; do
    if ready; then break; fi
    sleep 0.2
  done
fi
if ! ready; then
  print '正式版启动失败。请检查 8769 端口和「时序/.local/server.log」。'
  exit 1
fi
open "$url/"
