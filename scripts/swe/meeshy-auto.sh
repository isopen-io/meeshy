#!/bin/bash
# MEESHY EN AUTONOMIE : installe et conduit le développement par un modèle local (#26358).
#
#   meeshy-auto installer              tout installer, puis vérifier (se relance sans risque)
#   meeshy-auto demarrer [agent]       tourne jour et nuit, et repart avec le Mac
#   meeshy-auto arreter                arrête tout ; le lot en cours reprendra où il était
#   meeshy-auto etat | journal         où en est-on
#   meeshy-auto session [agent]        travailler toi-même avec Claude Code, Codex ou OpenCode
#   meeshy-auto verifier               contrôle chaque pièce, sans rien changer
#   meeshy-auto desinstaller           retire les services ; garde les outils et le travail
#
# Le reste va au pilote : ajouter <issue>, retirer <issue>, faire <issue>, pause, reprendre,
# oublier <issue>, regler, essai, fumee staging|production, specifier "…".
set -euo pipefail

MAISON="$HOME/MeeshyAuto"
DEPOT="$MAISON/depot"
JOURNAUX="$MAISON/journaux"
AGENTS_LAUNCHD="$HOME/Library/LaunchAgents"
GITHUB="isopen-io/meeshy"
PORT=8010
MODELE="unsloth/Muse-Glimmer-1.5-30B-GGUF:UD-IQ4_XS"
UID_LOCAL="$(id -u)"
export PATH="$HOME/.bun/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

dis() { printf '\n▸ %s\n' "$1"; }
bon() { printf '  ✓ %s\n' "$1"; }
mal() { printf '  ✗ %s\n' "$1"; MANQUES=$((MANQUES + 1)); }
MANQUES=0
pilote() { node "$DEPOT/scripts/swe/pilote.mjs" "$@"; }
present() { command -v "$1" >/dev/null 2>&1; }

service() { # nom, commande… : un service qui repart seul, au démarrage du Mac comme après une panne
  local nom="me.meeshy.swe-$1"; shift
  local fichier="$AGENTS_LAUNCHD/$nom.plist" arg
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    echo "<plist version=\"1.0\"><dict><key>Label</key><string>$nom</string><key>ProgramArguments</key><array>"
    for arg in "$@"; do echo "<string>$arg</string>"; done
    echo "</array><key>WorkingDirectory</key><string>$DEPOT</string>"
    echo "<key>EnvironmentVariables</key><dict><key>PATH</key><string>$(dirname "$(command -v node)"):$HOME/.bun/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string><key>LANG</key><string>fr_FR.UTF-8</string></dict>"
    echo '<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer><key>ExitTimeOut</key><integer>30</integer><key>ProcessType</key><string>Interactive</string>'
    echo "<key>StandardOutPath</key><string>$JOURNAUX/${nom##*-}.log</string><key>StandardErrorPath</key><string>$JOURNAUX/${nom##*-}.log</string></dict></plist>"
  } > "$fichier"
  plutil -lint -s "$fichier"
}
tourne() { launchctl print "gui/$UID_LOCAL/me.meeshy.swe-$1" 2>/dev/null | grep -q 'state = running'; }
arrete_service() { launchctl bootout "gui/$UID_LOCAL/me.meeshy.swe-$1" 2>/dev/null || true; }
lance_service() { arrete_service "$1"; sleep 1; launchctl bootstrap "gui/$UID_LOCAL" "$AGENTS_LAUNCHD/me.meeshy.swe-$1.plist"; }
genere() {
  curl -s -m 120 "http://127.0.0.1:$PORT/v1/chat/completions" -H 'content-type: application/json' -H 'authorization: Bearer local' \
    -d "{\"model\":\"$MODELE\",\"max_tokens\":4,\"messages\":[{\"role\":\"user\",\"content\":\"ok\"}]}" | grep -q '"choices"'
}

installer() {
  [ "$(uname -m)" = arm64 ] || { echo 'Il faut un Mac Apple Silicon.' >&2; exit 1; }
  [ "$(sysctl -n hw.memsize)" -ge 47000000000 ] || { echo 'Il faut 48 Go de mémoire pour ce modèle.' >&2; exit 1; }
  present brew || { echo 'Installe d’abord Homebrew : https://brew.sh' >&2; exit 1; }
  [ "$(df -g "$HOME" | awk 'NR==2{print $4}')" -ge 120 ] || { echo 'Il faut 120 Go libres.' >&2; exit 1; }

  dis 'Outils'
  local f
  for f in opencode nono gh git xcodegen openjdk@21; do brew list --formula "$f" >/dev/null 2>&1 || present "$f" || brew install "$f"; done
  present splash || brew install incoai/tap/splash
  present codex || brew install --cask codex
  present claude || curl -fsSL https://claude.ai/install.sh | bash
  present node || brew install node@22
  present bun || curl -fsSL https://bun.sh/install | bash
  [ -d '/Applications/Google Chrome.app' ] || brew install --cask google-chrome
  gh auth status >/dev/null 2>&1 || gh auth login --hostname github.com --git-protocol https --web
  bon 'moteur, trois agents, bac à sable, GitHub'

  dis 'Clone de service'
  mkdir -p "$JOURNAUX" "$AGENTS_LAUNCHD"
  [ -d "$DEPOT/.git" ] || git clone -q --no-tags --branch dev "https://github.com/$GITHUB.git" "$DEPOT"
  bon "$DEPOT"

  dis 'Simulateur iOS'
  xcodebuild -version >/dev/null 2>&1 || { echo 'Installe Xcode depuis l’App Store, ouvre-le une fois, puis relance.' >&2; exit 1; }
  xcrun -f metal >/dev/null 2>&1 && xcrun metal --version >/dev/null 2>&1 || xcodebuild -downloadComponent MetalToolchain
  local sim
  for sim in Meeshy-SWE Meeshy-SWE-Production; do
    a_simulateur "$sim" || cree_simulateur "$sim" || { xcodebuild -downloadPlatform iOS; cree_simulateur "$sim"; } \
      || { echo 'Aucun runtime iOS n’accepte d’iPhone : Xcode > Réglages > Composants.' >&2; exit 1; }
    bon "$sim"
  done

  dis 'Compte de recette sur le staging'
  pilote compte
  gh label create agent-local -R "$GITHUB" --color 5319E7 --description 'À traiter en premier par le modèle local (scripts/swe)' 2>/dev/null || true

  dis 'Services'
  local noeud; noeud="$(command -v node)"
  service moteur /usr/bin/caffeinate -is "$noeud" "$DEPOT/scripts/swe/pilote.mjs" moteur
  service boucle /usr/bin/caffeinate -is "$noeud" "$DEPOT/scripts/swe/pilote.mjs" boucle
  mkdir -p "$HOME/.local/bin"
  ln -sf "$DEPOT/scripts/swe/meeshy-auto.sh" "$HOME/.local/bin/meeshy-auto"
  bon 'commande « meeshy-auto » prête'

  dis 'Modèle (21 Go la première fois)'
  tourne moteur || genere || lance_service moteur
  local i=0
  until genere; do i=$((i + 1)); [ "$i" -lt 240 ] || { echo "Le modèle ne démarre pas : $JOURNAUX/moteur.log" >&2; exit 1; }; sleep 15; done
  bon 'il répond'
  verifier
  printf '\nPour lancer : meeshy-auto demarrer\n'
}

# Un runtime peut n'accepter aucun iPhone classique (iOS 27.1 ne sert que l'iPhone Duo) : seule la création le dit.
a_simulateur() { xcrun simctl list devices available | grep -q "$1 ("; }
cree_simulateur() {
  local r t
  for r in $(xcrun simctl list -j runtimes available | plutil -extract runtimes json -o - - 2>/dev/null | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.iOS-[0-9-]+' | sort -uVr); do
    for t in iPhone-17-Pro iPhone-18-Pro iPhone-17; do
      xcrun simctl create "$1" "com.apple.CoreSimulator.SimDeviceType.$t" "$r" >/dev/null 2>&1 && return 0
    done
  done
  return 1
}

verifier() {
  dis 'Vérification'
  local o
  for o in splash opencode claude codex nono gh bun node xcodegen; do present "$o" && bon "$o" || mal "$o manque"; done
  gh api "repos/$GITHUB" -q .permissions.push 2>/dev/null | grep -q true && bon 'GitHub : lecture et écriture' || mal 'GitHub : pas de droit d’écriture (gh auth login)'
  a_simulateur Meeshy-SWE && a_simulateur Meeshy-SWE-Production && bon 'simulateurs' || mal 'simulateurs absents'
  curl -sf -m 15 -o /dev/null https://gate.staging.meeshy.me/health && bon 'staging' || mal 'staging injoignable'
  curl -sf -m 15 -o /dev/null https://gate.meeshy.me/health && bon 'production (lecture seule)' || mal 'production injoignable'
  pilote compte >/dev/null 2>&1 && bon 'compte de recette' || mal 'compte de recette refusé'
  genere && bon 'le modèle génère' || mal 'le modèle ne génère rien'
  [ "$MANQUES" -eq 0 ] && printf '\nTout est prêt.\n' || { printf '\n%s point(s) à régler.\n' "$MANQUES"; return 1; }
}

demarrer() {
  [ -f "$AGENTS_LAUNCHD/me.meeshy.swe-boucle.plist" ] || { echo 'Lance d’abord : meeshy-auto installer' >&2; exit 1; }
  [ -z "${1:-}" ] || pilote regler agent "$1" >/dev/null
  launchctl enable "gui/$UID_LOCAL/me.meeshy.swe-moteur"; launchctl enable "gui/$UID_LOCAL/me.meeshy.swe-boucle"
  tourne moteur || lance_service moteur
  lance_service boucle
  sleep 3; etat
}
arreter() { local s; for s in boucle moteur; do arrete_service "$s"; launchctl disable "gui/$UID_LOCAL/me.meeshy.swe-$s"; done; sleep 2; pilote balayer; echo 'Arrêté. « meeshy-auto demarrer » reprend.'; }
etat() { pilote etat; }

session() {
  genere || { echo 'Le modèle ne répond pas : meeshy-auto demarrer' >&2; exit 1; }
  cd "${MEESHY_DOSSIER:-$PWD}"
  exec env SPLASH_API_KEY=local splash "${1:-claude}" --port "$PORT"
}

case "${1:-}" in
  installer|verifier|arreter|etat) "$1" ;;
  demarrer) demarrer "${2:-}" ;;
  session) session "${2:-}" ;;
  journal) exec tail -n 60 -F "$JOURNAUX/boucle.log" ;;
  desinstaller) for s in boucle moteur; do arrete_service "$s"; rm -f "$AGENTS_LAUNCHD/me.meeshy.swe-$s.plist"; done; rm -f "$HOME/.local/bin/meeshy-auto"; echo "Services retirés. Le travail reste dans $MAISON." ;;
  ajouter|retirer|faire|pause|reprendre|oublier|regler|essai|fumee|specifier|ouvrir|pret|clore) pilote "$@" ;;
  *) sed -n '2,14p' "${BASH_SOURCE[0]}" | cut -c3- ;;
esac
