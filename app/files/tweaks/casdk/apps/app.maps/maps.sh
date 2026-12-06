#!/bin/sh
WS_BIN=""
for p in /tmp/mnt/resources/dev/bin/websocketd /jci/gui/addon-common/websocketd /usr/bin/websocketd; do
  if [ -x "$p" ]; then
    WS_BIN="$p"
    break
  fi
done

if [ -n "$WS_BIN" ]; then
  "$WS_BIN" --port=9995 sh >/dev/null 2>&1 &
fi
