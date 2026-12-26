#!/usr/bin/env bash
#
# INSTALLER DES PAQUETS APT EN CI — SITE UNIQUE (#23474).
#
# Pourquoi ce fichier existe. Le 2026-12-12, `dev` est rouge (verdict
# 618edfbb, run 48906417174) : le job « Tests · gateway · tranche 3/3 » meurt
# AVANT d'avoir lancé un seul témoin, parce que
#
#     Err:6 https://packages.microsoft.com/ubuntu/24.04/prod noble InRelease
#       403  Forbidden
#
# fait sortir `apt-get update` en 1. Les 23 listes Ubuntu sont toutes
# `Hit`/`Get` ; aucun de nos paquets ne vient de ce dépôt ; ce dépôt est dans
# l'image du runner GitHub, pas dans notre dépôt. Un tiers que le job n'utilise
# pas décidait si nos tests tournent.
#
# La boucle de reprise de #21126 n'y pouvait rien, et c'est la leçon :
# **une boucle de reprise ne soigne qu'une panne TRANSITOIRE.** Elle a été
# écrite pour un miroir qui CALE (run 42104330831, 19 min sur 97 paquets) ;
# devant un refus PERMANENT elle rejoue trois fois le même 403 et rend le même
# rouge, trente secondes plus tard.
#
# Ce que ce script change : **le rafraîchissement des listes cesse d'être un
# verdict.** Le contrat d'une étape d'installation est « les paquets demandés
# sont là » — c'est donc `apt-get install` qui tranche, et lui seul. Un archive
# Ubuntu réellement cassé reste rouge (l'install échoue, faute de listes) ; un
# dépôt tiers qui refuse ne l'est plus.
#
# Ce script NE NOMME AUCUN dépôt fautif, et c'est volontaire. Retirer
# `microsoft*.list` aurait marché aujourd'hui et ouvert une énumération à tenir
# à jour (leçon 261 : une énumération porte toujours la seconde affirmation que
# personne ne vérifie — « ce sont LES dépôts qui peuvent tomber »). On ne liste
# pas les tiers : on cesse de leur laisser le verdict.
#
# Usage :
#   scripts/ci/apt-install.sh [--option-apt...] <paquet> [<paquet>...]
#
# Les arguments de tête qui commencent par `-` passent tels quels à
# `apt-get install` : les étapes passerelle y mettent
# `--no-install-recommends`, les étapes traducteur non, exactement comme
# avant ce lot. **Le script ne CHOISIT pas ce jeu d'options** — un défaut
# `--no-install-recommends` imposé à tous aurait changé en silence ce que les
# quatre étapes traducteur installent, au prétexte de corriger un dépôt tiers.
#
# Le script ne vérifie aucun binaire : la preuve que le binaire attendu est
# joignable reste chez l'appelant, qui est le seul à savoir quelle commande il
# attend de quel paquet.

set -uo pipefail

# Les annotations `::error::`/`::warning::` partent sur STDOUT : c'est le flux
# où GitHub lit les commandes de workflow. Le code de sortie, lui, suffit à
# rendre l'étape rouge.

APT_FLAGS=()
while [ "$#" -gt 0 ] && [ "${1#-}" != "$1" ]; do
  APT_FLAGS+=("$1")
  shift
done

if [ "$#" -eq 0 ]; then
  echo "::error::apt-install.sh attend au moins un nom de paquet."
  exit 2
fi

# Un miroir qui CALE doit échouer VITE et se retenter, pas consommer le budget
# des tests : délai réseau court, reprises internes, chaque tentative bornée
# par `timeout` (#21126, run 42104330831).
APT_OPTS=(-o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20)

# `apt-get update` est ADVISORY. Son code de sortie est dit, jamais propagé :
# il vaut 1 dès qu'UNE source refuse, y compris une source dont on n'installe
# rien. Ce qu'on en veut est l'effet de bord — des listes Ubuntu fraîches —
# et l'install dira s'il l'a obtenu.
refresh_lists() {
  if sudo timeout "$1" apt-get "${APT_OPTS[@]}" update; then
    return 0
  fi
  echo "::warning::apt-get update a refusé au moins une source. Les listes Ubuntu suffisent en général ; c'est apt-get install qui tranche (#23474)."
  return 0
}

# Un `timeout` qui tue apt PENDANT l'installation laisse dpkg INTERROMPU, et
# toute reprise échoue alors sur « dpkg was interrupted » (2026-11-19,
# run 44452585237, deux fois de suite).
repair_dpkg() {
  sudo timeout 240 dpkg --configure -a || true
}

# Un miroir LENT n'est pas un miroir qui cale : il répond, donc aucun délai
# réseau ne tombe. Le 2026-12-26 celui d'Azure servait 100 Ko/s : 950 s pour ce
# qui en prend 25, trois tentatives sur le même miroir, et la tranche 2/3 de la
# passerelle tuée à 30 min avec ses 19 410 tests verts (run 51899324554). La
# reprise passe donc au miroir SUIVANT de la liste du runner, sans en nommer un.
MIRROR_LIST="${APT_MIRROR_LIST:-/etc/apt/apt-mirrors.txt}"
next_mirror() {
  [ -f "$MIRROR_LIST" ] && [ "$(grep -c . "$MIRROR_LIST")" -gt 1 ] || return 0
  sudo sed -i.precedent 1d "$MIRROR_LIST"
  echo "apt : on passe au miroir suivant, $(head -1 "$MIRROR_LIST")"
}

for attempt in 1 2 3; do
  # Le premier essai est court : il en prend 25 s d'habitude.
  if [ "$attempt" = 1 ]; then refresh_max=60 install_max=150; else refresh_max=240 install_max=300; fi
  refresh_lists "$refresh_max"
  if sudo timeout "$install_max" apt-get "${APT_OPTS[@]}" install -y ${APT_FLAGS[@]+"${APT_FLAGS[@]}"} "$@"; then
    exit 0
  fi
  if [ "$attempt" = 3 ]; then
    echo "::error::apt-get install a échoué après 3 tentatives pour : $*"
    exit 1
  fi
  echo "apt : tentative $attempt en échec, nouvelle tentative dans 10 s"
  sleep 10
  repair_dpkg
  next_mirror
done
