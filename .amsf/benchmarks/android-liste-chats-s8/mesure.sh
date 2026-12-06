#!/bin/zsh
# usage: mesure.sh <label> <n>
A=${ADB:-adb}
D=${D:-$PWD}
L=$1; N=$2
for i in $(seq 1 $N); do
  $A shell am force-stop me.meeshy.app.debug
  $A shell input keyevent KEYCODE_HOME
  sleep 4
  $A shell "screenrecord --time-limit 25 /sdcard/r22174.mp4" &
  RP=$!
  sleep 1.5
  $A shell am start -n me.meeshy.app.debug/me.meeshy.app.MainActivity >/dev/null
  wait $RP
  $A pull /sdcard/r22174.mp4 $D/$L-$i.mp4 >/dev/null 2>&1
  $A shell dumpsys window | grep -m1 mCurrentFocus
done
