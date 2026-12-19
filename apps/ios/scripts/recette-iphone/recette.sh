#!/usr/bin/env bash
# Recettes caméra et appel sur iPhone réel, lancées depuis le Mac (#21767).
#
#   recette.sh verifier                 prérequis du Mac et de l'iPhone, et quoi installer
#   recette.sh installer [--neuve]      compile et installe la build du dépôt (--neuve : désinstalle d'abord)
#   recette.sh bascule                  #9778  20 bascules vers l'arrière, p95 ≤ 400 ms (automatique)
#   recette.sh attributegraph           #9174  installation neuve, second toucher, photo, vidéo, 2 passes (semi)
#   recette.sh energie                  #11305 appel vidéo de 10 min, flou, look, effet de visage (guidé)
#   recette.sh photo                    #16505 prise de photo, liste pas à pas (guidé)
#   recette.sh cadres                   #9777  chrome sur les cadres, liste pas à pas (guidé)
#   recette.sh tout                     verifier, puis chaque recette sur confirmation
#
# Options : --simuler (sans iPhone, journal fictif), --rejouer <journal|dossier|.trace>,
#   --xy X Y (bascule par coordonnées), --manuel (bascules à la main, journal relevé),
#   --attendu N (bascules, 20), --passes N (#9174, 2), --duree S (énergie, 600), --oui (sans pause).
# Chaque passe écrit apps/ios/test-results/recette/<date>-<recette>/rapport.md (ignoré par git).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IOS_DIR="$(cd "$HERE/../.." && pwd)"
REPO="$(cd "$IOS_DIR/../.." && pwd)"
REMOTE="$IOS_DIR/scripts/iphone-remote/iphone-remote.sh"
REMOTE_PY="$IOS_DIR/scripts/iphone-remote/remote.py"
BUNDLE="me.meeshy.app"
RACINE="${RECETTE_SORTIE:-$IOS_DIR/test-results/recette}"

SIMULER=0
REJOUER=""
MANUEL=0
SANS_PAUSE=0
NEUVE=0
XY=""
ATTENDU=20
PASSES=2
DUREE=600
PAUSE="${RECETTE_PAUSE:-1.2}"
DELAI_LIGNE="${RECETTE_DELAI_LIGNE:-8}"

UDID=""
TRANSPORT=""
PASSE=""
JOURNAL_PIDS=()

analyse() { python3 -I "$HERE/analyse.py" "$@"; }
dire() { printf '\n▸ %s\n' "$*"; }
avertir() { printf '  ! %s\n' "$*" >&2; }
echouer() { printf '\n✗ %s\n' "$*" >&2; exit 1; }

# ─── Interaction ──────────────────────────────────────────────────────────────

# Une consigne à suivre sur l'iPhone ; Entrée quand c'est fait.
attendre() {
  printf '\n  → %s\n' "$*"
  if [ "$SIMULER" = 1 ] || [ "$SANS_PAUSE" = 1 ]; then return; fi
  read -r -p "    Entrée quand c'est fait… " _ </dev/tty
}

# Une question fermée : REPONSE vaut o, n ou s, COMMENTAIRE le reste de la ligne.
demander() {
  printf '\n  ? %s\n' "$*"
  REPONSE="s"
  COMMENTAIRE=""
  if [ "$SIMULER" = 1 ] || [ "$SANS_PAUSE" = 1 ]; then return; fi
  local ligne=""
  read -r -p "    [o]ui / [n]on / [s]auter, puis un commentaire facultatif : " ligne </dev/tty || true
  case "${ligne:0:1}" in
    o|O|y|Y) REPONSE="o" ;;
    n|N) REPONSE="n" ;;
    *) REPONSE="s" ;;
  esac
  COMMENTAIRE="$(printf '%s' "${ligne:1}" | sed 's/^[[:space:]]*//' | tr '\t' ' ')"
}

confirmer() {
  [ "$SANS_PAUSE" = 1 ] && return 0
  local r=""
  read -r -p "  $* [o/n] " r </dev/tty || true
  case "$r" in o|O|y|Y) return 0 ;; *) return 1 ;; esac
}

# ─── Passe, appareil, journal ─────────────────────────────────────────────────

commit_teste() {
  local sha
  sha="$(git -C "$REPO" rev-parse --short=10 HEAD 2>/dev/null || echo '?')"
  if [ -n "$(git -C "$REPO" status --porcelain -- apps/ios packages 2>/dev/null)" ]; then
    sha="$sha + modifications locales"
  fi
  printf '%s' "$sha"
}

preparer_passe() {
  PASSE="$RACINE/$(date +%Y-%m-%d-%H%M%S)-$1"
  mkdir -p "$PASSE/captures"
  dire "Passe $1 → $PASSE"
}

# UDID, TRANSPORT ; IPHONE_UDID et, en Wi-Fi, IPHONE_REMOTE_HOST pour la télécommande.
choisir_appareil() {
  if [ "$SIMULER" = 1 ]; then UDID="simule"; TRANSPORT="wired"; return; fi
  local liste="$PASSE/appareils.json" ligne=""
  xcrun devicectl list devices --json-output "$liste" >/dev/null 2>&1 || true
  if [ -s "$liste" ]; then
    if [ -n "${IPHONE_UDID:-}" ]; then
      ligne="$(analyse appareils "$liste" | grep -F "$IPHONE_UDID" | head -n 1 || true)"
    else
      ligne="$(analyse appareils "$liste" | head -n 1 || true)"
    fi
  fi
  if [ -n "$ligne" ]; then
    UDID="$(printf '%s' "$ligne" | cut -f1)"
    TRANSPORT="$(printf '%s' "$ligne" | cut -f3)"
    local tunnel nom
    nom="$(printf '%s' "$ligne" | cut -f2)"
    tunnel="$(printf '%s' "$ligne" | cut -f4)"
    if [ "$TRANSPORT" = "localNetwork" ] && [ -z "${IPHONE_REMOTE_HOST:-}" ] && [ -n "$tunnel" ]; then
      export IPHONE_REMOTE_HOST="$tunnel"
    fi
    echo "  iPhone : $nom ($UDID, ${TRANSPORT:-transport inconnu})"
  elif command -v idevice_id >/dev/null 2>&1 && [ -n "$(idevice_id -l 2>/dev/null | head -n 1)" ]; then
    UDID="$(idevice_id -l | head -n 1)"
    TRANSPORT="wired"
    echo "  iPhone en USB : $UDID"
  else
    echouer "Aucun iPhone joignable. Lancer « recette.sh verifier »."
  fi
  # Vu sur le bus USB : le journal passe par syslog, quoi que devicectl appelle son transport.
  if command -v idevice_id >/dev/null 2>&1 && idevice_id -l 2>/dev/null | grep -qiF "$UDID"; then
    TRANSPORT="wired"
  fi
  export IPHONE_UDID="$UDID"
  xcrun devicectl device info details --device "$UDID" --json-output "$PASSE/appareil.json" >/dev/null 2>&1 || true
  [ -s "$PASSE/appareil.json" ] && echo "  $(analyse fiche "$PASSE/appareil.json")"
  return 0
}

fiche_args() {
  FICHE=(--commit "$(commit_teste)")
  [ -s "$PASSE/appareil.json" ] && FICHE+=(--fiche "$PASSE/appareil.json")
  if [ "$SIMULER" = 1 ]; then
    FICHE+=(--note "Simulation sans iPhone : journal fictif, ne vaut pas recette")
  elif [ -n "$REJOUER" ]; then
    FICHE+=(--note "Rejeu de $REJOUER : l'appareil et le commit sont ceux du Mac au moment du rejeu")
  fi
  return 0
}

# Capture l'écran dans captures/<nom>.png ; imprime le nom du fichier, ou rien.
capture() {
  local f="$PASSE/captures/$1.png"
  [ "$SIMULER" = 1 ] && return 0
  pymobiledevice3 developer dvt screenshot --udid "$UDID" "$f" >/dev/null 2>&1 \
    || xcrun devicectl device capture screenshot --device "$UDID" --destination "$f" >/dev/null 2>&1 \
    || true
  if [ -s "$f" ]; then
    printf '%s' "$1.png"
  else
    avertir "capture « $1 » impossible (iOS 17+ : lancer « sudo pymobiledevice3 remote tunneld » dans un autre terminal)"
  fi
}

# Le flux du journal de l'iPhone vers <fichier>. syslog (USB) ne relance pas l'app ;
# console (USB ou Wi-Fi) relance Meeshy sous `devicectl --console`.
journal_demarrer() {
  local fichier="$1" filtre="${2:-}" source="${RECETTE_JOURNAL:-auto}"
  if [ "$source" = "auto" ]; then
    if [ "$TRANSPORT" = "wired" ] && command -v pymobiledevice3 >/dev/null 2>&1; then source="syslog"; else source="console"; fi
  fi
  if [ "$source" = "syslog" ]; then
    if [ -n "$filtre" ]; then
      PYTHONUNBUFFERED=1 pymobiledevice3 syslog live --udid "$UDID" -pn "$filtre" >"$fichier" 2>&1 &
    else
      PYTHONUNBUFFERED=1 pymobiledevice3 syslog live --udid "$UDID" >"$fichier" 2>&1 &
    fi
  else
    journal_console "$fichier"
    return 0
  fi
  JOURNAL_PIDS+=("$!")
  echo "  Journal ($source) → $fichier"
}

journal_console() {
  xcrun devicectl device process launch --device "$UDID" --terminate-existing --console \
    --environment-variables '{"OS_ACTIVITY_DT_MODE": "enable"}' "$BUNDLE" >"$1" 2>&1 &
  JOURNAL_PIDS+=("$!")
  echo "  Console de Meeshy (relancée par devicectl) → $1"
}

journal_arreter() {
  local pid
  for pid in "${JOURNAL_PIDS[@]+"${JOURNAL_PIDS[@]}"}"; do
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
  JOURNAL_PIDS=()
}
trap journal_arreter EXIT

telecommande_prete() { python3 "$REMOTE_PY" sleep 0 >/dev/null 2>&1; }
telecommande() { python3 "$REMOTE_PY" "$@"; }

rapport() {
  echo
  echo "────────────────────────────────────────────────────────────────────────"
  cat "$PASSE/rapport.md"
  echo "────────────────────────────────────────────────────────────────────────"
  echo "Rapport : $PASSE/rapport.md   (à coller en commentaire de l'issue)"
}

# ─── installer ────────────────────────────────────────────────────────────────

# La build la plus récente du dépôt, compilée par meeshy.sh ou par la télécommande.
app_compilee() {
  find "$IOS_DIR/Build" -maxdepth 6 -type d -path '*Debug-iphoneos/Meeshy.app' -print0 2>/dev/null \
    | xargs -0 ls -dt 2>/dev/null | head -n 1
}

installer_app() {
  local reutiliser="${1:-0}" app=""
  [ "$reutiliser" = 1 ] && app="$(app_compilee)"
  if [ -z "$app" ]; then
    dire "Compilation et installation de la build du dépôt (meeshy.sh device)…"
    (cd "$IOS_DIR" && ./meeshy.sh device)
  else
    dire "Installation de $app"
    xcrun devicectl device install app --device "$UDID" "$app"
  fi
}

desinstaller_app() {
  dire "Désinstallation de Meeshy : session, cache et permissions repartent de zéro."
  xcrun devicectl device uninstall app --device "$UDID" "$BUNDLE" || avertir "désinstallation refusée (app absente ?)"
}

cmd_installer() {
  preparer_passe installation
  choisir_appareil
  [ "$NEUVE" = 1 ] && desinstaller_app
  installer_app 0
}

# ─── verifier ─────────────────────────────────────────────────────────────────

cmd_verifier() {
  local manques=0
  present() {
    local nom="$1" conseil="$2"; shift 2
    if "$@" >/dev/null 2>&1; then
      printf '  ok      %s\n' "$nom"
    else
      printf '  MANQUE  %s\n          → %s\n' "$nom" "$conseil"
      manques=$((manques + 1))
    fi
  }
  dire "Prérequis du Mac"
  present "macOS" "ces recettes tournent sur le Mac relié à l'iPhone" test "$(uname -s)" = Darwin
  present "Xcode (xcodebuild)" "installer Xcode depuis l'App Store, puis : sudo xcode-select -s /Applications/Xcode.app && xcodebuild -runFirstLaunch" xcodebuild -version
  present "xcrun devicectl" "fourni par Xcode 15 ou plus récent : mettre Xcode à jour" xcrun devicectl list devices
  present "xcrun xctrace (#11305)" "fourni par Xcode : xcode-select doit viser Xcode.app, pas les Command Line Tools" xcrun xctrace version
  present "python3 ≥ 3.9" "brew install python" python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))'
  present "iproxy et idevice_id (télécommande en USB)" "brew install libimobiledevice" command -v iproxy idevice_id
  present "pymobiledevice3 (journal, captures, plantages)" "python3 -m pip install --user -U pymobiledevice3   (ou : pipx install pymobiledevice3)" command -v pymobiledevice3
  present "xcodegen (projet de la télécommande)" "brew install xcodegen" command -v xcodegen

  dire "iPhone"
  PASSE="$(mktemp -d)"
  xcrun devicectl list devices --json-output "$PASSE/appareils.json" >/dev/null 2>&1 || true
  local liste=""
  [ -s "$PASSE/appareils.json" ] && liste="$(analyse appareils "$PASSE/appareils.json")"
  if [ -z "$liste" ]; then
    printf '  MANQUE  iPhone appairé et joignable\n'
    printf '          → brancher en USB, déverrouiller, « Faire confiance » ; Réglages → Confidentialité et sécurité → Mode développeur\n'
    manques=$((manques + 1))
  else
    while IFS=$'\t' read -r udid nom transport tunnel; do
      printf '  ok      %s (%s, %s%s)\n' "$nom" "$udid" "$transport" "${tunnel:+, tunnel $tunnel}"
      if xcrun devicectl device info details --device "$udid" --json-output "$PASSE/d.json" >/dev/null 2>&1; then
        printf '          %s\n' "$(analyse fiche "$PASSE/d.json")"
      fi
      if [ "$transport" = "localNetwork" ]; then
        printf '          Wi-Fi : la télécommande vise le tunnel (IPHONE_REMOTE_HOST=%s, posé seul par recette.sh) ;\n' "$tunnel"
        printf '          le journal passe par « devicectl --console », qui relance Meeshy.\n'
      fi
    done <<<"$liste"
  fi
  rm -rf "$PASSE"

  dire "Télécommande"
  if telecommande_prete; then
    echo "  ok      serveur XCUITest joignable"
  else
    echo "  info    pas lancée : « recette.sh bascule » la démarre (≈ 2 min), ou « $REMOTE start »"
  fi
  echo
  if [ "$manques" -gt 0 ]; then
    echo "$manques prérequis manquent."
    return 1
  fi
  echo "Tout est prêt."
}

# ─── bascule (#9778) ──────────────────────────────────────────────────────────

# Attend la <n>-ième ligne « camera switch » du journal.
attendre_ligne() {
  local n="$1" fichier="$2" debut=$SECONDS
  while [ $((SECONDS - debut)) -lt "$DELAI_LIGNE" ]; do
    local vues
    vues="$(grep -c 'camera switch to' "$fichier" 2>/dev/null || true)"
    [ "${vues:-0}" -ge "$n" ] && return 0
    sleep 0.3
  done
  return 1
}

# Le centre du cadre que la télécommande renvoie (« ok (x, y, l, h) »), en points.
centre() {
  printf '%s' "$1" | grep -oE -- '-?[0-9]+(\.[0-9]+)?' | head -n 4 | tr '\n' ' ' \
    | awk 'NF == 4 { printf "%d %d", $1 + $3 / 2, $2 + $4 / 2 }'
}

boucle_bascule() {
  local journal="$1" total=$((ATTENDU * 2)) i reponse
  local manquees=0
  for i in $(seq 1 "$total"); do
    if [ -z "$XY" ]; then
      reponse="$(telecommande tap composer.camera.flip || true)"
      XY="$(centre "$reponse")"
      if [ -z "$XY" ]; then
        echouer "Bascule introuvable (« $reponse »). En mode tremplin, passer --xy X Y (points, lus par « $REMOTE tree » hors tremplin ou sur une capture ÷ échelle), ou --manuel."
      fi
      echo "  Bascule repérée au point $XY"
    else
      # shellcheck disable=SC2086 # XY porte « x y » : deux arguments voulus.
      telecommande xy $XY >/dev/null
    fi
    if attendre_ligne "$i" "$journal"; then
      printf '  bascule %2d/%d\r' "$i" "$total"
    else
      manquees=$((manquees + 1))
      avertir "bascule $i : aucune ligne « camera switch » au journal en ${DELAI_LIGNE} s"
      if [ "$i" -eq 1 ]; then
        avertir "le journal ne voit pas la bascule : essayer RECETTE_JOURNAL=console, ou vérifier que la build contient la ligne en .notice"
      fi
    fi
    sleep "$PAUSE"
  done
  echo
  [ "$manquees" -eq 0 ] || avertir "$manquees bascules sans ligne : le rapport dira « incomplet »"
}

cmd_bascule() {
  preparer_passe bascule
  local journal="$PASSE/journal.log"
  if [ "$SIMULER" = 1 ]; then
    analyse exemple-bascule --attendu "$ATTENDU" >"$journal"
  elif [ -n "$REJOUER" ]; then
    cp "$REJOUER" "$journal"
  else
    choisir_appareil
    if [ "$MANUEL" = 0 ] && ! telecommande_prete; then
      dire "Télécommande absente : lancement (compile et remplace l'app, ≈ 2 min)"
      "$REMOTE" start
    fi
    journal_demarrer "$journal" Meeshy
    attendre "Ouvre le composeur de story et touche la scène : le viseur s'arme sur l'objectif ARRIÈRE et montre l'image."
    capture viseur-avant >/dev/null
    if [ "$MANUEL" = 1 ]; then
      attendre "Touche la bascule d'objectif $((ATTENDU * 2)) fois, en laissant l'image revenir à chaque fois."
    else
      boucle_bascule "$journal"
    fi
    capture viseur-apres >/dev/null
    sleep 2
    journal_arreter
  fi
  fiche_args
  local code=0
  analyse bascule "$journal" --attendu "$ATTENDU" "${FICHE[@]}" >"$PASSE/rapport.md" || code=$?
  rapport
  return "$code"
}

# ─── attributegraph (#9174) ───────────────────────────────────────────────────

plantages_meeshy() {
  pymobiledevice3 crash ls --udid "$UDID" 2>/dev/null | grep -i 'meeshy' | sed 's#.*/##' | sort || true
}

recuperer_plantages() {
  local avant="$1" dossier="$2" apres nouveaux tmp
  apres="$(plantages_meeshy)"
  nouveaux="$(comm -13 <(printf '%s\n' "$avant") <(printf '%s\n' "$apres") | sed '/^$/d')"
  [ -z "$nouveaux" ] && return 0
  mkdir -p "$dossier/plantages"
  tmp="$(mktemp -d)"
  pymobiledevice3 crash pull --udid "$UDID" "$tmp" >/dev/null 2>&1 || true
  while IFS= read -r nom; do
    find "$tmp" -name "$nom" -exec cp {} "$dossier/plantages/" \; 2>/dev/null || true
    [ -e "$dossier/plantages/$nom" ] || : >"$dossier/plantages/$nom"
  done <<<"$nouveaux"
  rm -rf "$tmp"
  avertir "rapport(s) de plantage neuf(s) : $(printf '%s' "$nouveaux" | tr '\n' ' ')"
}

etape_ag() {
  local dossier="$1" n="$2" consigne="$3" question="$4" capt
  attendre "$consigne"
  capt="$(capture "passe-$(basename "$dossier")-$n")"
  demander "$question"
  local res="sauté"
  case "$REPONSE" in o) res="oui" ;; n) res="NON" ;; esac
  printf '%s\t%s%s%s\n' "$question" "$res" "${COMMENTAIRE:+ — $COMMENTAIRE}" "${capt:+ ($capt)}" >>"$dossier/etapes.tsv"
}

passe_ag() {
  local k="$1" dossier="$PASSE/passe-$1" avant
  mkdir -p "$dossier"
  dire "Passe $k/$PASSES : installation neuve. Meeshy perd sa session : il faudra se reconnecter."
  avant="$(plantages_meeshy)"
  desinstaller_app
  if [ "$k" -eq 1 ] && [ "${RECETTE_REUTILISER:-0}" != 1 ]; then installer_app 0; else installer_app 1; fi
  journal_console "$dossier/console.log"
  if [ "$TRANSPORT" = "wired" ] && command -v pymobiledevice3 >/dev/null 2>&1; then
    PYTHONUNBUFFERED=1 pymobiledevice3 syslog live --udid "$UDID" >"$dossier/syslog.log" 2>&1 &
    JOURNAL_PIDS+=("$!")
  fi
  etape_ag "$dossier" 1 "Connecte-toi (compte de test), puis ouvre le composeur de story sur une scène vide." \
    "Le composeur est ouvert ?"
  etape_ag "$dossier" 2 "Touche la scène UNE fois : le viseur s'arme et l'alerte d'accès à la caméra paraît. Ne réponds pas encore." \
    "Le viseur s'est armé avec l'alerte ?"
  etape_ag "$dossier" 3 "Touche la scène une SECONDE fois, l'alerte encore à l'écran." \
    "L'app tient (aucun gel, aucune fermeture) ?"
  etape_ag "$dossier" 4 "Autorise la caméra, puis prends une PHOTO dans la scène." \
    "La photo est prise et l'app tient ?"
  etape_ag "$dossier" 5 "Reviens au viseur et FILME 3 secondes dans la scène." \
    "La vidéo est prise et l'app tient ?"
  sleep 3
  journal_arreter
  recuperer_plantages "$avant" "$dossier"
}

cmd_attributegraph() {
  preparer_passe attributegraph
  local k
  if [ "$SIMULER" = 1 ]; then
    for k in $(seq 1 "$PASSES"); do
      mkdir -p "$PASSE/passe-$k"
      printf 'Launched application with %s bundle identifier.\ncamera shutter: 82 ms after the touch\n' "$BUNDLE" \
        >"$PASSE/passe-$k/console.log"
      printf 'second toucher\tsauté (simulation)\n' >"$PASSE/passe-$k/etapes.tsv"
    done
  elif [ -n "$REJOUER" ]; then
    cp -R "$REJOUER"/passe-* "$PASSE/"
  else
    choisir_appareil
    for k in $(seq 1 "$PASSES"); do passe_ag "$k"; done
  fi
  fiche_args
  analyse attributegraph "$PASSE"/passe-* "${FICHE[@]}" >"$PASSE/rapport.md"
  rapport
}

# ─── listes guidées (#16505, #9777) ───────────────────────────────────────────

liste_guidee() {
  local issue="$1" titre="$2" liste="$HERE/listes/$1.md" journal="" n=0 section etape capt
  preparer_passe "liste-$issue"
  if [ "$SIMULER" = 0 ]; then
    choisir_appareil
    if [ "$issue" = 16505 ]; then
      journal="$PASSE/journal.log"
      journal_demarrer "$journal" Meeshy
    fi
  fi
  : >"$PASSE/reponses.tsv"
  while IFS=$'\t' read -r -u 3 section etape; do
    n=$((n + 1))
    printf '\n[%s]' "$section"
    demander "$etape"
    capt="$(capture "$(printf 'etape-%02d' "$n")")"
    printf '%s\t%s\t%s\t%s\t%s\n' "$section" "$etape" "$REPONSE" "$COMMENTAIRE" "$capt" >>"$PASSE/reponses.tsv"
  done 3< <(analyse etapes "$liste")
  journal_arreter
  fiche_args
  local extra=()
  [ -n "$journal" ] && extra=(--journal "$journal")
  analyse liste "$PASSE/reponses.tsv" --titre "$titre" --issue "#$issue" "${extra[@]+"${extra[@]}"}" "${FICHE[@]}" \
    >"$PASSE/rapport.md"
  rapport
}

cmd_photo() { liste_guidee 16505 "prise de photo : objectifs, flash, délai, cadrage, orientation"; }
cmd_cadres() { liste_guidee 9777 "contrôles posés sur un cadre, en capture et en appel"; }

# ─── energie (#11305) ─────────────────────────────────────────────────────────

exporter_trace() {
  local trace="$1" schema
  xcrun xctrace export --input "$trace" --toc >"$PASSE/toc.xml"
  while IFS= read -r schema; do
    xcrun xctrace export --input "$trace" \
      --xpath "/trace-toc/run[@number=\"1\"]/data/table[@schema=\"$schema\"]" \
      >"$PASSE/table-$schema.xml" 2>/dev/null || avertir "export de $schema impossible"
  done < <(analyse tables "$PASSE/toc.xml")
}

scenario() {
  demander "$1"
  printf 'appel\t%s\t%s\t%s\n' "$1" "$REPONSE" "$COMMENTAIRE" >>"$PASSE/scenario.tsv"
}

cmd_energie() {
  preparer_passe energie
  local trace="$PASSE/appel.trace" gabarit="${RECETTE_GABARIT:-}"
  : >"$PASSE/scenario.tsv"
  if [ "$SIMULER" = 1 ]; then
    analyse exemple-energie "$PASSE"
    gabarit="Power Profiler"
    trace="(simulation)"
  else
    if [ -n "$REJOUER" ]; then
      trace="$REJOUER"
    else
      choisir_appareil
      xcrun xctrace list templates >"$PASSE/gabarits.txt" 2>&1 || true
      [ -n "$gabarit" ] || gabarit="$(analyse gabarit "$PASSE/gabarits.txt" || true)"
      [ -n "$gabarit" ] || echouer "Aucun gabarit d'énergie dans « xctrace list templates » ($PASSE/gabarits.txt). Choisir avec RECETTE_GABARIT=…"
      echo "  Gabarit : $gabarit"
      scenario "Lance un appel VIDÉO avec un compte de test (l'autre bout sur un second appareil). L'appel est établi ?"
      scenario "Active le flou d'arrière-plan. Il est appliqué ?"
      scenario "Choisis un look (filtre de couleur). Il est appliqué ?"
      scenario "Active un effet de visage. Il suit le visage ?"
      attendre "L'enregistrement de ${DUREE} s commence : garde l'appel ouvert, écran allumé, iPhone débranché du secteur si possible."
      # shellcheck disable=SC2086 # RECETTE_ENERGIE_CIBLE porte plusieurs arguments voulus.
      xcrun xctrace record --template "$gabarit" --device "$UDID" ${RECETTE_ENERGIE_CIBLE:---attach Meeshy} \
        --time-limit "${DUREE}s" --output "$trace" >"$PASSE/record.log" 2>&1 &
      local pid=$! debut=$SECONDS
      while kill -0 "$pid" 2>/dev/null; do
        sleep 10
        if [ $(((SECONDS - debut) % 120)) -lt 10 ]; then capture "appel-$((SECONDS - debut))s" >/dev/null; fi
        printf '  enregistrement %4d/%d s\r' $((SECONDS - debut)) "$DUREE"
      done
      echo
      wait "$pid" || { tail -20 "$PASSE/record.log"; echouer "xctrace record a échoué. Essayer RECETTE_ENERGIE_CIBLE=--all-processes."; }
      scenario "L'appel a tenu jusqu'au bout, avec les trois effets ?"
    fi
    exporter_trace "$trace"
  fi
  fiche_args
  local tables=()
  for t in "$PASSE"/table-*.xml; do [ -e "$t" ] && tables+=("$t"); done
  analyse energie "$PASSE/toc.xml" "${tables[@]+"${tables[@]}"}" --gabarit "$gabarit" --scenario "$PASSE/scenario.tsv" \
    --trace "$trace" "${FICHE[@]}" >"$PASSE/rapport.md"
  rapport
}

# ─── tout ─────────────────────────────────────────────────────────────────────

cmd_tout() {
  cmd_verifier || confirmer "Des prérequis manquent. Continuer quand même ?" || exit 1
  local r
  for r in bascule attributegraph photo cadres energie; do
    if confirmer "Lancer la recette « $r » ?"; then "cmd_$r" || avertir "recette « $r » rendue en échec"; fi
  done
  dire "Rapports sous $RACINE"
}

# ─── Entrée ───────────────────────────────────────────────────────────────────

commande="${1:-}"
[ $# -gt 0 ] && shift
while [ $# -gt 0 ]; do
  case "$1" in
    --simuler) SIMULER=1 ;;
    --rejouer) REJOUER="${2:?--rejouer <fichier|dossier>}"; shift ;;
    --manuel) MANUEL=1 ;;
    --oui) SANS_PAUSE=1 ;;
    --neuve) NEUVE=1 ;;
    --xy) XY="${2:?--xy X Y} ${3:?--xy X Y}"; shift 2 ;;
    --attendu) ATTENDU="${2:?}"; shift ;;
    --passes) PASSES="${2:?}"; shift ;;
    --duree) DUREE="${2:?}"; shift ;;
    *) echouer "option inconnue : $1" ;;
  esac
  shift
done
FICHE=()

case "$commande" in
  verifier|preparer) cmd_verifier ;;
  installer) cmd_installer ;;
  bascule) cmd_bascule ;;
  attributegraph) cmd_attributegraph ;;
  energie) cmd_energie ;;
  photo) cmd_photo ;;
  cadres) cmd_cadres ;;
  tout) cmd_tout ;;
  *) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//' ;;
esac
