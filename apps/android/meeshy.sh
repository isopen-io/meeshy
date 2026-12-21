#!/usr/bin/env bash
# Meeshy Android build helper — mirrors apps/ios/meeshy.sh ergonomics.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

export ANDROID_HOME="${ANDROID_HOME:-$HOME/android-sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"

if [[ -z "${JAVA_HOME:-}" ]]; then
  for jdk in /opt/homebrew/opt/openjdk@21 /opt/homebrew/opt/openjdk; do
    if [[ -d "$jdk/libexec/openjdk.jdk/Contents/Home" ]]; then
      export JAVA_HOME="$jdk/libexec/openjdk.jdk/Contents/Home"
      break
    fi
  done
fi

ADB="$ANDROID_HOME/platform-tools/adb"
EMULATOR_BIN="$ANDROID_HOME/emulator/emulator"
AVD="${MEESHY_AVD:-meeshy_pixel8}"
APP_ID="me.meeshy.app.debug"
LAUNCH_COMPONENT="$APP_ID/me.meeshy.app.MainActivity"

device_ready() {
  "$ADB" devices | awk 'NR>1 && $2=="device"' | grep -q .
}

boot_emulator() {
  device_ready && return 0
  "$EMULATOR_BIN" -list-avds | grep -qx "$AVD" || {
    echo "AVD '${AVD}' introuvable. Creer avec: ${CMDLINE_HINT}" >&2
    exit 1
  }
  echo "Boot de l'emulateur ${AVD}..."
  nohup "$EMULATOR_BIN" -avd "$AVD" -netdelay none -netspeed full \
    -dns-server 8.8.8.8,1.1.1.1 \
    >/tmp/meeshy-emulator.log 2>&1 &
  "$ADB" wait-for-device
  until [[ "$("$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]]; do
    sleep 2
  done
  echo "Emulateur pret."
}

# Android 9 (Samsung S8) n'optimise pas une debug a l'installation : elle tourne depuis l'APK
# (`status=run-from-apk`), ART relit et verifie les 33 dex (~130 Mo) a CHAQUE demarrage a froid,
# soit ~9 s avant la premiere image au lieu de ~2,4 s (#13647). La passe `verify` (~30 s) ecrit
# le vdex une fois. MEESHY_SKIP_DEXOPT=1 la saute.
dexopt_installed() {
  [[ "${MEESHY_SKIP_DEXOPT:-0}" == "1" ]] && return 0
  echo "Optimisation ART de ${APP_ID} (verify)..."
  "$ADB" shell cmd package compile -m verify -f "$APP_ID" || echo "dexopt ignore (appareil sans cmd package compile)" >&2
}

CMDLINE_HINT="\$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager create avd -n $AVD -d pixel_8 -k 'system-images;android-35;google_apis;arm64-v8a'"

CMD="${1:-build}"
shift || true

case "$CMD" in
  build)    ./gradlew :app:assembleDebug "$@" ;;
  test)     ./gradlew testDebugUnitTest --continue "$@" ;;
  lint)     ./gradlew :app:lintDebug "$@" ;;
  check)    ./gradlew assembleDebug testDebugUnitTest "$@" ;;
  clean)    ./gradlew clean "$@" ;;
  jvm-check) GRADLE_BIN="$(command -v gradle || echo ./gradlew)"
            LANG=C.utf8 LC_ALL=C.utf8 "$GRADLE_BIN" -p scripts/jvm-check test --console=plain "$@" ;;
  i18n)     python3 scripts/i18n/xcstrings_to_android.py "$@" ;;
  i18n-test) python3 -m unittest discover -s scripts/i18n/tests "$@" ;;
  emulator) boot_emulator ;;
  devices)  "$ADB" devices -l ;;
  install)  boot_emulator; ./gradlew :app:installDebug "$@"; dexopt_installed ;;
  dexopt)   dexopt_installed ;;
  run)      boot_emulator
            ./gradlew :app:installDebug "$@"
            dexopt_installed
            "$ADB" shell am start -n "$LAUNCH_COMPONENT"
            echo "App lancee (${APP_ID}). Logs (Ctrl-C pour quitter):"
            until PID="$("$ADB" shell pidof -s "$APP_ID" 2>/dev/null | tr -d '\r')" && [[ -n "$PID" ]]; do
              sleep 1
            done
            "$ADB" logcat --pid="$PID" ;;
  logs)     PID="$("$ADB" shell pidof -s "$APP_ID" | tr -d '\r')"
            "$ADB" logcat --pid="$PID" ;;
  *)        ./gradlew "$CMD" "$@" ;;
esac
