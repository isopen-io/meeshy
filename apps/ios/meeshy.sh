#!/bin/bash
set -eo pipefail
cd "$(dirname "$0")"

# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  Meeshy iOS — Unified Build & Development Tool
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

# ─── Config ──────────────────────────────────────────────────────────────────
APP_NAME="Meeshy"
BUNDLE_ID="me.meeshy.app"
SCHEME="Meeshy"
PROJECT="Meeshy.xcodeproj"
# Chemin de DerivedData, surchargeable par l'environnement.
#
# Deux sessions qui bâtissent dans le MÊME `-derivedDataPath` se disputent
# `Intermediates.noindex/XCBuildData/build.db`, et xcodebuild rend alors
# « database is locked » avec un code 65. Le danger n'est pas la minute perdue :
# `test-without-building` rejoue ensuite le bundle PRÉCÉDENT, avec des chiffres
# plausibles et EXIT=0 — donc une certification de l'arbre d'AVANT le diff.
# Sérialiser à coups de `pgrep` ne suffit pas : entre la lecture et le
# lancement, l'autre peut démarrer. La séparation, elle, n'a pas de fenêtre.
#
#   MEESHY_DERIVED_DATA=/chemin/hors/depot ./apps/ios/meeshy.sh build
#
# ATTENTION — `-derivedDataPath` NE SUFFIT PAS sur ce projet, et le croire est
# pire que ne rien faire. `Meeshy.xcodeproj/project.xcworkspace/xcshareddata/
# WorkspaceSettings.xcsettings` déclare :
#
#     DerivedDataLocationStyle   = WorkspaceRelativePath
#     DerivedDataCustomLocation  = Build
#
# ce qui FORCE `SYMROOT`/`OBJROOT`/`BUILD_DIR` vers `apps/ios/Build` quel que
# soit le `-derivedDataPath` passé. Mesuré par `-showBuildSettings` : deux
# sessions qui croyaient bâtir séparément se disputaient toujours le même
# `build.db`, avec la précaution en place. Les trois surcharges ci-dessous sont
# ce qui rend la séparation RÉELLE.
DERIVED_DATA="${MEESHY_DERIVED_DATA:-Build}"
# Résolu en chemin ABSOLU (#3949) : un `DERIVED_DATA` relatif ("Build") rend le
# motif `pgrep -f "xcodebuild.*-derivedDataPath.*$DERIVED_DATA"` de
# `is_build_running`/`kill_all_builds` indiscriminant entre worktrees — chacun
# passe `-derivedDataPath Build`, donc chacun attend et peut tuer les builds
# des AUTRES worktrees, qui ne partagent pourtant aucun fichier avec lui. Le
# `cd` de la ligne 3 place déjà le script dans `apps/ios/` : `$(pwd)` y désigne
# ce worktree, jamais un autre.
case "$DERIVED_DATA" in
    /*) : ;;
    *) DERIVED_DATA="$(pwd)/$DERIVED_DATA" ;;
esac
if [ -n "${MEESHY_DERIVED_DATA:-}" ]; then
    BUILD_LOCATION_OVERRIDES=(
        "SYMROOT=${MEESHY_DERIVED_DATA}/Products"
        "OBJROOT=${MEESHY_DERIVED_DATA}/Intermediates.noindex"
    )
else
    BUILD_LOCATION_OVERRIDES=()
fi

# Apple Developer Team — required for device code-signing under automatic
# provisioning (CODE_SIGN_STYLE=Automatic in project.yml). Without it,
# xcodebuild fails: "Signing for 'Meeshy' requires a development team".
# Mirrors fastlane's source of truth (Appfile/Matchfile default + Fastfile
# xcargs DEVELOPMENT_TEAM=D72UK7R5RE) and honours the same FASTLANE_TEAM_ID
# override. Simulator builds don't sign, so this is only consumed by `device`.
# Pinned to D72UK7R5RE since 2026-07-28 — the header block in
# fastlane/Appfile lists every site carrying this value.
# `:-` (not `-`) so an empty FASTLANE_TEAM_ID falls back instead of signing blank.
DEVELOPMENT_TEAM="${FASTLANE_TEAM_ID:-D72UK7R5RE}"

# Xcode GUI SPM package cache — avoids re-cloning on slow networks
# Auto-detected: finds the latest Meeshy DerivedData with SourcePackages
XCODE_PKG_CACHE=""
if [ -d "./SourcePackages/checkouts/GRDB.swift" ]; then
    XCODE_PKG_CACHE="./SourcePackages"
else
    for _dd in ~/Library/Developer/Xcode/DerivedData/Meeshy-*/SourcePackages; do
        if [ -d "$_dd/checkouts/GRDB.swift" ]; then
            XCODE_PKG_CACHE="$_dd"
        fi
    done
fi
LOG_DIR="logs"
TEST_OUTPUT_DIR="test-results"

# ─── Colors ──────────────────────────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
DIM='\033[2m'
NC='\033[0m'

log()  { echo -e "${CYAN}[$(date +%H:%M:%S)]${NC} $1"; }
ok()   { echo -e "${GREEN}[$(date +%H:%M:%S)]${NC} $1"; }
warn() { echo -e "${YELLOW}[$(date +%H:%M:%S)]${NC} $1"; }
err()  { echo -e "${RED}[$(date +%H:%M:%S)]${NC} $1"; }

# Shared SPM cache flag for every xcodebuild invocation (build, archive,
# resolve). Computed once so all entry points see the same checkouts and
# Package.resolved view. Empty array if no cache detected (xcodebuild falls
# back to $DERIVED_DATA/SourcePackages).
XCODE_PKG_FLAGS=()
if [ -n "$XCODE_PKG_CACHE" ] && [ -d "$XCODE_PKG_CACHE" ]; then
    XCODE_PKG_FLAGS=(-clonedSourcePackagesDirPath "$XCODE_PKG_CACHE")
fi

# ─── Globals ─────────────────────────────────────────────────────────────────
DEVICE_ID=""
DEVICE_NAME=""
CONFIGURATION="Debug"
CLEAN=false
EXPORT_METHOD="app-store"
UI_TESTS=false
COVERAGE=false
# Phase 0 du gate `test` : suite du package MeeshySDK. Exécutée par défaut —
# `--skip-sdk` ne la saute que pour une itération rapide sur du code app.
SKIP_SDK_TESTS=false
# Phase 3 (état connecté) sans DEMO_USER/DEMO_PASSWORD tourne en XCTSkip et
# reste verte : par défaut le gate reste vert malgré tout (postes locaux sans
# creds). `--require-connected` fait échouer le gate si la phase 3 a été
# sautée — pour CI, qui a les creds et doit vérifier l'état connecté.
REQUIRE_CONNECTED=false
LOG_STREAM_PID=""
CRASH_MONITOR_PID=""
LOGFILE=""
ENTITLEMENTS_FILE="Meeshy/Meeshy.entitlements"
NOTIF_ENTITLEMENTS_FILE="MeeshyNotificationExtension/MeeshyNotificationExtension.entitlements"
PHYSICAL_DEVICE_ID=""
PHYSICAL_DEVICE_NAME=""
PLATFORM="iphone"  # iphone | ipad | mac

# ─── Physical Device Detection ──────────────────────────────────────────────
# ─── iPhones appairés, lus dans le JSON de devicectl ─────────────────────────
# Une ligne « identifiant CoreDevice<TAB>nom » par iPhone joignable. Le tableau
# texte de devicectl ne se lit plus : depuis Xcode 27, sa colonne d'identifiant
# porte l'UDID matériel (00008160-…), plus l'UUID CoreDevice que `devicectl
# device install` attend — le motif UUID n'y trouvait rien, et le choix
# retombait en silence sur des simulateurs.
list_physical_iphones() {
    xcrun devicectl list devices --json-output /dev/stdout 2>/dev/null \
        | python3 -c 'import json,sys
try:
    d = json.load(sys.stdin)
except Exception:
    sys.exit(0)
for x in d.get("result", {}).get("devices", []):
    hw, conn = x.get("hardwareProperties", {}), x.get("connectionProperties", {})
    if hw.get("deviceType") != "iPhone" or conn.get("pairingState") != "paired":
        continue
    if conn.get("tunnelState") == "unavailable":
        continue
    print(x.get("identifier", "") + "\t" + x.get("deviceProperties", {}).get("name", ""))' 2>/dev/null || true
}

detect_physical_device() {
    local devices
    devices=$(list_physical_iphones)
    if [ -z "$devices" ]; then
        warn_unpaired_usb_iphones
        err "No physical iPhone found. Connect via USB or WiFi."
        exit 1
    fi

    # Prefer "Services CEO" device if available
    local chosen
    chosen=$(echo "$devices" | grep -i "Services CEO" | head -n 1)
    [ -z "$chosen" ] && chosen=$(echo "$devices" | head -n 1)

    PHYSICAL_DEVICE_ID=$(printf '%s' "$chosen" | cut -f1)
    PHYSICAL_DEVICE_NAME=$(printf '%s' "$chosen" | cut -f2-)

    if [ -z "$PHYSICAL_DEVICE_ID" ] || [ -z "$PHYSICAL_DEVICE_NAME" ]; then
        err "Could not parse physical device from: $chosen"
        exit 1
    fi

    ok "Physical device: ${BOLD}$PHYSICAL_DEVICE_NAME${NC} ($PHYSICAL_DEVICE_ID)"
}

# ─── iPhones branchés en USB mais inconnus de devicectl ─────────────────────
# Un iPhone jamais appairé (ou verrouillé avant d'avoir fait confiance au Mac)
# est visible sur le bus USB mais absent de `devicectl list devices` : sans ce
# signalement, le picker retombe en silence sur les simulateurs.
warn_unpaired_usb_iphones() {
    local known
    known=$(xcrun devicectl list devices --json-output /dev/stdout 2>/dev/null \
        | python3 -c 'import json,sys
try:
    d = json.load(sys.stdin)
except Exception:
    sys.exit(0)
for x in d.get("result", {}).get("devices", []):
    if x.get("connectionProperties", {}).get("tunnelState") != "unavailable":
        print((x.get("hardwareProperties", {}).get("udid") or "").replace("-", ""))' 2>/dev/null || true)

    local usb_serials
    usb_serials=$(system_profiler SPUSBHostDataType -json 2>/dev/null \
        | python3 -c 'import json,sys
def walk(nodes):
    for n in nodes:
        if isinstance(n, dict):
            if n.get("_name") in ("iPhone", "iPad") and n.get("USBDeviceKeyVendorID") == "0x05ac":
                print(n.get("_name") + " " + (n.get("USBDeviceKeySerialNumber") or ""))
            walk(n.get("_items", []))
try:
    walk(json.load(sys.stdin).get("SPUSBHostDataType", []))
except Exception:
    pass' 2>/dev/null || true)

    local line kind serial
    while IFS= read -r line; do
        [ -z "$line" ] && continue
        kind=${line%% *}
        serial=${line#* }
        echo "$known" | grep -qx "$serial" && continue
        warn "Un $kind est branché en USB (série $serial) mais n'est pas appairé avec ce Mac."
        warn "  → Déverrouille-le, touche « Se fier » puis saisis le code ; active le Mode développeur"
        warn "    (Réglages › Confidentialité et sécurité) s'il est demandé, puis relance la commande."
    done <<< "$usb_serials"
}

# ─── Device Picker (physical first, simulators as fallback) ─────────────────
# Populates PICKED_DEVICE_TYPE ("simulator"|"physical"), PICKED_DEVICE_ID, PICKED_DEVICE_NAME
pick_device() {
    local -a dev_types=()
    local -a dev_ids=()
    local -a dev_names=()
    local -a dev_labels=()

    # 1. Physical devices FIRST — priority
    local did dname
    while IFS=$'\t' read -r did dname; do
        [ -z "$did" ] && continue
        dev_types+=("physical")
        dev_ids+=("$did")
        dev_names+=("$dname")
        dev_labels+=("📲 $dname ${DIM}(Physical)${NC}")
    done < <(list_physical_iphones)

    local physical_count=${#dev_ids[@]}

    # If physical devices found, only show those (skip simulators)
    if [ "$physical_count" -eq 0 ]; then
        # No physical devices — fallback to simulators
        warn_unpaired_usb_iphones
        warn "No physical iPhone found. Falling back to simulators..."
        echo ""

        # Booted simulators
        while IFS= read -r line; do
            [ -z "$line" ] && continue
            local did dname
            did=$(echo "$line" | grep -oE '[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}')
            dname=$(echo "$line" | sed 's/ (.*//' | xargs)
            [ -z "$did" ] && continue
            dev_types+=("simulator")
            dev_ids+=("$did")
            dev_names+=("$dname")
            dev_labels+=("📱 $dname ${DIM}(Simulator — Booted)${NC}")
        done < <(./scripts/list_simulators.py iPhone | awk -F'\t' '$3 == "Booted" { print $2 " (" $1 ")" }')

        # Available (not booted) simulators
        while IFS= read -r line; do
            [ -z "$line" ] && continue
            local did dname
            did=$(echo "$line" | grep -oE '[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}')
            dname=$(echo "$line" | sed 's/ (.*//' | xargs)
            [ -z "$did" ] && continue
            local already=false
            for existing_id in "${dev_ids[@]}"; do
                [ "$existing_id" = "$did" ] && already=true && break
            done
            [ "$already" = true ] && continue
            dev_types+=("simulator")
            dev_ids+=("$did")
            dev_names+=("$dname")
            dev_labels+=("📱 $dname ${DIM}(Simulator)${NC}")
        done < <(./scripts/list_simulators.py iPhone | awk -F'\t' '{ print $2 " (" $1 ")" }')
    fi

    local count=${#dev_ids[@]}

    if [ "$count" -eq 0 ]; then
        err "No devices found (no physical iPhones, no simulators)."
        exit 1
    fi

    # Un appareil désigné (identifiant CoreDevice ou nom) se choisit sans
    # question : sans terminal, `read` rend EOF et le choix sortait en silence.
    if [ -n "${MEESHY_DEVICE_ID:-}" ]; then
        local i
        for i in $(seq 0 $((count - 1))); do
            if [ "${dev_ids[$i]}" = "$MEESHY_DEVICE_ID" ] || [ "${dev_names[$i]}" = "$MEESHY_DEVICE_ID" ]; then
                PICKED_DEVICE_TYPE="${dev_types[$i]}"
                PICKED_DEVICE_ID="${dev_ids[$i]}"
                PICKED_DEVICE_NAME="${dev_names[$i]}"
                ok "Target (MEESHY_DEVICE_ID): ${BOLD}$PICKED_DEVICE_NAME${NC}"
                return 0
            fi
        done
        err "MEESHY_DEVICE_ID=$MEESHY_DEVICE_ID ne désigne aucun appareil listé."
        exit 1
    fi

    if [ "$count" -eq 1 ]; then
        PICKED_DEVICE_TYPE="${dev_types[0]}"
        PICKED_DEVICE_ID="${dev_ids[0]}"
        PICKED_DEVICE_NAME="${dev_names[0]}"
        ok "Auto-selected: ${BOLD}$PICKED_DEVICE_NAME${NC}"
        return 0
    fi

    # Interactive selection
    echo ""
    echo -e "  ${BOLD}Available devices:${NC}"
    echo ""
    for i in $(seq 0 $((count - 1))); do
        echo -e "    ${BOLD}$((i + 1))${NC})  ${dev_labels[$i]}"
    done
    echo ""

    local choice
    while true; do
        echo -ne "  ${CYAN}Select device [1-$count]:${NC} "
        read -r choice
        if [[ "$choice" =~ ^[0-9]+$ ]] && [ "$choice" -ge 1 ] && [ "$choice" -le "$count" ]; then
            break
        fi
        warn "Invalid choice. Enter a number between 1 and $count."
    done

    local idx=$((choice - 1))
    PICKED_DEVICE_TYPE="${dev_types[$idx]}"
    PICKED_DEVICE_ID="${dev_ids[$idx]}"
    PICKED_DEVICE_NAME="${dev_names[$idx]}"
    echo ""
    ok "Selected: ${BOLD}$PICKED_DEVICE_NAME${NC}"
}

# ─── Device Deploy (with provisioning fallback) ────────────────────────────
strip_entitlements() {
    log "Stripping Associated Domains & Push Notifications from entitlements..."
    cp "$ENTITLEMENTS_FILE" "${ENTITLEMENTS_FILE}.bak"
    /usr/libexec/PlistBuddy -c "Delete :com.apple.developer.associated-domains" "$ENTITLEMENTS_FILE" 2>/dev/null || true
    /usr/libexec/PlistBuddy -c "Delete :aps-environment" "$ENTITLEMENTS_FILE" 2>/dev/null || true
    if [ -f "$NOTIF_ENTITLEMENTS_FILE" ]; then
        cp "$NOTIF_ENTITLEMENTS_FILE" "${NOTIF_ENTITLEMENTS_FILE}.bak"
        /usr/libexec/PlistBuddy -c "Delete :aps-environment" "$NOTIF_ENTITLEMENTS_FILE" 2>/dev/null || true
    fi
    # Remove final .app, the .xcent derived from entitlements (so Xcode regenerates it from
    # the stripped source), and build.db — keeps all .o intermediates for a fast re-link (~30s vs ~3min)
    local strip_product="$APP_NAME"
    [ "$CONFIGURATION" = "Debug" ] && strip_product="$APP_NAME Dev"
    rm -rf "$DERIVED_DATA/Products/$CONFIGURATION-iphoneos/$strip_product.app" 2>/dev/null || true
    rm -f "$DERIVED_DATA/Intermediates.noindex/Meeshy.build/$CONFIGURATION-iphoneos/Meeshy.build/Meeshy.app.xcent" 2>/dev/null || true
    rm -f "$DERIVED_DATA/Intermediates.noindex/XCBuildData/build.db" 2>/dev/null || true
    # NOTE: Do NOT delete provisioning profiles — they contain the registered device UDID.
    # Deleting them forces Xcode to re-download, which can fail silently and leave the
    # app unsigned. The .xcent removal above is sufficient to force re-signing.
    ok "Entitlements stripped (backup at ${ENTITLEMENTS_FILE}.bak)"
}

restore_entitlements() {
    if [ -f "${ENTITLEMENTS_FILE}.bak" ]; then
        mv "${ENTITLEMENTS_FILE}.bak" "$ENTITLEMENTS_FILE"
    fi
    if [ -f "${NOTIF_ENTITLEMENTS_FILE}.bak" ]; then
        mv "${NOTIF_ENTITLEMENTS_FILE}.bak" "$NOTIF_ENTITLEMENTS_FILE"
    fi
    ok "Entitlements restored"
}

# ─── Build number ────────────────────────────────────────────────────────────
#
# `CFBundleVersion` vaut `$(CURRENT_PROJECT_VERSION)` dans les 4 Info.plist, et
# cette variable vit à DEUX endroits qui doivent rester d'accord :
#   • project.yml                      → source de vérité XcodeGen
#   • Meeshy.xcodeproj/project.pbxproj → ce que meeshy.sh compile réellement
#     (ce script ne lance `xcodegen` que sur dérive constatée, cf.
#      `ensure_project_is_current` ci-dessous — et c'est précisément
#      `write_build_number`, qui écrit dans les DEUX fichiers, qui rend cette
#      régénération inoffensive pour le numéro de build)
#
# Le 2026-07-25 un `xcodegen generate` a réécrit le pbxproj depuis le
# placeholder `"1"` de project.yml, et ce reset est parti dans un commit de
# feature (85bb7e8d6, 1255 → 1). Depuis, toute app posée par `device` portait le
# build **1**. La chaîne de publication ne l'a jamais vu : `ios-release.yml`
# calcule son numéro avec `andp build-number --strategy max-build` et le passe
# en build setting, et les lanes fastlane prennent `max(dépôt, TestFlight) + 1`
# — le dépôt n'est jamais lu comme vérité. D'où une dérive muette de ~260.
#
# Le remède est un MÉCANISME, pas une valeur figée : on va chercher la vérité
# chez Apple quand c'est possible. `andp build-number --strategy max-build
# --json` renvoie `source.latest_asc`, le dernier build réellement présent sur
# App Store Connect — exactement ce que le dépôt doit porter pour que la
# prochaine publication soit un +1. Sans `andp`, sans credentials ou hors ligne,
# on n'échoue JAMAIS le build : on garde la valeur committée et on le dit.

# Numéro actuellement gravé dans le projet compilé.
current_build_number() {
    grep -m1 -o 'CURRENT_PROJECT_VERSION = [0-9][0-9]*' "$PROJECT/project.pbxproj" 2>/dev/null \
        | grep -o '[0-9][0-9]*$' || true
}

# Dernier build présent sur App Store Connect, ou échec (code 1) si la vérité
# n'est pas joignable. Aucune sortie sur stderr : l'appelant décide du message.
fetch_latest_asc_build() {
    command -v andp >/dev/null 2>&1 || return 1
    local out
    out=$(andp build-number "$BUNDLE_ID" --strategy max-build --json 2>/dev/null) || return 1
    # Enveloppe ANDP : {"ok":true,…,"source":{"floor":0,"latest_asc":1263,…}}
    # `build_number` est le PROCHAIN (latest+1) ; c'est `latest_asc` qu'on veut.
    printf '%s' "$out" | grep -q '"ok"[[:space:]]*:[[:space:]]*true' || return 1
    local latest
    latest=$(printf '%s' "$out" \
        | grep -o '"latest_asc"[[:space:]]*:[[:space:]]*[0-9][0-9]*' \
        | grep -o '[0-9][0-9]*$' | head -n 1)
    [ -n "$latest" ] || return 1
    [ "$latest" -gt 0 ] 2>/dev/null || return 1
    printf '%s' "$latest"
}

# Écrit le numéro dans les DEUX fichiers. Omettre project.yml rendrait le
# correctif éphémère : le prochain `xcodegen generate` réécraserait le pbxproj
# depuis le placeholder — c'est très exactement la panne d'origine.
write_build_number() {
    local value="$1"
    sed -i '' -E "s/^([[:space:]]*CURRENT_PROJECT_VERSION:[[:space:]]*).*$/\1\"$value\"/" project.yml
    sed -i '' -E "s/CURRENT_PROJECT_VERSION = [0-9][0-9]*;/CURRENT_PROJECT_VERSION = $value;/g" \
        "$PROJECT/project.pbxproj"
}

# Aligne le dépôt sur App Store Connect. Best-effort : ne fait jamais échouer
# l'appelant.
sync_build_number() {
    local committed latest
    committed=$(current_build_number)

    if ! latest=$(fetch_latest_asc_build); then
        if command -v andp >/dev/null 2>&1; then
            warn "Build number : App Store Connect injoignable (credentials .andp/secrets.yml ou réseau) — build ${BOLD}${committed:-?}${NC} conservé"
        else
            warn "Build number : ${BOLD}andp${NC} introuvable — build ${BOLD}${committed:-?}${NC} conservé"
        fi
        # Le placeholder XcodeGen mérite un cri : c'est la panne de 2026-07-25,
        # et sans réseau on ne peut pas la réparer tout seul.
        if [ "${committed:-1}" = "1" ]; then
            err "Build number = ${BOLD}1${NC} — c'est le placeholder XcodeGen, pas un vrai build."
            err "  Corrigez : ./meeshy.sh build-number   (ou éditez CURRENT_PROJECT_VERSION dans project.yml ET le pbxproj)"
        fi
        return 0
    fi

    if [ "$committed" = "$latest" ]; then
        ok "Build number ${BOLD}$latest${NC} — aligné sur le dernier build App Store Connect"
        return 0
    fi

    write_build_number "$latest"
    ok "Build number ${BOLD}${committed:-?}${NC} → ${BOLD}$latest${NC} (dernier build App Store Connect ; la prochaine publication sera $((latest + 1)))"
    log "project.yml et $PROJECT/project.pbxproj mis à jour — pensez à committer ce bump"
}

# ─── Build number des builds LOCAUX ──────────────────────────────────────────
#
# Un build local (`build`, `run`, `device`) porte le numéro de la DERNIÈRE
# livraison App Store Connect — TestFlight comme Xcode Cloud, qui y publient
# tous deux. Il le porte en BUILD SETTING passé à xcodebuild, jamais en
# réécrivant project.yml et le pbxproj : écrire les fichiers suivis laissait
# chaque worktree sale après un build, bloquait les fast-forward et faisait
# voyager le bump dans des commits de feature. `build-number --write` reste le
# geste explicite qui grave la valeur dans le dépôt.
#
# App Store Connect n'est interrogé qu'une fois par quart d'heure (cache), et
# hors ligne on retombe sur le dernier numéro connu, puis sur la valeur
# committée — un build local n'échoue jamais pour ça.
BUILD_NUMBER_CACHE="${MEESHY_BUILD_NUMBER_CACHE:-${XDG_CACHE_HOME:-$HOME/Library/Caches}/meeshy/asc-latest-build-$BUNDLE_ID}"
BUILD_NUMBER_CACHE_TTL=900
LOCAL_BUILD_NUMBER=""
BUILD_NUMBER_FLAGS=()

cached_build_number() {
    [ -f "$BUILD_NUMBER_CACHE" ] || return 1
    local value
    value=$(grep -o '^[0-9][0-9]*$' "$BUILD_NUMBER_CACHE" | head -n 1)
    [ -n "$value" ] || return 1
    printf '%s' "$value"
}

# `stat -f %m` est la syntaxe BSD (macOS) ; GNU (le runner Linux qui joue le
# témoin) lit `-f` comme « système de fichiers » et échoue.
file_mtime() {
    if [ "$(uname -s)" = "Darwin" ]; then stat -f %m "$1"; else stat -c %Y "$1"; fi
}

build_number_cache_is_fresh() {
    [ -f "$BUILD_NUMBER_CACHE" ] || return 1
    local age=$(( $(date +%s) - $(file_mtime "$BUILD_NUMBER_CACHE") ))
    [ "$age" -lt "$BUILD_NUMBER_CACHE_TTL" ]
}

# Pose LOCAL_BUILD_NUMBER et BUILD_NUMBER_FLAGS. Les messages vont sur stderr
# pour que `build-number --print` ne rende que le numéro.
resolve_build_number() {
    local value source
    if build_number_cache_is_fresh && value=$(cached_build_number); then
        source="dernier build App Store Connect (cache)"
    elif value=$(fetch_latest_asc_build); then
        mkdir -p "$(dirname "$BUILD_NUMBER_CACHE")"
        printf '%s\n' "$value" > "$BUILD_NUMBER_CACHE"
        source="dernier build App Store Connect"
    elif value=$(cached_build_number); then
        source="dernier numéro connu — App Store Connect injoignable"
    else
        value=$(current_build_number)
        source="valeur committée — App Store Connect injoignable et aucun cache"
    fi

    LOCAL_BUILD_NUMBER="$value"
    BUILD_NUMBER_FLAGS=()
    [ -n "$value" ] && BUILD_NUMBER_FLAGS=("CURRENT_PROJECT_VERSION=$value")
    ok "Build number ${BOLD}${value:-?}${NC} ($source)" >&2
}

# ─── Fraîcheur du projet Xcode ───────────────────────────────────────────────
#
# `project.yml` est la source de vérité (XcodeGen) ; `project.pbxproj` en est
# l'ARTEFACT. Les sources y sont globbées récursivement, donc un `.swift` neuf
# n'entre dans la compilation qu'après un `xcodegen generate`. La CI en lance un
# avant CHAQUE build ; ce script, non — d'où une divergence à sens unique : le
# fichier neuf compile en CI et manque ici.
#
# Le symptôme accuse le code au lieu du projet. Le 2026-08-15, 8 sources d'app
# et 22 fichiers de tests avaient dérivé : `device` a compilé 2 min 20 pour
# rendre 30 « cannot find type 'RootMenuLadderEntry' in scope » sur des types
# parfaitement présents sur disque. Les 22 suites de tests, elles, ne disaient
# rien du tout — elles étaient simplement absentes du bundle, vertes par
# omission (le mode d'échec que `verify_test_classes_are_compiled` attrape,
# mais seulement APRÈS un build de tests).
#
# On régénère donc, comme la CI, mais UNIQUEMENT sur dérive constatée : un
# `xcodegen generate` inconditionnel réécrirait `project.pbxproj` et
# `Meeshy.xcscheme` à chaque build, dans un worktree partagé.
#
# L'incident du 2026-07-25 (pbxproj réécrit depuis le placeholder « 1 » de
# project.yml, cf. la section « Build number » ci-dessus) ne peut plus se
# reproduire : un build local passe `CURRENT_PROJECT_VERSION` à xcodebuild en
# build setting (`resolve_build_number`), qui prime sur ce que le pbxproj porte
# — avant comme après une régénération. Et `--write` écrit dans les DEUX
# fichiers. C'est ce qui rend l'appel à xcodegen sûr ici.
PROJECT_FRESHNESS_CHECKED=false

# Racines globbées récursivement par project.yml (une par target).
PROJECT_SOURCE_ROOTS=(Meeshy MeeshyTests MeeshyWidgets MeeshyNotificationExtension MeeshyNotificationContentExtension MeeshyShareExtension)

# Fichiers `.swift` présents sur disque mais absents du pbxproj compilé.
#
# La comparaison se fait par NOM DE FICHIER : un homonyme ailleurs dans l'arbre
# masquerait une dérive (faux NÉGATIF), jamais l'inverse. C'est le bon sens de
# l'erreur — un faux positif ne coûterait qu'une régénération sans effet,
# XcodeGen produisant un pbxproj déterministe.
unreferenced_sources() {
    local referenced disk root
    referenced=$(mktemp) && disk=$(mktemp) || return 0

    grep -oE '[A-Za-z0-9_+.-]+\.swift' "$PROJECT/project.pbxproj" 2>/dev/null \
        | sort -u > "$referenced"
    for root in "${PROJECT_SOURCE_ROOTS[@]}"; do
        [ -d "$root" ] && find "$root" -name '*.swift' -type f
    done | sort > "$disk"

    # Un pbxproj illisible (ou vide) ferait passer TOUT le disque pour dérivé —
    # on préfère se taire que déclencher une régénération sur une lecture ratée.
    if [ -s "$referenced" ] && [ -s "$disk" ]; then
        awk 'NR==FNR { ref[$0]=1; next }
             { n = split($0, parts, "/"); if (!(parts[n] in ref)) print }' \
            "$referenced" "$disk"
    fi
    rm -f "$referenced" "$disk"
}

# À appeler avant toute compilation. Idempotent : une seule vérification par
# invocation du script, quel que soit le nombre de chemins qui l'appellent.
ensure_project_is_current() {
    [ "$PROJECT_FRESHNESS_CHECKED" = true ] && return 0
    PROJECT_FRESHNESS_CHECKED=true
    [ -f project.yml ] || return 0

    local drifted
    drifted=$(unreferenced_sources)
    # **Le pbxproj local concorde — mais le COMMITTÉ ?** (#6839)
    #
    # Cette fonction compare le disque au pbxproj de l'ARBRE DE TRAVAIL, et
    # régénère. Elle dit ensuite « committer les références ajoutées » — une
    # phrase en prose, que rien ne fait respecter. Mesuré le 2026-09-16 :
    # `GallerySceneBackdropUnicityTests.swift` (148 lignes, 6 cas, témoin de
    # #6791) n'était inscrit sur AUCUNE ref, dev compris. Chaque build local le
    # compilait, chaque `git checkout` l'oubliait, et `verify_test_classes_are_
    # compiled` — qui lit le bundle PRODUIT — ne pouvait rien en dire.
    #
    # On avertit ici, à chaque build, pour que l'oubli ait un coût visible sans
    # bloquer l'itération ; `scripts/check_test_registration.sh` est la même
    # mesure en version ROUGE, pour la CI et l'avant-push.
    if [ -z "$drifted" ]; then
        local non_committes
        non_committes=$(./scripts/check_test_registration.sh 2>&1 >/dev/null | grep '^  • ' || true)
        if [ -n "$non_committes" ]; then
            warn "Fichiers de test compilés ICI mais absents du $PROJECT COMMITTÉ —"
            warn "ailleurs (CI, autre worktree, collègue) leurs cas ne s'exécutent pas :"
            printf '%s\n' "$non_committes"
            warn "Committer $PROJECT."
        fi
        return 0
    fi

    warn "Fichiers absents de $PROJECT — le pbxproj committé est périmé :"
    printf '  • %s\n' $drifted

    if ! command -v xcodegen >/dev/null 2>&1; then
        err "xcodegen introuvable : la compilation échouerait sur « cannot find … in scope »,"
        err "et les fichiers de tests ci-dessus ne s'exécuteraient pas du tout."
        err "Installer : brew install xcodegen"
        return 1
    fi

    log "Régénération du projet depuis project.yml (comme la CI)..."
    # #22695 — un projet en recette locale du Kernel (scripts/kernel-local.sh on)
    # garde son client OPAQUE à la régénération.
    local kernel_local="${MEESHY_KERNEL_LOCAL:-}"
    [ -z "$kernel_local" ] && [ -d ../../packages/KernelOpaque/.local/KernelOpaqueFFI.xcframework ] && kernel_local=true
    if ! MEESHY_KERNEL_LOCAL="$kernel_local" xcodegen generate --quiet; then
        err "xcodegen generate a échoué — projet laissé en l'état"
        return 1
    fi
    if [ "$kernel_local" = true ]; then
        ok "Projet régénéré en recette locale du Kernel — NE PAS committer $PROJECT : \`bash scripts/kernel-local.sh off\` d'abord"
    else
        ok "Projet régénéré — committer les références ajoutées à $PROJECT (fichiers neufs, pas du churn)"
    fi
}

do_device_deploy() {
    detect_physical_device
    do_device_deploy_only
}

do_device_deploy_only() {
    # Aligned with do_build (sim): wait for concurrent builds, share SPM cache
    # with Xcode GUI, fail loud on stale slice. Otherwise a parallel
    # meeshy.sh run can corrupt $DERIVED_DATA's shared module cache while we're
    # building for device, and the device install ships an inconsistent .app.
    wait_for_existing_build
    # Un `.swift` neuf absent du pbxproj ferait échouer la compilation sur
    # « cannot find … in scope » APRÈS plusieurs minutes de build.
    ensure_project_is_current || exit 1

    # XcodeGen sets PRODUCT_NAME = $(TARGET_NAME) for every configuration
    # (project.yml deliberately leaves PRODUCT_NAME unset), so the product is
    # "Meeshy.app" for both Debug and Release. The legacy "Meeshy Dev" name came
    # from Configuration/Debug.xcconfig — never wired into the generated project
    # (no configFiles: key), so it had no effect; deleted 2026-07-28.
    local device_app_path="$DERIVED_DATA/Products/$CONFIGURATION-iphoneos/$APP_NAME.app"
    local build_log="/tmp/meeshy_device_build_$$.log"

    local ncpu
    ncpu=$(sysctl -n hw.ncpu 2>/dev/null || echo 4)

    [ "${#XCODE_PKG_FLAGS[@]}" -gt 0 ] && log "Using Xcode package cache: ${XCODE_PKG_CACHE##*/}"

    # NOTE: Entitlement stripping removed — paid Apple Developer account now active.
    # Associated Domains, Push Notifications, etc. are fully supported.

    log "Building for ${BOLD}$PHYSICAL_DEVICE_NAME${NC}..."
    local build_start
    build_start=$(date +%s)

    set +e
    xcodebuild \
        -project "$PROJECT" \
        -scheme "$SCHEME" \
        -configuration "$CONFIGURATION" \
        -destination "platform=iOS,name=$PHYSICAL_DEVICE_NAME" \
        -derivedDataPath "$DERIVED_DATA" \
        ${BUILD_LOCATION_OVERRIDES[@]+"${BUILD_LOCATION_OVERRIDES[@]}"} \
        "${XCODE_PKG_FLAGS[@]}" \
        -allowProvisioningUpdates \
        -allowProvisioningDeviceRegistration \
        -skipPackagePluginValidation \
        -skipMacroValidation \
        -jobs "$ncpu" \
        ONLY_ACTIVE_ARCH=YES \
        DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM" \
        ${BUILD_NUMBER_FLAGS[@]+"${BUILD_NUMBER_FLAGS[@]}"} \
        CODE_SIGN_ALLOW_ENTITLEMENTS_MODIFICATION=YES \
        build >"$build_log" 2>&1
    local build_rc=$?
    set -e

    if [ "$build_rc" -ne 0 ]; then
        err "Build FAILED"
        grep -E "error:|BUILD FAILED" "$build_log" | grep -v "IDEFoundation\|Xcode3Core\|DVTFoundation\|dylib\|Entitlements file.*modified" | head -30 || tail -20 "$build_log"
        cp "$build_log" /tmp/meeshy_device_last_failure.log
        err "Full log: /tmp/meeshy_device_last_failure.log"
        rm -f "$build_log"
        exit 1
    fi

    # Surface warnings even on success so we know what the compiler is unhappy about.
    grep -E "warning:" "$build_log" | grep -v "IDEFoundation\|Xcode3Core\|DVTFoundation" | head -10 | while IFS= read -r line; do
        warn "$line"
    done || true

    rm -f "$build_log"
    ok "Build succeeded"

    # ── Install on device ──
    if [ ! -d "$device_app_path" ]; then
        err "App bundle not found at: $device_app_path"
        exit 1
    fi

    # Anti-stale guard: bundle must be newer than build start, otherwise
    # xcodebuild was a no-op and we'd ship an old .app to the device.
    local app_mtime
    app_mtime=$(stat -f "%m" "$device_app_path" 2>/dev/null || echo 0)
    if [ "$app_mtime" -lt "$build_start" ]; then
        err "App bundle is older than build start ($(date -r "$app_mtime" +%H:%M:%S) < $(date -r "$build_start" +%H:%M:%S)) — xcodebuild produced no new artifact. Stale slice would be installed."
        err "Try: ./meeshy.sh clean && ./meeshy.sh device"
        exit 1
    fi

    log "Installing on ${BOLD}$PHYSICAL_DEVICE_NAME${NC}..."
    set +e
    xcrun devicectl device install app --device "$PHYSICAL_DEVICE_ID" "$device_app_path" 2>&1
    local install_rc=$?
    set -e

    if [ "$install_rc" -ne 0 ]; then
        err "Install failed"
        exit 1
    fi
    ok "Installed on device"

    # ── Launch on device ──
    log "Launching ${BOLD}$APP_NAME${NC}..."
    set +e
    xcrun devicectl device process launch --device "$PHYSICAL_DEVICE_ID" "$BUNDLE_ID" 2>&1
    set -e
    ok "Done! App deployed to ${BOLD}$PHYSICAL_DEVICE_NAME${NC}"

}

# ─── Simulator Detection ────────────────────────────────────────────────────
detect_simulator() {
    # For macOS "Designed for iPad" — no simulator needed
    if [ "$PLATFORM" = "mac" ]; then
        DEVICE_ID="mac"
        DEVICE_NAME="My Mac (Designed for iPad)"
        ok "Target: ${BOLD}$DEVICE_NAME${NC}"
        return 0
    fi

    # Priority 0: explicit device — MEESHY_DEVICE_ID
    #
    # Les simulateurs du PROJET (Meeshy-iOS26, Meeshy-iOS18, ...) ne portent pas
    # "iPhone" dans leur nom : aucune des priorites suivantes ne peut les elire,
    # meme demarres. Sans cette porte, une mesure demandee sur iOS 26 partait sur
    # le premier "iPhone ..." venu et ne valait pas pour son runtime.
    if [ -n "${MEESHY_DEVICE_ID:-}" ]; then
        local explicit
        explicit=$(xcrun simctl list devices | grep "$MEESHY_DEVICE_ID" | head -n 1 || true)
        if [ -z "$explicit" ]; then
            err "MEESHY_DEVICE_ID=$MEESHY_DEVICE_ID introuvable dans les simulateurs"
            exit 1
        fi
        DEVICE_ID="$MEESHY_DEVICE_ID"
        DEVICE_NAME=$(echo "$explicit" | sed 's/ (.*//' | xargs)
        ok "Target (MEESHY_DEVICE_ID): ${BOLD}$DEVICE_NAME${NC}"
        return 0
    fi

    local device_family="iPhone"
    [ "$PLATFORM" = "ipad" ] && device_family="iPad"

    # **La FAMILLE décide, jamais le NOM** (#6838).
    #
    # Le nom d'un simulateur est libre ; son type ne l'est pas. Élire par
    # `grep -E "iPhone"` marchait tant qu'il restait au moins une machine du
    # catalogue Apple : le jour où le nettoyage demandé par le porteur n'a laissé
    # que `Meeshy-iOS26`, tout build local est mort sur « No iPhone simulators
    # found » — alors que la machine existait ET tournait. Le commentaire
    # ci-dessus AVOUAIT déjà le défaut (« aucune des priorités suivantes ne peut
    # les élire, même démarrés ») ; `MEESHY_DEVICE_ID` en était l'échappatoire,
    # pas la correction.
    #
    # `list_simulators.py` rend « UDID<TAB>NOM<TAB>ÉTAT » dans l'ordre d'essai :
    # démarrés d'abord (on ne redémarre pas ce qui tourne), puis les modèles
    # « Pro », puis le reste. Les deux priorités se lisent donc dans UNE liste,
    # et l'ordre est gardé par `scripts/check_simulator_election.sh`.
    local candidats chosen
    candidats=$(./scripts/list_simulators.py "$device_family" || true)
    if [ -z "$candidats" ]; then
        err "No $device_family simulators found. Install via Xcode > Settings > Platforms."
        exit 1
    fi

    chosen=$(echo "$candidats" | head -n 1)
    DEVICE_ID=$(echo "$chosen" | cut -f1)
    DEVICE_NAME=$(echo "$chosen" | cut -f2)

    if [ "$(echo "$chosen" | cut -f3)" = "Booted" ]; then
        ok "Booted: ${BOLD}$DEVICE_NAME${NC}"
        return 0
    fi

    if [ -z "$DEVICE_ID" ]; then
        err "Could not parse simulator device ID."
        exit 1
    fi

    ok "Selected: ${BOLD}$DEVICE_NAME${NC} ($DEVICE_ID)"
}

# ─── Simulator Helpers ───────────────────────────────────────────────────────
ensure_booted() {
    # macOS — no simulator to boot
    if [ "$PLATFORM" = "mac" ]; then
        return 0
    fi

    local boot_state
    boot_state=$(xcrun simctl list devices | grep "$DEVICE_ID" | grep -c "Booted" || true)
    if [ "$boot_state" -eq 0 ]; then
        log "Booting simulator..."
        xcrun simctl boot "$DEVICE_ID" 2>/dev/null || true
        sleep 2
        ok "Simulator booted"
    fi
    open -a Simulator 2>/dev/null || true
}

is_app_running() {
    if [ "$PLATFORM" = "mac" ]; then
        pgrep -f "/Wrapper/$APP_NAME.app/$APP_NAME" >/dev/null 2>&1
    else
        xcrun simctl spawn "$DEVICE_ID" launchctl list 2>/dev/null | grep -q "$BUNDLE_ID" 2>/dev/null
    fi
}

app_path() {
    # XcodeGen sets PRODUCT_NAME = $(TARGET_NAME) for every configuration, so
    # both Debug and Release produce "Meeshy.app". The old "Meeshy Dev.app"
    # name lived in Configuration/Debug.xcconfig, which the generated project
    # never referenced — file deleted 2026-07-28; see do_device_deploy_only.
    if [ "$PLATFORM" = "mac" ]; then
        # "Designed for iPad" (the only valid macOS slice — SUPPORTS_MACCATALYST=0
        # by design) builds an iOS bundle under Debug-iphoneos, NOT a Mac Catalyst
        # app under Debug-maccatalyst. See build_destination() for the rationale.
        echo "$DERIVED_DATA/Products/$CONFIGURATION-iphoneos/$APP_NAME.app"
    else
        echo "$DERIVED_DATA/Products/$CONFIGURATION-iphonesimulator/$APP_NAME.app"
    fi
}

# ─── Build Guard (wait or kill existing builds) ─────────────────────────────
is_build_running() {
    # Match only meeshy.sh builds (uses -derivedDataPath), not Xcode GUI builds
    pgrep -f "xcodebuild.*-derivedDataPath.*$DERIVED_DATA" >/dev/null 2>&1
}

kill_all_builds() {
    # Restreint au même motif que is_build_running (#3949) : un `pkill -f
    # "xcodebuild"` sans filtre de chemin tue les builds de TOUS les
    # worktrees, y compris ceux d'autres sessions en cours.
    log "Killing xcodebuild processes for this worktree ($DERIVED_DATA)..."
    pkill -f "xcodebuild.*-derivedDataPath.*$DERIVED_DATA" 2>/dev/null || true
    sleep 2
    # Verify killed
    if is_build_running; then
        warn "Processes still alive, sending SIGKILL..."
        pkill -9 -f "xcodebuild.*-derivedDataPath.*$DERIVED_DATA" 2>/dev/null || true
        sleep 1
    fi
    if is_build_running; then
        err "Failed to kill xcodebuild processes for this worktree"
        exit 1
    fi
    ok "xcodebuild processes for this worktree killed"
}

wait_for_existing_build() {
    if ! is_build_running; then
        return 0
    fi

    warn "A build is already in progress. Waiting..."

    # Phase 1: every 10s, 5 checks
    local check=0
    while [ "$check" -lt 5 ]; do
        sleep 10
        check=$((check + 1))
        if ! is_build_running; then
            ok "Previous build finished (after ${check}x10s)"
            return 0
        fi
        log "Still building... (10s check $check/5)"
    done

    # Phase 2: every 30s, 10 checks
    warn "Switching to 30s polling..."
    check=0
    while [ "$check" -lt 10 ]; do
        sleep 30
        check=$((check + 1))
        if ! is_build_running; then
            ok "Previous build finished (after 30s check $check/10)"
            return 0
        fi
        log "Still building... (30s check $check/10)"
    done

    # Phase 3: every 60s, 5 checks — if all fail, kill
    warn "Switching to 60s polling (will force-kill after 5 failures)..."
    check=0
    while [ "$check" -lt 5 ]; do
        sleep 60
        check=$((check + 1))
        if ! is_build_running; then
            ok "Previous build finished (after 60s check $check/5)"
            return 0
        fi
        warn "Still building after 60s check $check/5"
    done

    # All 3 x 60s checks failed — force kill
    err "Build stuck for too long. Force-killing..."
    kill_all_builds
}

# ─── Build ───────────────────────────────────────────────────────────────────
do_clean() {
    log "Cleaning..."

    # Local build dirs
    rm -rf "$DERIVED_DATA" ./DerivedData

    # Test results
    rm -rf "$TEST_OUTPUT_DIR" ./fastlane/test_output ./fastlane/ui_test_output

    # Fastlane artifacts
    rm -rf ./fastlane/report.xml ./fastlane/screenshots

    # SPM cache
    rm -rf ./.swiftpm ./.build

    if [ "${1:-}" = "--deep" ]; then
        # Global DerivedData + Xcode caches (slow)
        rm -rf ~/Library/Developer/Xcode/DerivedData
        # SPM cache: clear manifests/artifacts but KEEP repositories (clones like GRDB are expensive)
        local spm_cache=~/Library/Caches/org.swift.swiftpm
        if [ -d "$spm_cache" ]; then
            find "$spm_cache" -maxdepth 1 -mindepth 1 ! -name "repositories" -exec rm -rf {} +
            ok "SPM cache cleared (repositories preserved)"
        fi
        rm -rf ~/Library/Caches/com.apple.dt.Xcode
        ok "Deep clean done (global caches cleared)"
    else
        ok "Clean done"
    fi
}

build_destination() {
    case "$PLATFORM" in
        mac)
            # "Designed for iPad" is the only valid macOS destination (project has
            # SUPPORTS_MACCATALYST=0). NB: this builds an iOS bundle that the Mac
            # runs via the iOS-on-Mac runtime — it is NOT a Mac `.app` and cannot
            # be launched by `open` from the CLI. Use Xcode (⌘R on "My Mac") to
            # launch, or enable Mac Catalyst project-wide for a CLI-launchable app.
            echo "platform=macOS,arch=arm64,variant=Designed for iPad"
            ;;
        *)
            echo "id=$DEVICE_ID"
            ;;
    esac
}

do_build() {
    wait_for_existing_build
    # Un `.swift` neuf absent du pbxproj ferait échouer la compilation sur
    # « cannot find … in scope » APRÈS plusieurs minutes de build.
    ensure_project_is_current || exit 1

    if [ "$CLEAN" = true ]; then
        do_clean
    fi

    resolve_build_number

    log "Building ${BOLD}$SCHEME${NC} ($CONFIGURATION) for ${BOLD}$DEVICE_NAME${NC}..."
    local build_start
    build_start=$(date +%s)

    [ "${#XCODE_PKG_FLAGS[@]}" -gt 0 ] && log "Using Xcode package cache: ${XCODE_PKG_CACHE##*/}"

    local mac_flags=()
    if [ "$PLATFORM" = "mac" ]; then
        # NB: no SUPPORTS_MACCATALYST=YES here — the project is SUPPORTS_MACCATALYST=0
        # by design (native calls are gated on isiOSAppOnMac), so the macOS build is
        # an iOS "Designed for iPad" bundle. Forcing Catalyst would break that path
        # and is a no-op against the Designed-for-iPad destination anyway.
        mac_flags=(
            CODE_SIGN_IDENTITY=-
            CODE_SIGNING_REQUIRED=NO
            CODE_SIGNING_ALLOWED=NO
        )
    fi

    # Full log file (same pattern as do_device_deploy_only) so silent failures
    # are visible. -quiet was hiding compile errors that didn't match the
    # error:/warning:/BUILD FAILED regex, causing do_install to ship an old .app.
    local build_log="/tmp/meeshy_sim_build_$$.log"

    set +e
    xcodebuild \
        -project "$PROJECT" \
        -scheme "$SCHEME" \
        -configuration "$CONFIGURATION" \
        -destination "$(build_destination)" \
        -derivedDataPath "$DERIVED_DATA" \
        ${BUILD_LOCATION_OVERRIDES[@]+"${BUILD_LOCATION_OVERRIDES[@]}"} \
        "${XCODE_PKG_FLAGS[@]}" \
        "${mac_flags[@]}" \
        ${BUILD_NUMBER_FLAGS[@]+"${BUILD_NUMBER_FLAGS[@]}"} \
        CODE_SIGN_ALLOW_ENTITLEMENTS_MODIFICATION=YES \
        build >"$build_log" 2>&1
    local status=$?
    set -e

    local build_end
    build_end=$(date +%s)
    local duration=$((build_end - build_start))

    if [ "$status" -ne 0 ]; then
        err "Build FAILED after ${duration}s"
        grep -E "error:|BUILD FAILED" "$build_log" | grep -v "IDEFoundation\|Xcode3Core\|DVTFoundation\|dylib\|Entitlements file.*modified" | head -30 || tail -20 "$build_log"
        cp "$build_log" /tmp/meeshy_sim_last_failure.log
        err "Full log: /tmp/meeshy_sim_last_failure.log"
        rm -f "$build_log"
        exit 1
    fi

    # Surface warnings even on success so we know what the compiler is unhappy about.
    grep -E "warning:" "$build_log" | grep -v "IDEFoundation\|Xcode3Core\|DVTFoundation" | head -10 | while IFS= read -r line; do
        warn "$line"
    done || true

    rm -f "$build_log"
    ok "Build succeeded in ${BOLD}${duration}s${NC}"

    # Verify .app — must be fresher than the build started, otherwise xcodebuild
    # was a no-op against a stale slice and do_install would ship the old bundle.
    if [ ! -d "$(app_path)" ]; then
        err "App bundle not found at: $(app_path)"
        exit 1
    fi
    local app_mtime
    app_mtime=$(stat -f "%m" "$(app_path)" 2>/dev/null || echo 0)
    if [ "$app_mtime" -lt "$build_start" ]; then
        err "App bundle is older than build start ($(date -r "$app_mtime" +%H:%M:%S) < $(date -r "$build_start" +%H:%M:%S)) — xcodebuild produced no new artifact. Stale slice would be installed."
        err "Try: ./meeshy.sh clean && ./meeshy.sh run"
        exit 1
    fi

    # Sign every dylib + the app bundle ad-hoc. iOS 26 simulators refuse to
    # launch unsigned binaries with a misleading SBMainWorkspace denial.
    # Plain `xcodebuild build` for the simulator destination ships unsigned
    # debug dylibs (Meeshy Dev.debug.dylib, MeeshyWidgets.debug.dylib, …)
    # and dyld blows up on first launch with "Trying to load an unsigned
    # library". Doing it here means every `meeshy.sh build/run/restart`
    # produces a launchable bundle.
    if [ "$PLATFORM" != "mac" ]; then
        find "$(app_path)" -name "*.dylib" -exec codesign --sign - --force {} \; 2>/dev/null
        codesign --sign - --force --deep "$(app_path)" 2>/dev/null
    fi
}

do_install() {
    if [ "$PLATFORM" = "mac" ]; then
        ok "macOS app — no install step needed"
        return 0
    fi
    log "Installing..."
    xcrun simctl install "$DEVICE_ID" "$(app_path)"
    ok "Installed"
}

do_launch() {
    if [ "$PLATFORM" = "mac" ]; then
        # A "Designed for iPad" build is an iOS bundle (LSRequiresIPhoneOS=true)
        # that macOS refuses to launch from the CLI ("incorrect executable
        # format"). Mac Catalyst would be CLI-launchable but is off the table —
        # the native call subsystem is gated on isiOSAppOnMac. So we build here
        # and hand off to Xcode for the actual launch.
        warn "macOS \"Designed for iPad\" bundles cannot be launched from the CLI."
        log "Launch from Xcode: select ${BOLD}My Mac (Designed for iPad)${NC}, then press ${BOLD}⌘R${NC}."
        log "Bundle: ${BOLD}$(app_path)${NC}"
        log "Stream the running app's logs with: ${BOLD}./meeshy.sh logs --mac${NC}"
        return 0
    fi

    # Kill existing instance
    xcrun simctl terminate "$DEVICE_ID" "$BUNDLE_ID" 2>/dev/null || true
    sleep 0.5

    log "Launching ${BOLD}$APP_NAME${NC}..."
    local attempts=3
    for i in $(seq 1 $attempts); do
        if xcrun simctl launch "$DEVICE_ID" "$BUNDLE_ID" 2>/dev/null; then
            ok "App launched"
            return 0
        fi
        if [ "$i" -lt "$attempts" ]; then
            warn "Launch attempt $i failed, retrying..."
            sleep 2
        fi
    done
    warn "Auto-launch failed. App installed - launch manually from simulator."
}

# ─── Logging ─────────────────────────────────────────────────────────────────
start_log_stream() {
    mkdir -p "$LOG_DIR"
    LOGFILE="$LOG_DIR/meeshy_$(date +%Y%m%d_%H%M%S).log"

    log "Streaming logs to ${BOLD}$LOGFILE${NC}"
    log "Press ${BOLD}Ctrl+C${NC} to stop"
    echo ""

    if [ "$PLATFORM" = "mac" ]; then
        # Stream logs from the local Mac process
        log stream \
            --level debug \
            --predicate "process == \"$APP_NAME\" OR process == \"$APP_NAME Dev\"" \
            2>&1 | tee -a "$LOGFILE" &
    else
        xcrun simctl spawn "$DEVICE_ID" log stream \
            --level debug \
            --predicate "process == \"$APP_NAME\"" \
            2>&1 | tee -a "$LOGFILE" &
    fi
    LOG_STREAM_PID=$!
}

start_crash_monitor() {
    (
        while true; do
            sleep 5
            if [ "$PLATFORM" = "mac" ]; then
                if ! pgrep -f "/Wrapper/$APP_NAME.app/$APP_NAME" >/dev/null 2>&1; then
                    echo ""
                    err "App appears to have crashed or been terminated."
                    err "Check logs at: $LOGFILE"
                    break
                fi
            else
                local running
                running=$(xcrun simctl spawn "$DEVICE_ID" launchctl list 2>/dev/null | grep "$BUNDLE_ID" || true)
                if [ -z "$running" ]; then
                    echo ""
                    err "App appears to have crashed or been terminated."
                    err "Check logs at: $LOGFILE"
                    break
                fi
            fi
        done
    ) &
    CRASH_MONITOR_PID=$!
}

cleanup() {
    echo ""
    log "Stopping..."
    [ -n "$LOG_STREAM_PID" ] && kill "$LOG_STREAM_PID" 2>/dev/null || true
    [ -n "$CRASH_MONITOR_PID" ] && kill "$CRASH_MONITOR_PID" 2>/dev/null || true
    if [ -n "$LOGFILE" ] && [ -f "$LOGFILE" ]; then
        local lc
        lc=$(wc -l < "$LOGFILE" | xargs)
        ok "Logs saved: ${BOLD}$LOGFILE${NC} ($lc lines)"
    fi
    exit 0
}
trap cleanup SIGINT SIGTERM

# ─── Release Check (mirror Xcode Cloud) ─────────────────────────────────────
# Catches Release/-O/-whole-module-optimization compiler regressions BEFORE
# Xcode Cloud archives. Uses the project's own Release config — never override
# SWIFT_VERSION / SWIFT_OPTIMIZATION_LEVEL via CLI (it would force settings on
# SwiftPM packages like GRDB/Starscream that are not Swift 6 ready and break
# them; Xcode Cloud doesn't do this either).
# #22695 — un client OPAQUE construit sur le poste (scripts/kernel-local.sh on) n'a
# ni somme de contrôle ni build reproductible : il n'entre JAMAIS dans une archive.
# Trois signes suffisent, chacun seul : le dossier local, la variable, ou un
# pbxproj régénéré en mode local (condition KERNEL_LOCAL — jamais le seul nom du
# paquet, que la release publiée référencera un jour). Hors de ces voies, la
# compilation elle-même refuse (#error dans KernelOpaqueProvider.swift).
# Témoin : scripts/check_kernel_local_refusal.sh.
refuse_local_kernel_client() {
    local signe=""
    [ -e ../../packages/KernelOpaque/.local ] && signe="packages/KernelOpaque/.local existe"
    [ -z "$signe" ] && [ -n "${MEESHY_KERNEL_LOCAL:-}" ] && signe="MEESHY_KERNEL_LOCAL est posé"
    [ -z "$signe" ] && grep -qw 'KERNEL_LOCAL' "$PROJECT/project.pbxproj" 2>/dev/null \
        && signe="$PROJECT porte la condition KERNEL_LOCAL (mode local)"
    [ -z "$signe" ] && return 0
    err "Client OPAQUE local détecté ($signe) : aucune archive ne l'embarque."
    err "Jouer \`bash scripts/kernel-local.sh off\` (et retirer MEESHY_KERNEL_LOCAL) avant d'archiver."
    exit 1
}

do_release_check() {
    refuse_local_kernel_client
    log "Release check — mirror Xcode Cloud archive optimizer (no signing)"

    local check_derived="$DERIVED_DATA/ReleaseCheck"
    mkdir -p "$check_derived"

    log "Project Release settings :"
    xcodebuild -showBuildSettings -project "$PROJECT" -scheme "$SCHEME" -configuration Release 2>/dev/null \
        | grep -E "^\s+(SWIFT_OPTIMIZATION_LEVEL|SWIFT_COMPILATION_MODE|SWIFT_VERSION) =" \
        | sed 's/^/    /' || true

    log "Building Release for generic iOS (this exercises -O -wmo)…"
    [ "${#XCODE_PKG_FLAGS[@]}" -gt 0 ] && log "Using Xcode package cache: ${XCODE_PKG_CACHE##*/}"
    set +e
    xcodebuild \
        -project "$PROJECT" \
        -scheme "$SCHEME" \
        -configuration Release \
        -destination 'generic/platform=iOS' \
        -derivedDataPath "$check_derived" \
        "${XCODE_PKG_FLAGS[@]}" \
        -skipPackagePluginValidation \
        -skipMacroValidation \
        CODE_SIGNING_ALLOWED=NO \
        CODE_SIGNING_REQUIRED=NO \
        build 2>&1 \
        | tee "$check_derived/build.log" \
        | grep -E "error:|warning:.*deprecated|PLEASE submit|Stack dump|Command SwiftCompile failed|\*\* BUILD" \
        | head -40
    local rc=${PIPESTATUS[0]}
    set -e

    echo ""
    if [ "$rc" -eq 0 ]; then
        ok "Release check PASSED — Xcode Cloud archive should compile cleanly"
        return 0
    else
        err "Release check FAILED (exit $rc) — full log: $check_derived/build.log"
        echo ""
        echo -e "  ${DIM}If the failure is a swift-frontend crash on a generic class deinit,${NC}"
        echo -e "  ${DIM}see memory/feedback_swift_632_generic_class_deinit_crash.md${NC}"
        return "$rc"
    fi
}

# ─── Release (fastlane → TestFlight / App Store) ─────────────────────────────
# Uploads a Release build to App Store Connect via fastlane, bypassing Xcode
# Cloud entirely. Useful when Xcode Cloud's "Prepare Build for App Store
# Connect" step fails to authenticate (e.g. missing API key in workflow,
# unsigned agreements, app record not yet created).
#
# Uses the ASC API Key checked into the repo at fastlane/AuthKey_5542B6LVNL.p8
# (matching the credentials in fastlane/Fastfile). The .p8 is gitignored in
# production environments — adjust ASC_KEY_FILEPATH below if you rotate keys.
#
# Default: TestFlight (fastlane beta).
# Flag    --appstore : full App Store submission (fastlane release).
# Flag    --skip-tests : skip the unit-test pre-flight run.
do_release() {
    local lane="beta"
    local lane_label="TestFlight"
    [ "${RELEASE_TARGET:-testflight}" = "appstore" ] && { lane="release"; lane_label="App Store"; }

    local key_file="$(pwd)/fastlane/AuthKey_5542B6LVNL.p8"
    if [ ! -f "$key_file" ]; then
        err "ASC API Key missing: $key_file"
        err "Drop the .p8 file there or rotate the key via App Store Connect → Users → Integrations → App Store Connect API"
        return 1
    fi

    # Prefer `bundle exec` for reproducibility (CI parity). Fall back to a
    # globally installed fastlane when bundler can't resolve the locked gems on
    # this machine — e.g. macOS system Ruby against a Gemfile.lock pinned for
    # another platform (the global fastlane/cocoapods already match the lock).
    # NB: `bundle check` is a false positive here (a binary gem present for the
    # wrong arch satisfies it), so we probe the real `bundle exec` resolution.
    local -a fastlane_runner
    if command -v bundle >/dev/null 2>&1 && [ ! -f "Gemfile.lock" ]; then
        log "Bundle install (first-time setup)…"
        bundle install || return 1
        fastlane_runner=(bundle exec fastlane)
    elif command -v bundle >/dev/null 2>&1 && bundle exec ruby -e 'exit 0' >/dev/null 2>&1; then
        fastlane_runner=(bundle exec fastlane)
    elif command -v fastlane >/dev/null 2>&1; then
        warn "Bundler can't resolve the locked gems here → using the global fastlane."
        fastlane_runner=(fastlane)
    else
        err "No usable fastlane. Fix bundler (cd apps/ios && bundle install) or run: gem install fastlane"
        return 1
    fi

    # Match needs MATCH_PASSWORD to decrypt the certificates Git repo. The password
    # was chosen the first time `fastlane match init` ran. We accept it via :
    #   1. MATCH_PASSWORD env var (already supported by fastlane itself)
    #   2. apps/ios/.env file with MATCH_PASSWORD=… (sourced here if present)
    #   3. macOS keychain entry "fastlane-match" (auto-discovered by fastlane match)
    if [ -z "${MATCH_PASSWORD:-}" ] && [ -f ".env" ]; then
        # shellcheck disable=SC1091
        set -a; source .env; set +a
    fi
    if [ -z "${MATCH_PASSWORD:-}" ] && ! security find-generic-password -l "fastlane-match" >/dev/null 2>&1; then
        err "MATCH_PASSWORD is unset and the keychain has no 'fastlane-match' entry."
        echo ""
        echo -e "  ${DIM}fastlane match needs the password chosen at 'fastlane match init' time.${NC}"
        echo -e "  ${DIM}Options :${NC}"
        echo -e "  ${DIM}  1. Pass inline      :${NC} MATCH_PASSWORD=xxx ./meeshy.sh release"
        echo -e "  ${DIM}  2. Store in .env    :${NC} echo 'MATCH_PASSWORD=xxx' >> apps/ios/.env"
        echo -e "  ${DIM}  3. Save to keychain :${NC} cd apps/ios && bundle exec fastlane match appstore --readonly  ${DIM}(prompts once)${NC}"
        echo -e "  ${DIM}  4. Lost the password:${NC} cd apps/ios && bundle exec fastlane match nuke distribution ${DIM}+ recreate (irreversible)${NC}"
        return 1
    fi

    log "Release → $lane_label via fastlane (lane: $lane)"
    log "ASC API Key : $(basename "$key_file") (key_id from Fastfile: 5542B6LVNL)"
    [ -n "${MATCH_PASSWORD:-}" ] && log "MATCH_PASSWORD : sourced (env or .env)"

    local fastlane_args=()
    [ "${SKIP_TESTS:-}" = "true" ] && fastlane_args+=("skip_tests:true")
    [ -n "${RELEASE_CHANGELOG:-}" ] && fastlane_args+=("changelog:${RELEASE_CHANGELOG}")
    [ -n "${RELEASE_VERSION:-}" ] && fastlane_args+=("version:${RELEASE_VERSION}")

    echo ""
    warn "This will : sync certificates · build Release IPA (~15 min) · upload to $lane_label"
    echo ""

    ASC_KEY_FILEPATH="${ASC_KEY_FILEPATH:-$key_file}" \
    ASC_KEY_ID="${ASC_KEY_ID:-5542B6LVNL}" \
    ASC_ISSUER_ID="${ASC_ISSUER_ID:-69a6de89-ae7a-47e3-e053-5b8c7c11a4d1}" \
        "${fastlane_runner[@]}" "$lane" "${fastlane_args[@]}"
    local rc=$?

    echo ""
    if [ "$rc" -eq 0 ]; then
        ok "Release to $lane_label SUCCEEDED"
    else
        err "Release to $lane_label FAILED (exit $rc)"
        echo ""
        echo -e "  ${DIM}Common failures :${NC}"
        echo -e "  ${DIM} - 'Failed to authenticate' → key revoked or expired ; create new one in ASC${NC}"
        echo -e "  ${DIM} - 'App not found' → register me.meeshy.app in App Store Connect → My Apps first${NC}"
        echo -e "  ${DIM} - 'Agreements pending' → sign in ASC → Agreements, Tax, and Banking${NC}"
        echo -e "  ${DIM} - Match certificate errors → ./meeshy.sh release with fresh keychain${NC}"
    fi
    return "$rc"
}

# ─── Release via ANDP (new tool) ─────────────────────────────────────────────
# Uses ANDP (isopen-io/andp) for build number, upload/submit instead of fastlane.
# Flow: build via fastlane build_for_andp (syncs certs, builds IPA, increments build number)
#       then: andp release <ipa> [--group] (TestFlight) or andp release start --ship (App Store)
# Flags: --testflight : upload to TestFlight (default)
#        --appstore : submit to App Store
#        --skip-tests : skip the unit-test pre-flight run.
do_release_andp() {
    refuse_local_kernel_client
    local target="${RELEASE_TARGET:-testflight}"
    local target_label="TestFlight"
    [ "$target" = "appstore" ] && target_label="App Store"

    local key_file="$(pwd)/fastlane/AuthKey_5542B6LVNL.p8"
    if [ ! -f "$key_file" ]; then
        err "ASC API Key missing: $key_file"
        err "Drop the .p8 file there or rotate the key via App Store Connect → Users → Integrations → App Store Connect API"
        return 1
    fi

    # Setup fastlane runner for build phase
    local -a fastlane_runner
    if command -v bundle >/dev/null 2>&1 && [ ! -f "Gemfile.lock" ]; then
        log "Bundle install (first-time setup)…"
        bundle install || return 1
        fastlane_runner=(bundle exec fastlane)
    elif command -v bundle >/dev/null 2>&1 && bundle exec ruby -e 'exit 0' >/dev/null 2>&1; then
        fastlane_runner=(bundle exec fastlane)
    elif command -v fastlane >/dev/null 2>&1; then
        warn "Bundler can't resolve the locked gems here → using the global fastlane."
        fastlane_runner=(fastlane)
    else
        err "No usable fastlane. Fix bundler (cd apps/ios && bundle install) or run: gem install fastlane"
        return 1
    fi

    # MATCH_PASSWORD for fastlane match
    if [ -z "${MATCH_PASSWORD:-}" ] && [ -f ".env" ]; then
        set -a; source .env; set +a
    fi
    if [ -z "${MATCH_PASSWORD:-}" ] && ! security find-generic-password -l "fastlane-match" >/dev/null 2>&1; then
        err "MATCH_PASSWORD is unset and the keychain has no 'fastlane-match' entry."
        echo ""
        echo -e "  ${DIM}fastlane match needs the password chosen at 'fastlane match init' time.${NC}"
        echo -e "  ${DIM}Options :${NC}"
        echo -e "  ${DIM}  1. Pass inline      :${NC} MATCH_PASSWORD=xxx ./meeshy.sh release --andp"
        echo -e "  ${DIM}  2. Store in .env    :${NC} echo 'MATCH_PASSWORD=xxx' >> apps/ios/.env"
        echo -e "  ${DIM}  3. Save to keychain :${NC} cd apps/ios && bundle exec fastlane match appstore --readonly"
        return 1
    fi

    # Check ANDP is installed
    if ! command -v andp >/dev/null 2>&1 && ! python3 -m andp --version >/dev/null 2>&1; then
        err "ANDP not installed. Run: pip install andp"
        return 1
    fi
    local andp_cmd="python3 -m andp"
    command -v andp >/dev/null 2>&1 && andp_cmd="andp"

    log "Release → $target_label via ANDP (build via fastlane build_for_andp)"
    log "ASC API Key : $(basename "$key_file") (key_id: 5542B6LVNL)"
    [ -n "${MATCH_PASSWORD:-}" ] && log "MATCH_PASSWORD : sourced (env or .env)"

    local fastlane_args=()
    [ "${SKIP_TESTS:-}" = "true" ] && fastlane_args+=("skip_tests:true")
    [ -n "${RELEASE_VERSION:-}" ] && fastlane_args+=("version:${RELEASE_VERSION}")

    echo ""
    warn "This will : sync certificates · build Release IPA (~15 min) · hand off to ANDP for $target_label upload"
    echo ""

    # Phase 1: Build IPA via fastlane (no upload yet)
    ASC_KEY_FILEPATH="${ASC_KEY_FILEPATH:-$key_file}" \
    ASC_KEY_ID="${ASC_KEY_ID:-5542B6LVNL}" \
    ASC_ISSUER_ID="${ASC_ISSUER_ID:-69a6de89-ae7a-47e3-e053-5b8c7c11a4d1}" \
        "${fastlane_runner[@]}" build_for_andp "${fastlane_args[@]}"
    local rc=$?

    if [ "$rc" -ne 0 ]; then
        err "Build via fastlane FAILED (exit $rc)"
        return "$rc"
    fi
    ok "IPA built successfully at build/Meeshy.ipa"

    # Phase 2: Upload/submit via ANDP
    local ipa_path="build/Meeshy.ipa"
    if [ ! -f "$ipa_path" ]; then
        err "IPA not found at $ipa_path"
        return 1
    fi

    # Write ANDP secrets file.
    # MUST be .andp/secrets.yml. ANDP resolve la cascade
    # $ANDP_CONFIG_DIR/ → ./.andp/ → ~/.andp/ (andp/paths.py::_candidates) et
    # `misplaced_secrets()` ERREUR EXPRÈS quand un secrets.yml traîne à la
    # racine — pour qu'un fichier au mauvais endroit ne fasse pas basculer un
    # run en DRY-RUN silencieux.
    # Historique 2026-07-28 : l'inverse était vrai le matin (ANDP ne lisait que
    # ./secrets.yml) ; la mise à jour d'ANDP du soir a retourné la règle. Un
    # ./secrets.yml résiduel fait désormais échouer le run avec
    # `config_misplaced` — d'où le rm ci-dessous.
    # .andp/ porte aussi les fichiers d'état de release (artefact andp-state).
    # Les deux chemins sont gitignorés — ce fichier embarque la clé privée .p8.
    rm -f secrets.yml
    mkdir -p .andp
    {
        echo "accounts:"
        echo "  primary:"
        echo "    asc_api:"
        echo "      key_id: \"${ASC_KEY_ID:-5542B6LVNL}\""
        echo "      issuer_id: \"${ASC_ISSUER_ID:-69a6de89-ae7a-47e3-e053-5b8c7c11a4d1}\""
        echo "      key_content: |"
        sed 's/^/        /' "$key_file"
    } > .andp/secrets.yml
    chmod 600 .andp/secrets.yml

    # Compliance policy: andp.yml is tracked and declares it (#9752). Only an
    # andp.yml that is MISSING is written — overwriting would wipe the build
    # targets and the App Store listing it carries.
    if [ ! -f andp.yml ]; then
        {
            echo "compliance:"
            echo "  uses_non_exempt_encryption: false"
        } > andp.yml
    fi

    log "Uploading to $target_label via ANDP…"

    if [ "$target" = "testflight" ]; then
        $andp_cmd release "$ipa_path"
        rc=$?
        if [ "$rc" -eq 0 ]; then
            ok "Release to TestFlight SUCCEEDED"
        else
            err "Release to TestFlight FAILED (exit $rc)"
        fi
    else
        # App Store submit — waits at approval gate
        log "Starting App Store submission (will wait at approval gate)…"
        $andp_cmd release start "$ipa_path" --ship --json | jq .
        rc=$?
        if [ "$rc" -eq 0 ]; then
            ok "Build advanced to App Store approval gate — waiting for environment approval"
        else
            err "App Store submission FAILED (exit $rc)"
        fi
    fi

    return "$rc"
}

# ─── Signature des frameworks embarqués (ITMS-90035) ─────────────────────────
# À l'action `archive`, la signature automatique signe les XCFrameworks binaires
# embarqués (FirebaseAnalytics, GoogleAppMeasurement, GoogleAdsOnDeviceConversion,
# GoogleAppMeasurementIdentitySupport, WebRTC) avec l'identité de DÉVELOPPEMENT.
# `-exportArchive` les re-signe ensuite en Distribution, mais ce « replacing
# existing signature » laisse des métadonnées résiduelles que l'analyseur d'App
# Store Connect rejette : ITMS-90035 « Invalid Signature — Code failed to satisfy
# specified code requirement(s) ».
#
# Le strip DOIT donc courir entre l'archive et l'export, sur TOUS les chemins.
# `meeshy.sh` ne l'appelait sur aucun des deux siens : `archive` et `distribute`
# produisaient des IPA rejetés à l'upload, alors que le build lui-même passait.
strip_embedded_signatures() {
    local archive_path="$1"
    local strip_script="./ci_scripts/ci_post_xcodebuild.sh"

    if [ ! -x "$strip_script" ]; then
        err "Strip script introuvable ou non exécutable: $strip_script"
        err "Sans lui, l'IPA sera rejeté par App Store Connect (ITMS-90035)."
        exit 1
    fi

    log "Stripping embedded framework signatures (ITMS-90035 guard)..."
    CI_XCODEBUILD_ACTION=archive CI_ARCHIVE_PATH="$archive_path" "$strip_script"
    ok "Embedded framework signatures stripped"
}

# Vérifie l'IPA/app EXPORTÉ : chaque framework embarqué doit porter une signature
# de distribution valide. C'est le seul contrôle qui juge le produit livré plutôt
# que le câblage du pipeline — un strip oublié y devient rouge localement au lieu
# de revenir par courriel d'Apple deux jours plus tard.
verify_embedded_signatures() {
    local bundle_path="$1"
    local verify_script="./ci_scripts/verify_embedded_signatures.sh"

    if [ ! -x "$verify_script" ]; then
        err "Verification script introuvable ou non exécutable: $verify_script"
        exit 1
    fi

    log "Verifying embedded framework signatures..."
    if ! "$verify_script" "$bundle_path"; then
        err "Signature verification FAILED — ne pas uploader cet IPA."
        exit 1
    fi
}

# ─── Archive + IPA ───────────────────────────────────────────────────────────
do_archive() {
    refuse_local_kernel_client
    ensure_project_is_current || exit 1

    local archive_config="${CONFIGURATION:-Release}"
    [ "$archive_config" = "Debug" ] && archive_config="Release"

    log "Resolving package dependencies..."
    [ "${#XCODE_PKG_FLAGS[@]}" -gt 0 ] && log "Using Xcode package cache: ${XCODE_PKG_CACHE##*/}"
    xcodebuild -resolvePackageDependencies -project "$PROJECT" "${XCODE_PKG_FLAGS[@]}" 2>/dev/null
    ok "Dependencies resolved"

    local app_label="$APP_NAME"
    [ "$archive_config" != "Release" ] && app_label="$APP_NAME-Dev"

    mkdir -p "$DERIVED_DATA/$archive_config"
    rm -rf "$DERIVED_DATA/$archive_config"/*

    local archive_path="$DERIVED_DATA/$archive_config/$app_label.xcarchive"

    log "Creating archive ($archive_config)..."
    xcodebuild archive \
        -project "$PROJECT" \
        -scheme "$SCHEME" \
        -configuration "$archive_config" \
        -archivePath "$archive_path" \
        -destination "generic/platform=iOS" \
        "${XCODE_PKG_FLAGS[@]}" \
        ONLY_ACTIVE_ARCH=NO \
        2>&1 | if command -v xcpretty &>/dev/null; then xcpretty; else cat; fi

    if [ ! -d "$archive_path" ]; then
        err "Archive creation failed"
        exit 1
    fi
    ok "Archive created: $archive_path"

    strip_embedded_signatures "$archive_path"

    # Export IPA
    log "Exporting IPA (method: $EXPORT_METHOD)..."
    local export_opts="$DERIVED_DATA/$archive_config/ExportOptions.plist"
    cat > "$export_opts" << EOXML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>method</key>
    <string>$EXPORT_METHOD</string>
    <key>uploadSymbols</key>
    <true/>
    <key>compileBitcode</key>
    <false/>
</dict>
</plist>
EOXML

    local export_path="$DERIVED_DATA/$archive_config/IPA"
    xcodebuild -exportArchive \
        -archivePath "$archive_path" \
        -exportPath "$export_path" \
        -exportOptionsPlist "$export_opts" \
        2>&1 | if command -v xcpretty &>/dev/null; then xcpretty; else cat; fi

    local ipa_file
    ipa_file=$(find "$export_path" -name "*.ipa" -type f 2>/dev/null | head -1)
    if [ -z "$ipa_file" ] || [ ! -f "$ipa_file" ]; then
        err "IPA export failed"
        exit 1
    fi

    verify_embedded_signatures "$ipa_file"

    local ipa_size
    ipa_size=$(du -h "$ipa_file" | cut -f1)
    ok "IPA exported: ${BOLD}$ipa_file${NC} ($ipa_size)"
}

# ─── Distribute (App Store / TestFlight) ─────────────────────────────────────
# Automatically handles:
#   B1: CODE_SIGN_IDENTITY → "Apple Distribution"
#   B2: aps-environment   → "production"
do_distribute() {
    refuse_local_kernel_client
    ensure_project_is_current || exit 1

    local dist_config="Release"
    local dist_method="${EXPORT_METHOD:-app-store}"

    echo ""
    echo -e "${BOLD}${CYAN}  Meeshy iOS — App Store Distribution Build${NC}"
    echo ""

    # ── Pre-flight checks ──
    log "Running pre-flight checks..."

    # Verify GoogleService-Info.plist exists (required for Firebase)
    if [ ! -f "Meeshy/GoogleService-Info.plist" ]; then
        err "GoogleService-Info.plist is MISSING."
        err "Create it: Firebase Console → meeshy-me → Add iOS app (me.meeshy.app) → Download plist"
        err "Place it in: apps/ios/Meeshy/GoogleService-Info.plist"
        exit 1
    fi
    ok "GoogleService-Info.plist found"

    # Verify Info.plist has ITSAppUsesNonExemptEncryption
    if ! /usr/libexec/PlistBuddy -c "Print :ITSAppUsesNonExemptEncryption" "Meeshy/Info.plist" &>/dev/null; then
        err "ITSAppUsesNonExemptEncryption missing from Info.plist"
        exit 1
    fi
    ok "Export compliance key present"

    # Verify no empty privacy descriptions
    local privacy_keys=(
        "NSCameraUsageDescription"
        "NSMicrophoneUsageDescription"
        "NSContactsUsageDescription"
        "NSPhotoLibraryUsageDescription"
        "NSPhotoLibraryAddUsageDescription"
        "NSLocationWhenInUseUsageDescription"
        "NSFaceIDUsageDescription"
        "NSSpeechRecognitionUsageDescription"
        "NSVoIPUsageDescription"
    )
    local has_empty=false
    for key in "${privacy_keys[@]}"; do
        local val
        val=$(/usr/libexec/PlistBuddy -c "Print :$key" "Meeshy/Info.plist" 2>/dev/null || echo "__MISSING__")
        if [ "$val" = "" ]; then
            err "Empty privacy description: $key"
            has_empty=true
        fi
    done
    if [ "$has_empty" = true ]; then
        err "Fix empty privacy descriptions before distributing."
        exit 1
    fi
    ok "All privacy descriptions valid"

    # ── B2: Switch aps-environment to production ──
    log "Setting aps-environment to production..."
    cp "$ENTITLEMENTS_FILE" "${ENTITLEMENTS_FILE}.dist-bak"
    /usr/libexec/PlistBuddy -c "Set :aps-environment production" "$ENTITLEMENTS_FILE"
    if [ -f "$NOTIF_ENTITLEMENTS_FILE" ]; then
        cp "$NOTIF_ENTITLEMENTS_FILE" "${NOTIF_ENTITLEMENTS_FILE}.dist-bak"
        /usr/libexec/PlistBuddy -c "Set :aps-environment production" "$NOTIF_ENTITLEMENTS_FILE" 2>/dev/null || true
    fi
    ok "aps-environment → production"

    # Restore entitlements on exit (even on failure)
    restore_dist_entitlements() {
        if [ -f "${ENTITLEMENTS_FILE}.dist-bak" ]; then
            mv "${ENTITLEMENTS_FILE}.dist-bak" "$ENTITLEMENTS_FILE"
        fi
        if [ -f "${NOTIF_ENTITLEMENTS_FILE}.dist-bak" ]; then
            mv "${NOTIF_ENTITLEMENTS_FILE}.dist-bak" "$NOTIF_ENTITLEMENTS_FILE"
        fi
        ok "Entitlements restored to development"
    }
    trap restore_dist_entitlements EXIT

    # ── Clean previous distribution artifacts ──
    log "Cleaning previous distribution artifacts..."
    mkdir -p "$DERIVED_DATA/Distribution"
    rm -rf "$DERIVED_DATA/Distribution"/*

    # ── Resolve dependencies ──
    log "Resolving package dependencies..."
    [ "${#XCODE_PKG_FLAGS[@]}" -gt 0 ] && log "Using Xcode package cache: ${XCODE_PKG_CACHE##*/}"
    xcodebuild -resolvePackageDependencies -project "$PROJECT" "${XCODE_PKG_FLAGS[@]}" 2>/dev/null
    ok "Dependencies resolved"

    # ── Archive with distribution signing (B1) ──
    local archive_path="$DERIVED_DATA/Distribution/$APP_NAME.xcarchive"

    log "Archiving for distribution ($dist_config)..."
    local archive_log="/tmp/meeshy_distribute_archive_$$.log"

    set +e
    xcodebuild archive \
        -project "$PROJECT" \
        -scheme "$SCHEME" \
        -configuration "$dist_config" \
        -archivePath "$archive_path" \
        -destination "generic/platform=iOS" \
        "${XCODE_PKG_FLAGS[@]}" \
        -allowProvisioningUpdates \
        ONLY_ACTIVE_ARCH=NO \
        CODE_SIGN_STYLE=Automatic \
        CODE_SIGN_IDENTITY="Apple Distribution" \
        2>&1 | tee "$archive_log" | if command -v xcpretty &>/dev/null; then xcpretty; else cat; fi
    local archive_rc=${PIPESTATUS[0]}
    set -e

    if [ "$archive_rc" -ne 0 ] || [ ! -d "$archive_path" ]; then
        err "Archive FAILED"
        grep -E "error:" "$archive_log" | head -20 || tail -20 "$archive_log"
        rm -f "$archive_log"
        exit 1
    fi
    rm -f "$archive_log"
    ok "Archive created: $archive_path"

    strip_embedded_signatures "$archive_path"

    # ── Export IPA ──
    log "Exporting IPA (method: $dist_method)..."
    local export_opts="$DERIVED_DATA/Distribution/ExportOptions.plist"
    cat > "$export_opts" << EOXML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>method</key>
    <string>$dist_method</string>
    <key>uploadSymbols</key>
    <true/>
    <key>compileBitcode</key>
    <false/>
    <key>signingStyle</key>
    <string>automatic</string>
</dict>
</plist>
EOXML

    local export_path="$DERIVED_DATA/Distribution/IPA"
    set +e
    xcodebuild -exportArchive \
        -archivePath "$archive_path" \
        -exportPath "$export_path" \
        -exportOptionsPlist "$export_opts" \
        -allowProvisioningUpdates \
        2>&1 | if command -v xcpretty &>/dev/null; then xcpretty; else cat; fi
    local export_rc=${PIPESTATUS[0]}
    set -e

    if [ "$export_rc" -ne 0 ]; then
        err "IPA export failed"
        exit 1
    fi

    local ipa_file
    ipa_file=$(find "$export_path" -name "*.ipa" -type f 2>/dev/null | head -1)
    if [ -z "$ipa_file" ] || [ ! -f "$ipa_file" ]; then
        err "IPA file not found after export"
        exit 1
    fi

    verify_embedded_signatures "$ipa_file"

    local ipa_size
    ipa_size=$(du -h "$ipa_file" | cut -f1)

    # ── Restore entitlements ──
    restore_dist_entitlements
    trap - EXIT

    echo ""
    echo -e "  ${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e "  ${GREEN}${BOLD}  Distribution build complete!${NC}"
    echo -e "  ${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
    echo -e "  ${BOLD}IPA:${NC}     $ipa_file"
    echo -e "  ${BOLD}Size:${NC}    $ipa_size"
    echo -e "  ${BOLD}Method:${NC}  $dist_method"
    echo ""
    echo -e "  ${CYAN}Upload to App Store Connect:${NC}"
    echo -e "    ${DIM}xcrun altool --upload-app -f \"$ipa_file\" -t ios --apiKey <KEY> --apiIssuer <ISSUER>${NC}"
    echo -e "    ${DIM}-- or use Transporter.app / Xcode Organizer${NC}"
    echo ""
}

# ─── Tests ───────────────────────────────────────────────────────────────────
# Exécution PHASÉE (2026-07-04) : le run se termine toujours par la connexion
# réelle au compte de test pour laisser l'app du simulateur dans un état
# connecté (MeeshyTests est hébergé dans Meeshy.app → la session Keychain
# écrite par la phase 3 survit au run).
#   Phase 1 — suites isolées (infra, appels/WebRTC, médias, mocks purs)
#   Phase 2 — connexion & manipulation de contenu : auth/session, stories,
#             posts/feed/reels, traduction, brouillons locaux, UI/UX produit.
#             Contient notamment AuthServiceTests (vrais logout() sur
#             AuthManager.shared) — d'où son passage AVANT la phase 3.
#   Phase 3 — ZZEndStateConnectedSessionTests : login réel avec les creds de
#             test (fastlane/.env → TEST_RUNNER_DEMO_*), jamais de logout.
# La répartition 1/2 est dérivée dynamiquement des noms de classes : toute
# nouvelle suite matchant FINAL_PHASE_CLASS_PATTERN rejoint la phase 2.
END_STATE_SUITE="ZZEndStateConnectedSessionTests"
# Connexion/session : Auth|Session|TwoFactor|EmailVerification|Connection|Guest|Presence|Anonymous
# Contenu produit   : Story|Post|Feed|Reel|Bookmark|Status|Discover|Community|Conversation|Message|Thread|Attachment|Share|Block|Contact|Request|Friend|Voice|Keypad|CallsViewModel|Engagement|Search
# Traduction        : Language|Translat|Compose|Mention
# Brouillons locaux : Draft|EditHistory|Starred|LocallyHidden|Outbox|Offline
# UI/UX/navigation  : Bubble|Skeleton|Themed|Toast|Sync|Consent|Navigation|DeepLink|Router|Tab|Notification|Profile
# État persistant hors-catégorie (wipes UserDefaults réels, cf. classification 2026-07-04) : CallQualitySummary|VoIPPush
FINAL_PHASE_CLASS_PATTERN='Auth|Session|TwoFactor|EmailVerification|Connection|Guest|Presence|Anonymous|Story|Post|Feed|Reel|Bookmark|Status|Discover|Community|Conversation|Message|Thread|Attachment|Share|Block|Contact|Request|Friend|Voice|Keypad|CallsViewModel|Engagement|Search|Language|Translat|Compose|Mention|Draft|EditHistory|Starred|LocallyHidden|Outbox|Offline|Bubble|Skeleton|Themed|Toast|Sync|Consent|Navigation|DeepLink|Router|Tab|Notification|Profile|CallQualitySummary|VoIPPush'
# Jamais exécutées dans les phases 1/2 : perf (opt-in),
# et la suite d'état final (réservée à la phase 3). (BubbleExpandableTextUITests,
# the never-compiled XCUITest suite this list used to defend against, was
# deleted 2026-07-21 — dead code with no UI-testing target to host it; its
# project.yml exclude-list entry left with it.)
NON_PHASE_SUITES="MessageListPerformanceTests BubbleSimpleMessagePerfTests SearchPerformanceTests FocalScrollPassPerfTests"

discover_test_classes() {
    grep -rhoE "class[[:space:]]+[A-Za-z0-9_]+[[:space:]]*:[[:space:]]*XCTestCase" MeeshyTests --include="*.swift" \
        | sed -E 's/.*class[[:space:]]+([A-Za-z0-9_]+).*/\1/' \
        | sort -u
}

# `discover_test_classes` lit les SOURCES, jamais le produit du build. Le projet
# énumère ses fichiers explicitement (aucun PBXFileSystemSynchronizedRootGroup) :
# un test créé sans être enregistré dans project.pbxproj entre quand même dans le
# manifeste `-only-testing` alors qu'il n'est PAS compilé. xcodebuild ne dit rien
# d'une classe sélectionnée qui n'existe pas, et le gate reste VERT avec des
# tests morts (2026-08-11 : MessageMoreJumpsToViewsGuardTests, deux commits,
# 0 symbole dans le bundle, 3 gardes promises jamais exécutées).
#
# Seule la présence du SYMBOLE dans MeeshyTests.xctest fait foi — on la vérifie
# ici, après le build, et un orphelin rend le gate ROUGE. Remède côté dépôt :
# `(cd apps/ios && xcodegen generate)`, puis committer les 4 lignes ajoutées au
# pbxproj (référence légitime d'un fichier neuf, pas du churn).
verify_test_classes_are_compiled() {
    local binary="$DERIVED_DATA/Products/Debug-iphonesimulator/$APP_NAME.app/PlugIns/MeeshyTests.xctest/MeeshyTests"
    if [ ! -f "$binary" ]; then
        warn "Bundle de tests introuvable ($binary) — garde d'orphelins sautée"
        return 0
    fi

    local declared_file compiled_file orphans
    declared_file=$(mktemp) && compiled_file=$(mktemp)
    discover_test_classes > "$declared_file"
    if [ ! -s "$declared_file" ]; then
        rm -f "$declared_file" "$compiled_file"
        return 0
    fi

    nm -a "$binary" 2>/dev/null | grep -oF -f "$declared_file" | sort -u > "$compiled_file" || true
    if [ ! -s "$compiled_file" ]; then
        warn "Aucun symbole de classe de test lisible dans $binary — garde d'orphelins sautée"
        rm -f "$declared_file" "$compiled_file"
        return 0
    fi

    orphans=$(grep -vxF -f "$compiled_file" "$declared_file" || true)
    rm -f "$declared_file" "$compiled_file"
    [ -z "$orphans" ] && return 0

    err "Classes de test ABSENTES du bundle compilé (non enregistrées dans $PROJECT) :"
    printf '  • %s\n' $orphans
    err "Leurs tests ne s'exécutent jamais. Corriger : (cd apps/ios && xcodegen generate) puis committer l'ajout de référence."
    return 1
}

xcpretty_or_cat() {
    if command -v xcpretty &>/dev/null; then xcpretty --test --color; else cat; fi
}

do_test() {
    # Sans cela, une suite non référencée n'est pas compilée : elle sort du
    # bundle sans un mot et le gate reste VERT sur des tests morts.
    ensure_project_is_current || exit 1

    local destination="platform=iOS Simulator,id=$DEVICE_ID"
    local coverage_flag
    coverage_flag=$([ "$COVERAGE" = true ] && echo YES || echo NO)
    local common_flags=(
        -project "$PROJECT"
        -scheme "$SCHEME"
        -destination "$destination"
        -configuration Debug
        -derivedDataPath "$DERIVED_DATA"
        ${BUILD_LOCATION_OVERRIDES[@]+"${BUILD_LOCATION_OVERRIDES[@]}"}
        "${XCODE_PKG_FLAGS[@]}"
        -enableCodeCoverage "$coverage_flag"
    )

    mkdir -p "$TEST_OUTPUT_DIR"
    rm -rf "$TEST_OUTPUT_DIR"/phase0-sdk.xcresult \
           "$TEST_OUTPUT_DIR"/phase1-isolated.xcresult \
           "$TEST_OUTPUT_DIR"/phase2-content.xcresult \
           "$TEST_OUTPUT_DIR"/phase3-connected.xcresult \
           "$TEST_OUTPUT_DIR"/unit-tests.xcresult

    # Phase 0 — suite du package MeeshySDK (MeeshySDKTests + MeeshyUITests du
    # package, scheme MeeshySDK-Package). Sans elle, le gate n'exerçait QUE le
    # bundle de l'app : un test rouge sous packages/MeeshySDK/Tests restait
    # invisible en local et n'apparaissait qu'au push, dans sdk-tests.yml.
    # Hôte xctest distinct de Meeshy.app : aucun effet sur l'état de session, donc
    # elle tourne AVANT les trois phases de l'app. `--skip-sdk` la saute pour une
    # itération rapide sur du code purement app.
    local p0=0
    if [ "$SKIP_SDK_TESTS" = true ]; then
        warn "Phase 0 (package MeeshySDK) sautée (--skip-sdk)"
    else
        log "Phase 0 — suite du package MeeshySDK (scheme MeeshySDK-Package)..."
        ( cd ../../packages/MeeshySDK && xcodebuild test \
            -scheme MeeshySDK-Package \
            -destination "$destination" \
            -resultBundlePath "../../apps/ios/$TEST_OUTPUT_DIR/phase0-sdk.xcresult" \
            -test-timeouts-enabled YES \
            -maximum-test-execution-time-allowance 180 \
            2>&1 | xcpretty_or_cat ) || p0=$?
    fi

    log "Building for testing..."
    # xcpretty tait des erreurs Swift : le journal brut les garde, et l'échec les montre.
    local build_log="$TEST_OUTPUT_DIR/build-for-testing.log" pbuild=0
    xcodebuild build-for-testing "${common_flags[@]}" \
        2>&1 | tee "$build_log" | if command -v xcpretty &>/dev/null; then xcpretty --color; else cat; fi || pbuild=$?
    if [ "$pbuild" -ne 0 ]; then
        grep -E '(^|[[:space:]])error: ' "$build_log" | sort -u | head -40 || true
        err "Compilation des tests : échec (exit $pbuild) — aucun test de l'app n'a tourné, voir $build_log"
        exit 1
    fi

    # Le manifeste des phases 1/2 sort des sources : on le confronte au bundle
    # compilé AVANT de lui faire confiance (cf. verify_test_classes_are_compiled).
    local porphan=0
    verify_test_classes_are_compiled || porphan=$?

    # Répartition dynamique des classes entre phase 1 (skip) et phase 2 (only)
    local phase1_skip=() phase2_only=() cls
    while IFS= read -r cls; do
        [ -z "$cls" ] && continue
        [[ " $NON_PHASE_SUITES $END_STATE_SUITE " == *" $cls "* ]] && continue
        if [[ "$cls" =~ $FINAL_PHASE_CLASS_PATTERN ]]; then
            phase1_skip+=( "-skip-testing:MeeshyTests/$cls" )
            phase2_only+=( "-only-testing:MeeshyTests/$cls" )
        fi
    done < <(discover_test_classes)

    local skip_always=()
    for cls in $NON_PHASE_SUITES; do
        skip_always+=( "-skip-testing:MeeshyTests/$cls" )
    done

    local p1=0 p2=0 p3=0

    log "Phase 1/3 — suites isolées (infra, mocks purs)..."
    xcodebuild test-without-building "${common_flags[@]}" \
        -resultBundlePath "$TEST_OUTPUT_DIR/phase1-isolated.xcresult" \
        -only-testing:MeeshyTests \
        "${skip_always[@]}" \
        -skip-testing:MeeshyTests/$END_STATE_SUITE \
        "${phase1_skip[@]}" \
        2>&1 | xcpretty_or_cat || p1=$?

    log "Phase 2/3 — connexion & manipulation de contenu (${#phase2_only[@]} suites : auth, story, post, traduction, drafts, UI/UX)..."
    xcodebuild test-without-building "${common_flags[@]}" \
        -resultBundlePath "$TEST_OUTPUT_DIR/phase2-content.xcresult" \
        "${phase2_only[@]}" \
        2>&1 | xcpretty_or_cat || p2=$?

    # Phase 3 — connexion finale : les creds passent par l'environnement du
    # runner (préfixe TEST_RUNNER_ → visible du process hôte Meeshy.app).
    local demo_user="${DEMO_USER:-}" demo_password="${DEMO_PASSWORD:-}"
    if [ -z "$demo_user" ] && [ -f fastlane/.env ]; then
        demo_user=$(grep -m1 '^DEMO_USER=' fastlane/.env | cut -d= -f2-)
        demo_password=$(grep -m1 '^DEMO_PASSWORD=' fastlane/.env | cut -d= -f2-)
    fi
    local phase3_skipped=false
    if [ -z "$demo_user" ] || [ -z "$demo_password" ]; then
        phase3_skipped=true
        warn "DEMO_USER/DEMO_PASSWORD introuvables (fastlane/.env) — phase 3 sautée côté test (XCTSkip), l'app restera déconnectée"
    fi

    log "Phase 3/3 — connexion finale au compte de test (laisse l'app connectée)..."
    # Seule phase où le réseau réel est VOULU : sans ce drapeau, l'hôte de
    # test refuse toute requête (TestHarnessNetworkSeal, #10854).
    TEST_RUNNER_DEMO_USER="$demo_user" TEST_RUNNER_DEMO_PASSWORD="$demo_password" \
    TEST_RUNNER_MEESHY_TEST_LIVE_NETWORK=1 \
    xcodebuild test-without-building "${common_flags[@]}" \
        -resultBundlePath "$TEST_OUTPUT_DIR/phase3-connected.xcresult" \
        -only-testing:MeeshyTests/$END_STATE_SUITE \
        2>&1 | xcpretty_or_cat || p3=$?

    [ "$porphan" -eq 0 ] && ok "Garde d'orphelins : toutes les classes de test sont dans le bundle compilé" || err "Garde d'orphelins : des classes de test ne sont PAS compilées (détail ci-dessus)"
    [ "$p0" -eq 0 ] && ok "Phase 0 (package MeeshySDK) : verte" || err "Phase 0 (package MeeshySDK) : échec (exit $p0) — voir $TEST_OUTPUT_DIR/phase0-sdk.xcresult"
    [ "$p1" -eq 0 ] && ok "Phase 1 (isolées) : verte" || err "Phase 1 (isolées) : échec (exit $p1) — voir $TEST_OUTPUT_DIR/phase1-isolated.xcresult"
    [ "$p2" -eq 0 ] && ok "Phase 2 (connexion & contenu) : verte" || err "Phase 2 (connexion & contenu) : échec (exit $p2) — voir $TEST_OUTPUT_DIR/phase2-content.xcresult"
    local p3_require_fail=0
    if [ "$phase3_skipped" = true ]; then
        warn "Phase 3 (état connecté) : SAUTÉE — DEMO_USER absent, XCTSkip, état connecté NON vérifié"
        if [ "$REQUIRE_CONNECTED" = true ]; then
            p3_require_fail=1
            err "--require-connected : phase 3 sautée, état connecté non vérifié — échec du gate"
        fi
    elif [ "$p3" -eq 0 ]; then
        ok "Phase 3 (état connecté) : verte — l'app est connectée au compte de test"
    else
        err "Phase 3 (état connecté) : échec (exit $p3) — voir $TEST_OUTPUT_DIR/phase3-connected.xcresult"
    fi

    if [ "$UI_TESTS" = true ]; then
        log "Running UI tests..."
        xcodebuild test \
            -project "$PROJECT" \
            -scheme "$SCHEME" \
            -destination "$destination" \
            -configuration Debug \
            -derivedDataPath "$DERIVED_DATA" \
            ${BUILD_LOCATION_OVERRIDES[@]+"${BUILD_LOCATION_OVERRIDES[@]}"} \
            "${XCODE_PKG_FLAGS[@]}" \
            -resultBundlePath "$TEST_OUTPUT_DIR/ui-tests.xcresult" \
            -only-testing:MeeshyUITests \
            2>&1 | if command -v xcpretty &>/dev/null; then xcpretty --test --color; else cat; fi || true
        ok "UI tests completed"
    fi

    if [ "$COVERAGE" = true ]; then
        log "Generating coverage report..."
        : > "$TEST_OUTPUT_DIR/coverage.txt"
        local bundle
        for bundle in phase1-isolated phase2-content phase3-connected; do
            if [ -d "$TEST_OUTPUT_DIR/$bundle.xcresult" ]; then
                echo "━━━ $bundle ━━━" >> "$TEST_OUTPUT_DIR/coverage.txt"
                xcrun xccov view --report "$TEST_OUTPUT_DIR/$bundle.xcresult" >> "$TEST_OUTPUT_DIR/coverage.txt" 2>/dev/null || true
            fi
        done
        ok "Coverage report: $TEST_OUTPUT_DIR/coverage.txt"
        head -20 "$TEST_OUTPUT_DIR/coverage.txt"
    fi

    return $(( porphan != 0 || p0 != 0 || p1 != 0 || p2 != 0 || p3 != 0 || p3_require_fail != 0 ? 1 : 0 ))
}

# ─── Setup ───────────────────────────────────────────────────────────────────
do_setup() {
    log "Checking development environment..."

    # Xcode
    if ! command -v xcodebuild &>/dev/null; then
        err "Xcode not installed."
        exit 1
    fi
    ok "$(xcodebuild -version | head -n 1)"

    # SwiftLint
    if command -v swiftlint &>/dev/null; then
        ok "SwiftLint installed"
    else
        warn "SwiftLint not found. Install: brew install swiftlint"
    fi

    # xcpretty
    if command -v xcpretty &>/dev/null; then
        ok "xcpretty installed"
    else
        warn "xcpretty not found. Install: gem install xcpretty"
    fi

    # Resolve SPM deps — share Xcode GUI cache when present so we don't re-clone.
    log "Resolving Swift Package dependencies..."
    xcodebuild -resolvePackageDependencies -project "$PROJECT" "${XCODE_PKG_FLAGS[@]}"
    ok "Dependencies resolved"

    # Make scripts executable
    chmod +x meeshy.sh 2>/dev/null || true
    ok "Setup complete"
}

# ─── Status ──────────────────────────────────────────────────────────────────
do_status() {
    detect_simulator

    echo ""
    # Simulator
    local boot_state
    boot_state=$(xcrun simctl list devices | grep "$DEVICE_ID" | grep -c "Booted" || true)
    if [ "$boot_state" -gt 0 ]; then
        ok "Simulator: ${BOLD}Running${NC} ($DEVICE_NAME)"
    else
        warn "Simulator: Not running ($DEVICE_NAME)"
    fi

    # App
    if [ "$boot_state" -gt 0 ] && is_app_running; then
        ok "App: ${BOLD}Running${NC}"
    else
        warn "App: Not running"
    fi

    # Last build
    local ap
    ap="$(app_path)"
    if [ -d "$ap" ]; then
        local mod_time
        mod_time=$(stat -f "%Sm" -t "%Y-%m-%d %H:%M:%S" "$ap")
        ok "Last build: $mod_time ($CONFIGURATION)"
    else
        warn "No build found"
    fi

    # Logs
    local latest_log
    latest_log=$(ls -t "$LOG_DIR"/meeshy_*.log 2>/dev/null | head -1)
    if [ -n "$latest_log" ]; then
        ok "Latest log: $latest_log"
    fi
    echo ""
}

# ─── Screenshot ──────────────────────────────────────────────────────────────
do_screenshot() {
    detect_simulator
    local output="${1:-screenshots/meeshy_$(date +%Y%m%d_%H%M%S).png}"
    mkdir -p "$(dirname "$output")"
    xcrun simctl io "$DEVICE_ID" screenshot "$output"
    ok "Screenshot: ${BOLD}$output${NC}"
}

# ─── Usage ───────────────────────────────────────────────────────────────────
usage() {
    echo ""
    echo -e "${BOLD}${CYAN}  Meeshy iOS${NC} ${DIM}— unified build tool${NC}"
    echo ""
    echo -e "  ${BOLD}Usage:${NC} ./meeshy.sh <command> [flags]"
    echo ""
    echo -e "  ${BOLD}Commands:${NC}"
    echo -e "    ${GREEN}run${NC}          Build, install, launch + stream logs ${DIM}(default)${NC}"
    echo -e "    ${GREEN}build${NC}        Build only"
    echo -e "    ${GREEN}stop${NC}         Stop running app"
    echo -e "    ${GREEN}restart${NC}      Stop + rebuild + launch"
    echo -e "    ${GREEN}logs${NC}         Stream logs from running app"
    echo -e "    ${GREEN}status${NC}       Show simulator/app status"
    echo -e "    ${GREEN}clean${NC}        Clean build artifacts ${DIM}(add --deep for global caches)${NC}"
    echo -e "    ${GREEN}archive${NC}      Create archive + IPA for distribution"
    echo -e "    ${GREEN}release-check${NC} Mirror Xcode Cloud Release build locally ${DIM}(catch -O/-wmo crashes before push)${NC}"
    echo -e "    ${GREEN}release${NC}      Upload to TestFlight ${DIM}(--fastlane or --andp; fastlane default)${NC}"
    echo -e "    ${GREEN}distribute${NC}   App Store build ${DIM}(auto: signing, aps-environment, preflight)${NC}"
    echo -e "    ${GREEN}test${NC}         Run unit tests ${DIM}(SDK package suite + 3 app phases; --skip-sdk, --ui)${NC}"
    echo -e "    ${GREEN}setup${NC}        Check/install dev dependencies"
    echo -e "    ${GREEN}device${NC}       Pick a device (simulator or physical) and deploy ${DIM}(interactive)${NC}"
    echo -e "    ${GREEN}build-number${NC} Show the build number local builds inject (latest App Store Connect build) ${DIM}(--print: number only, --write: commit it to project.yml + pbxproj)${NC}"
    echo -e "    ${GREEN}screenshot${NC}   Take simulator screenshot"
    echo ""
    echo -e "  ${BOLD}Platform:${NC}"
    echo -e "    ${YELLOW}--iphone${NC}                 iPhone simulator ${DIM}(default)${NC}"
    echo -e "    ${YELLOW}--ipad${NC}                   iPad simulator"
    echo -e "    ${YELLOW}--mac, --macos${NC}            macOS (Designed for iPad — build only, launch via Xcode)"
    echo ""
    echo -e "  ${BOLD}Flags:${NC}"
    echo -e "    ${YELLOW}--clean, -C${NC}              Clean before building"
    echo -e "    ${YELLOW}--release, -r${NC}            Release configuration"
    echo -e "    ${YELLOW}--configuration, -c${NC} <v>  Explicit config (Debug/Release/Staging)"
    echo -e "    ${YELLOW}--method, -m${NC} <v>         Export method (app-store/ad-hoc/development)"
    echo -e "    ${YELLOW}--fastlane${NC}               Use fastlane for release (default)"
    echo -e "    ${YELLOW}--andp${NC}                   Use ANDP for release (new tool)"
    echo -e "    ${YELLOW}--testflight${NC}             Upload to TestFlight (default)"
    echo -e "    ${YELLOW}--appstore${NC}               Submit to App Store"
    echo -e "    ${YELLOW}--skip-tests${NC}             Skip unit tests before release"
    echo -e "    ${YELLOW}--ui${NC}                     Include UI tests"
    echo -e "    ${YELLOW}--skip-sdk${NC}               Skip phase 0 (MeeshySDK package suite)"
    echo -e "    ${YELLOW}--require-connected${NC}      Fail the gate if phase 3 (connected state) was skipped (no DEMO_USER)"
    echo -e "    ${YELLOW}--coverage${NC}               Generate coverage report"
    echo -e "    ${YELLOW}--deep${NC}                   Deep clean (global Xcode caches)"
    echo ""
    echo -e "  ${BOLD}Examples:${NC}"
    echo -e "    ${DIM}./meeshy.sh${NC}                          ${DIM}# Build + run iPhone sim + logs${NC}"
    echo -e "    ${DIM}./meeshy.sh run --ipad${NC}               ${DIM}# Build + run iPad sim + logs${NC}"
    echo -e "    ${DIM}./meeshy.sh run --mac${NC}                ${DIM}# Build macOS app (then launch via Xcode ⌘R)${NC}"
    echo -e "    ${DIM}./meeshy.sh run --clean${NC}              ${DIM}# Clean build + run${NC}"
    echo -e "    ${DIM}./meeshy.sh build --release${NC}          ${DIM}# Release build only${NC}"
    echo -e "    ${DIM}./meeshy.sh build --ipad${NC}             ${DIM}# Build for iPad sim${NC}"
    echo -e "    ${DIM}./meeshy.sh archive -m ad-hoc${NC}        ${DIM}# Ad-hoc IPA${NC}"
    echo -e "    ${DIM}./meeshy.sh release-check${NC}            ${DIM}# Mirror Xcode Cloud Release build (no signing)${NC}"
    echo -e "    ${DIM}./meeshy.sh release${NC}                  ${DIM}# Upload Release to TestFlight via fastlane (default)${NC}"
    echo -e "    ${DIM}./meeshy.sh release --fastlane${NC}       ${DIM}# TestFlight via fastlane (explicit)${NC}"
    echo -e "    ${DIM}./meeshy.sh release --andp${NC}           ${DIM}# TestFlight via ANDP (new tool)${NC}"
    echo -e "    ${DIM}./meeshy.sh release --appstore${NC}       ${DIM}# Submit to App Store${NC}"
    echo -e "    ${DIM}./meeshy.sh release --andp --appstore${NC} ${DIM}# App Store submission via ANDP${NC}"
    echo -e "    ${DIM}./meeshy.sh release --skip-tests${NC}     ${DIM}# TestFlight upload without pre-flight tests${NC}"
    echo -e "    ${DIM}./meeshy.sh distribute${NC}               ${DIM}# App Store / TestFlight build${NC}"
    echo -e "    ${DIM}./meeshy.sh test --ui --coverage${NC}     ${DIM}# All tests + coverage${NC}"
    echo -e "    ${DIM}./meeshy.sh clean --deep${NC}             ${DIM}# Nuke all caches${NC}"
    echo ""
    exit 0
}

# ─── Parse Args ──────────────────────────────────────────────────────────────
COMMAND="${1:-run}"
DEEP_CLEAN=false

# Check if first arg is a known command
case "$COMMAND" in
    run|build|stop|restart|logs|status|clean|archive|release-check|release|distribute|test|setup|screenshot|device|build-number|help|-h|--help)
        shift || true
        ;;
    -*)
        # No command given, flags start immediately — default to "run"
        COMMAND="run"
        ;;
    *)
        err "Unknown command: $COMMAND (use --help)"
        exit 1
        ;;
esac

# Parse remaining flags
while [[ $# -gt 0 ]]; do
    case "$1" in
        --clean|-C)       CLEAN=true; shift ;;
        --release|-r)     CONFIGURATION="Release"; shift ;;
        --testflight)     RELEASE_TARGET="testflight"; shift ;;
        --appstore)       RELEASE_TARGET="appstore"; shift ;;
        --fastlane)       RELEASE_TOOL="fastlane"; shift ;;
        --andp)           RELEASE_TOOL="andp"; shift ;;
        --skip-tests)     SKIP_TESTS=true; shift ;;
        --changelog)      RELEASE_CHANGELOG="$2"; shift 2 ;;
        --version)        RELEASE_VERSION="$2"; shift 2 ;;
        -c|--configuration) CONFIGURATION="$2"; shift 2 ;;
        -m|--method)      EXPORT_METHOD="$2"; shift 2 ;;
        --ui)             UI_TESTS=true; shift ;;
        --skip-sdk)       SKIP_SDK_TESTS=true; shift ;;
        --require-connected) REQUIRE_CONNECTED=true; shift ;;
        --coverage)       COVERAGE=true; shift ;;
        --deep)           DEEP_CLEAN=true; shift ;;
        --print)          BUILD_NUMBER_MODE="print"; shift ;;
        --write)          BUILD_NUMBER_MODE="write"; shift ;;
        --iphone)         PLATFORM="iphone"; shift ;;
        --ipad)           PLATFORM="ipad"; shift ;;
        --mac|--macos)    PLATFORM="mac"; shift ;;
        -h|--help|help)   usage ;;
        *)
            err "Unknown flag: $1 (use --help)"
            exit 1
            ;;
    esac
done

# ─── Execute ─────────────────────────────────────────────────────────────────
case "$COMMAND" in
    help|-h|--help)
        usage
        ;;

    run)
        echo ""
        platform_label="iOS"
        [ "$PLATFORM" = "ipad" ] && platform_label="iPadOS"
        [ "$PLATFORM" = "mac" ] && platform_label="macOS"
        echo -e "${BOLD}${CYAN}  Meeshy $platform_label Build & Run${NC}"
        echo ""
        detect_simulator
        ensure_booted
        do_build
        do_install
        do_launch
        echo ""
        if [ "$PLATFORM" = "mac" ]; then
            # Nothing was CLI-launched (see do_launch) — don't monitor a process
            # that isn't running. Logs become available once the app is launched
            # from Xcode: ./meeshy.sh logs --mac
            ok "Build ready. Launch via Xcode (⌘R on \"My Mac (Designed for iPad)\")."
        elif [ -t 1 ]; then
            # Interactive terminal — stream logs until Ctrl+C
            start_log_stream
            start_crash_monitor
            wait "$LOG_STREAM_PID" 2>/dev/null || true
            cleanup
        else
            # Non-interactive (scripts, CI, agents) — exit immediately
            ok "App running. Use ${BOLD}./meeshy.sh logs${NC} to stream logs."
        fi
        ;;

    build)
        detect_simulator
        do_build
        ;;

    stop)
        detect_simulator
        log "Stopping $APP_NAME..."
        if [ "$PLATFORM" = "mac" ]; then
            pkill -f "/Wrapper/$APP_NAME.app/$APP_NAME" 2>/dev/null || true
        else
            xcrun simctl terminate "$DEVICE_ID" "$BUNDLE_ID" 2>/dev/null || true
        fi
        ok "App stopped"
        ;;

    restart)
        detect_simulator
        ensure_booted
        log "Stopping $APP_NAME..."
        if [ "$PLATFORM" = "mac" ]; then
            pkill -f "/Wrapper/$APP_NAME.app/$APP_NAME" 2>/dev/null || true
        else
            xcrun simctl terminate "$DEVICE_ID" "$BUNDLE_ID" 2>/dev/null || true
        fi
        sleep 1
        do_build
        do_install
        do_launch
        echo ""
        if [ "$PLATFORM" = "mac" ]; then
            ok "Build ready. Launch via Xcode (⌘R on \"My Mac (Designed for iPad)\")."
        elif [ -t 1 ]; then
            start_log_stream
            start_crash_monitor
            wait "$LOG_STREAM_PID" 2>/dev/null || true
            cleanup
        else
            ok "App running. Use ${BOLD}./meeshy.sh logs${NC} to stream logs."
        fi
        ;;

    logs)
        detect_simulator
        start_log_stream
        start_crash_monitor
        wait "$LOG_STREAM_PID" 2>/dev/null || true
        cleanup
        ;;

    status)
        do_status
        ;;

    clean)
        if [ "$DEEP_CLEAN" = true ]; then
            do_clean --deep
        else
            do_clean
        fi
        ;;

    archive)
        do_archive
        ;;

    release-check)
        do_release_check
        ;;

    release)
        if [ "${RELEASE_TOOL:-fastlane}" = "andp" ]; then
            do_release_andp
        else
            do_release
        fi
        ;;

    distribute)
        do_distribute
        ;;

    test)
        detect_simulator
        ensure_booted
        do_test
        ;;

    setup)
        do_setup
        ;;

    screenshot)
        do_screenshot "$1"
        ;;

    build-number)
        case "${BUILD_NUMBER_MODE:-}" in
            print)
                resolve_build_number
                echo "$LOCAL_BUILD_NUMBER"
                ;;
            write)
                echo ""
                echo -e "${BOLD}${CYAN}  Meeshy iOS Build Number${NC}"
                echo ""
                sync_build_number
                echo ""
                ;;
            *)
                echo ""
                echo -e "${BOLD}${CYAN}  Meeshy iOS Build Number${NC}"
                echo ""
                resolve_build_number 2>&1
                log "Les builds locaux l'injectent en build setting ; ${BOLD}--write${NC} le grave dans project.yml et le pbxproj"
                echo ""
                ;;
        esac
        ;;

    device)
        echo ""
        echo -e "${BOLD}${CYAN}  Meeshy iOS Device Deploy${NC}"
        echo ""
        # Avant de compiler : l'app posée sur un appareil réel porte le numéro
        # de la dernière livraison App Store Connect, injecté sans réécrire le
        # dépôt (cf. « Build number des builds LOCAUX »).
        resolve_build_number
        pick_device

        if [ "$PICKED_DEVICE_TYPE" = "physical" ]; then
            # Route to physical device deploy
            PHYSICAL_DEVICE_ID="$PICKED_DEVICE_ID"
            PHYSICAL_DEVICE_NAME="$PICKED_DEVICE_NAME"
            do_device_deploy_only
        else
            # Route to simulator deploy
            DEVICE_ID="$PICKED_DEVICE_ID"
            DEVICE_NAME="$PICKED_DEVICE_NAME"
            ensure_booted
            do_build
            do_install
            do_launch
            echo ""
            ok "App deployed to simulator ${BOLD}$DEVICE_NAME${NC}"
        fi
        ;;
esac
