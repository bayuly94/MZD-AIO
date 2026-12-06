#!/bin/sh

#sleep 20

LIST="/tmp/mnt/data_persist/dev/bin/usb-allow.list"

while true; do
  if [ -s "$LIST" ] && lsusb | grep -qiFf "$LIST"; then
    echo "USB Connected"
    if [ ! -e /tmp/root/usb_connect ]; then
      touch /tmp/root/usb_connect
    fi
  else
    echo "USB disconnect"
    if [ -e /tmp/root/usb_connect ]; then
      rm -f /tmp/root/usb_connect
    fi
  fi
  sleep 2
done
