#!/bin/bash
# =============================================================================
# MEESHY STAGING — script de RELEASE des images, exécuté SUR L'HÔTE FINAL
# =============================================================================
# Ce fichier est la source de vérité de ce que la CI déclenche sur
# `staging.meeshy.me`. Il s'installe en `/usr/local/bin/meeshy-deploy-staging.sh`
# et la clé de déploiement y est contrainte dans `~/.ssh/authorized_keys` :
#
#   command="/usr/local/bin/meeshy-deploy-staging.sh",restrict ssh-ed25519 AAAA...
#
# Quoi que la CI envoie, c'est CE script qui s'exécute ; la demande lui arrive
# en DONNÉE (`$SSH_ORIGINAL_COMMAND`) et n'est jamais évaluée par un shell —
# elle est validée contre la liste blanche ci-dessous. Une clé de CI qui
# ouvrirait un shell root donnerait, en cas de fuite du secret GitHub, la
# machine entière ; celle-ci ne donne que le droit de redéployer des services
# déjà déclarés.
#
# INSTALLATION / MISE À JOUR (session ayant l'accès `root@meeshy.me`) :
#
#   scp infrastructure/scripts/meeshy-deploy-staging.sh \
#       root@meeshy.me:/tmp/meeshy-deploy-staging.sh
#   ssh root@meeshy.me '
#     diff /usr/local/bin/meeshy-deploy-staging.sh /tmp/meeshy-deploy-staging.sh
#     cp -a /usr/local/bin/meeshy-deploy-staging.sh \
#           /usr/local/bin/meeshy-deploy-staging.sh.bak-$(date +%F) 2>/dev/null || true
#     install -m 0755 /tmp/meeshy-deploy-staging.sh /usr/local/bin/meeshy-deploy-staging.sh
#     /usr/local/bin/meeshy-deploy-staging.sh --self-test
#   '
#
# LE DÉFAUT QU'IL FERME (#6556)
#
# L'hôte accumulait une image par service ET PAR VERSION à chaque poussée sur
# `dev`, et rien ne les retirait : le 2026-09-14, `docker pull` a rendu
# `no space left on device`, le déploiement s'est arrêté là et staging a
# continué de servir la version précédente sans que rien ne le dise.
#
# La purge se fait donc AVANT le `pull` — après, elle arrive trop tard : c'est
# l'écriture des couches qui manque de place. Et elle est NON INTERACTIVE :
# `docker image prune` demande `y/N` et, sans terminal, une purge sans `-f`
# lirait une entrée vide, comprendrait « N » et ne retirerait rien — la panne
# de disque reviendrait avec, en prime, la conviction d'avoir purgé.
# =============================================================================

set -uo pipefail
# Aucune expansion de chemin : la demande est une liste de NOMS, et un `*` ne
# doit jamais devenir la liste des fichiers du dossier courant.
set -f

STAGING_DIR="${MEESHY_STAGING_DIR:-/opt/meeshy/staging}"

# ÉNUMÉRÉE, jamais un motif : un service inconnu doit être REFUSÉ, pas deviné.
# `database-staging`, `redis-staging` et les autres porteuses de données n'y
# sont pas — la CI ne construit pas leurs images et ne doit pas pouvoir les
# recréer.
# `media-worker-staging` (#11264) partage l'image de la passerelle : il se
# déploie AVEC elle, sans quoi la file de médias n'aurait aucun consommateur ou
# un consommateur d'une autre version.
SERVICES_AUTORISES="frontend-staging gateway-staging media-worker-staging translator-staging agent-staging static-files-staging"

# Fenêtre de rétention : on garde de quoi revenir en arrière d'une semaine.
RETENTION="${MEESHY_PRUNE_RETENTION:-168h}"
# Au-delà de ce taux d'occupation, la fenêtre se resserre : garder une semaine
# d'images ne sert à rien si le `pull` qui suit ne rentre pas.
SEUIL_DISQUE_PCT="${MEESHY_PRUNE_DISK_THRESHOLD:-80}"
RETENTION_SOUS_PRESSION="${MEESHY_PRUNE_RETENTION_PRESSURE:-24h}"

RC_REFUS=64

# Une demande qui n'est pas un service (#26557) : la liste des index de la base, en LECTURE SEULE. Sa requête est ÉCRITE ICI et
# ne vient jamais de l'appelant : une clé de déploiement ne doit pas pouvoir faire exécuter du JavaScript à la base.
# `scripts/ci/index-du-schema.mjs --self-test` vérifie qu'elle est celle qu'il sait lire.
DEMANDE_INDEX="releve-index-staging"
requete_index() {
  cat <<'JS'
(function(){ const p = process.env.MONGO_READER_PASSWORD; if (p) db.getSiblingDB('admin').auth('reader', p); const m = db.getName() === 'test' ? db.getSiblingDB('meeshy') : db; const out = {}; m.getCollectionNames().forEach(function(c){ if (c.startsWith('system.')) return; out[c] = m.getCollection(c).getIndexes().map(function(i){ return { key: i.key, unique: i.unique === true }; }); }); print('INDEX_DU_SCHEMA ' + JSON.stringify(out)); })()
JS
}

journal() { echo "[$(date -u +%FT%TZ)] $*"; }

# **CE FILTRE EST UNE MESURE DE CONFIDENTIALITÉ, pas du confort de lecture**
# (porté depuis la version installée sur l'hôte, #10387).
#
# `.env` porte des hachages d'authentification (`TRAEFIK_USERS`, `API_USERS`,
# `MONGO_USERS`, `REDIS_USERS`) dont la forme `$apr1$…` contient des `$`.
# Compose les prend pour des références de variables et rend, sur stderr,
# `The "…" variable is not set.` — c'est-à-dire un FRAGMENT DU HACHAGE, en
# clair, dans le journal public du run GitHub Actions. Toute sortie de
# `docker compose` passe donc par ce filtre.
sans_fuite() { grep -avE 'variable is not set|Defaulting to a blank string' || true; }

occupation_disque() {
  df --output=pcent /var/lib/docker 2>/dev/null | tail -1 | tr -dc '0-9' || echo 0
}

# La liste blanche est le SEUL filtre : tout ce qui n'y figure pas est refusé,
# y compris ce qui ressemble à un nom de service. Aucune expansion de shell
# n'a lieu ici — les noms demandés ne sont jamais évalués, seulement comparés.
services_valides() {
  local demande="$1" service
  local retenus=""
  for service in $demande; do
    case " $SERVICES_AUTORISES " in
      *" $service "*) retenus="$retenus $service" ;;
      *) journal "REFUS: service non déclaré « $service »" >&2; return "$RC_REFUS" ;;
    esac
  done
  [ -n "${retenus// /}" ] || { journal "REFUS: aucun service demandé" >&2; return "$RC_REFUS"; }
  echo "${retenus# }"
}

# La purge du disque, non interactive de bout en bout.
#
# 1. Les couches PENDANTES (`<none>`) partent toujours : aucune image nommée
#    ne les référence, aucun retour en arrière n'en dépend.
# 2. Les images NON UTILISÉES par un conteneur partent au-delà de la fenêtre
#    de rétention. `image prune -a` ne touche jamais une image portée par un
#    conteneur existant : la version SERVIE et celle qu'on vient de recréer
#    survivent, quelle que soit la fenêtre.
# 3. Les volumes ne sont JAMAIS purgés ici. `system prune --volumes`
#    retirerait les volumes orphelins — dont ceux qui portent des données de
#    staging qu'on croit anonymes jusqu'au jour où elles manquent.
purger_les_images() {
  local avant apres fenetre="$RETENTION"
  avant="$(occupation_disque)"
  journal "purge: /var/lib/docker à ${avant}% avant"

  if [ "${avant:-0}" -ge "$SEUIL_DISQUE_PCT" ]; then
    fenetre="$RETENTION_SOUS_PRESSION"
    journal "purge: disque au-dessus de ${SEUIL_DISQUE_PCT}% — fenêtre resserrée à $fenetre"
  fi

  docker image prune -f || true
  docker image prune -af --filter "until=$fenetre" || true
  docker builder prune -f || true

  apres="$(occupation_disque)"
  journal "purge: /var/lib/docker à ${apres}% après"
}

deployer() {
  local services="$1"

  cd "$STAGING_DIR" || { journal "ERREUR: $STAGING_DIR introuvable" >&2; return 1; }

  purger_les_images

  journal "pull: $services"
  docker compose pull $services 2>&1 | sans_fuite || return 1

  journal "up: $services"
  docker compose up -d --no-deps $services 2>&1 | sans_fuite || return 1

  sleep 15

  # L'appelant juge sur ce que la machine MONTRE (il y cherche `restarting` /
  # `exited`), jamais sur le code de retour d'`up -d`, qui rend 0 dès que
  # Docker a accepté la commande.
  docker compose ps $services 2>&1 | sans_fuite
}

# Seule la ligne du relevé sort : ni l'accès à la base, ni un message d'erreur de mongosh qui le citerait.
relever_les_index() {
  local U releve
  U="$(docker exec meeshy-gateway-staging printenv DATABASE_URL 2>/dev/null)" || true
  [ -n "$U" ] || { journal "ERREUR: la passerelle de staging ne donne aucun accès à la base" >&2; return 1; }
  export U
  releve="$(requete_index | docker exec -i -e U meeshy-database-staging sh -c 'mongosh "$U" --quiet' 2>/dev/null | grep -ao 'INDEX_DU_SCHEMA {.*}')"
  [ -n "$releve" ] || { journal "ERREUR: la base de staging n'a rendu aucun index" >&2; return 1; }
  echo "$releve"
}

self_test() {
  local echecs=0 sortie rc

  sortie="$(services_valides "gateway-staging frontend-staging")"; rc=$?
  if [ "$rc" -ne 0 ] || [ "$sortie" != "gateway-staging frontend-staging" ]; then
    echo "AVEUGLE: deux services déclarés ont été refusés (rc=$rc, sortie=« $sortie »)." >&2
    echecs=$((echecs + 1))
  fi

  for interdit in "database-staging" "frontend-staging; id" "cat /etc/shadow" ""; do
    services_valides "$interdit" >/dev/null 2>&1; rc=$?
    if [ "$rc" -ne "$RC_REFUS" ]; then
      echo "AVEUGLE: « $interdit » n'a pas été refusé en rc=$RC_REFUS (rc=$rc)." >&2
      echecs=$((echecs + 1))
    fi
  done

  # Le relevé des index est une demande à part, jamais un service, et sa requête ne fait que lire.
  if services_valides "$DEMANDE_INDEX" >/dev/null 2>&1 || requete_index | grep -qiE 'create|drop|insert|update|delete'; then
    echo "AVEUGLE: le relevé des index passe pour un service, ou n'est plus en lecture seule." >&2
    echecs=$((echecs + 1))
  fi

  # La purge doit rester non interactive : une commande sans `-f` attendrait
  # un `y` que personne ne tape.
  if grep -nE '^[[:space:]]*docker [a-z]+ prune' "$0" | grep -vqE '(^|[[:space:]])(-[a-z]*f[a-z]*|--force)([[:space:]]|$)'; then
    echo "AVEUGLE: une purge de ce script attend une confirmation y/N." >&2
    echecs=$((echecs + 1))
  fi

  # La purge précède le pull : après, elle arrive trop tard.
  if [ "$(grep -n 'purger_les_images$' "$0" | tail -1 | cut -d: -f1)" -gt \
       "$(grep -n 'docker compose pull' "$0" | head -1 | cut -d: -f1)" ]; then
    echo "AVEUGLE: la purge ne précède pas le pull." >&2
    echecs=$((echecs + 1))
  fi

  # Toute sortie de compose passe par le filtre de confidentialité.
  if grep -nE '^[[:space:]]*docker compose (pull|up|ps)' "$0" | grep -vq 'sans_fuite'; then
    echo "AVEUGLE: une sortie de docker compose part sans le filtre sans_fuite." >&2
    echecs=$((echecs + 1))
  fi

  [ "$echecs" -eq 0 ] && echo "self-test: 9/9 vérifications passées." && return 0
  echo "self-test: $echecs échec(s)." >&2
  return 1
}

main() {
  [ "${1:-}" = "--self-test" ] && { self_test; return $?; }

  local demande="${SSH_ORIGINAL_COMMAND:-$*}"
  [ "$demande" = "$DEMANDE_INDEX" ] && { relever_les_index; return $?; }

  local services
  services="$(services_valides "$demande")" || return $?

  deployer "$services"
}

main "$@"
