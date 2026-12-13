#!/usr/bin/env bash
# =============================================================================
# LA BASE D'UN CLIQUET DE VERSION — UN SHA SUR UNE POUSSÉE, UNE BRANCHE SUR UNE PR
# (#23753)
# =============================================================================
#
# Les cliquets de version des packs (#10278 cadres, #23144 stickers) comparent
# l'arbre sous test à une BASE. Le choix de cette base n'est pas le même selon
# l'événement, et les deux moitiés ont chacune leur raison :
#
# - **POUSSÉE** — la base est le SHA d'AVANT la poussée (`github.event.before`).
#   Relire la branche ici la compare à son propre FUTUR : la cadence de fusion de
#   ce dépôt étant de quelques minutes, `origin/dev` a presque toujours avancé
#   entre la poussée et le job, et le commit testé se voit reprocher de ne pas
#   servir des packs publiés APRÈS lui. Mesuré sur le run 49112244726 (poussée de
#   `f29865c9` à 12:56, job à 13:01, `dev` quatre commits plus loin) : **13
#   violations** contre la branche relue, **0** contre le SHA d'avant la poussée.
#   `Qualité TS` et `Verdict CI` rougissaient donc sur un dépôt correct, et un
#   rouge dont personne ne peut dire s'il est le sien est un rouge qu'on apprend
#   à ignorer (#23396).
#
# - **PULL REQUEST** — la base reste la branche CIBLE **VIVANTE**, et c'est
#   délibéré. C'est elle qui attrape `reuses-baseline`, le défaut sérieux de la
#   famille : deux CONTENUS différents publiés sous un même numéro de version.
#   Geler la base au SHA d'ouverture de la PR le manquerait dès qu'un pack est
#   publié pendant la vie de la PR. Et la base est la branche CIBLE, jamais `dev`
#   en dur : une PR de correctif vers `main` pendant que `dev` a monté une
#   version rendrait `below-baseline` sur un dépôt correct (#10278).
#
# - **DISPATCH ET PLANIFIÉ** — `github.event.before` est absent, donc la branche
#   courante, qui se compare à elle-même : un no-op assumé. Le cliquet y vaut par
#   sa confrontation à `retained.json`, qui ne dépend d'aucune base.
#
# Écrit UNE fois pour les deux cliquets : la forme était dupliquée dans deux
# étapes, et deux témoins en gelaient chacun une copie.
#
# Rend la référence sur la sortie standard ; tout le reste part sur l'erreur
# standard, pour que l'appelant puisse la capturer par `$(...)`.
set -euo pipefail

SHA_NUL=0000000000000000000000000000000000000000

# Ne va chercher que ce qui manque : le checkout des jobs est à profondeur 1,
# mais un objet déjà présent n'a pas à être refetché — ce qui rend aussi cette
# unité jouable hors réseau, donc testable.
#
# Une BRANCHE se va-chercher par un REFSPEC EXPLICITE, jamais par son seul nom :
# le checkout d'un job restreint `remote.origin.fetch` à la seule branche
# extraite, si bien qu'un `git fetch origin main` ne poserait PAS
# `refs/remotes/origin/main` — on lirait alors une référence que le fetch n'a
# pas écrite. C'est le témoin de ce site qui l'a attrapé (le premier jet passait
# `origin/<branche>` à `git fetch`, qui n'est pas un nom de branche).
present() { git cat-file -e "$1^{commit}" 2>/dev/null; }

if [ -n "${BASE_SHA:-}" ] && [ "${BASE_SHA}" != "$SHA_NUL" ]; then
  present "$BASE_SHA" || git fetch --no-tags --depth=1 origin "$BASE_SHA" >&2
  printf '%s\n' "$BASE_SHA"
else
  : "${BASE_BRANCH:?BASE_BRANCH est requis quand BASE_SHA est absent}"
  present "origin/$BASE_BRANCH" ||
    git fetch --no-tags --depth=1 origin "+refs/heads/$BASE_BRANCH:refs/remotes/origin/$BASE_BRANCH" >&2
  printf '%s\n' "origin/$BASE_BRANCH"
fi
