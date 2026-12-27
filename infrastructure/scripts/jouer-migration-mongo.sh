#!/bin/bash
# =============================================================================
# JOUER UNE MIGRATION MONGODB, avec l'accès de la base (#26557)
# =============================================================================
# `docker exec … mongosh meeshy --quiet < fichier.js`, écrit dans d'anciennes
# migrations, n'a AUCUN accès : chaque lecture est refusée, mongosh continue
# ligne par ligne, et la sortie finit par « Créés (0), Déjà présents (0) ».
# Cela ressemble à un succès. Ici :
#   - l'accès est celui de la passerelle, lu sur l'hôte, jamais affiché ;
#   - une base qui ne rend aucune collection arrête tout (sortie 2) ;
#   - la migration se joue comme un FICHIER : sa première erreur l'arrête.
#
# Usage :
#   infrastructure/scripts/jouer-migration-mongo.sh staging <fichier.js> [DRY_RUN=1 …]
#   FEU_VERT=<nom du fichier> infrastructure/scripts/jouer-migration-mongo.sh production <fichier.js> [DRY_RUN=1 …]
#
# La production attend le feu vert du porteur et une sauvegarde vérifiée (#9223) :
# FEU_VERT nomme le fichier autorisé, il ne vaut que pour lui.
# =============================================================================
set -euo pipefail

refuser() { echo "REFUS : $*" >&2; exit 64; }

[ $# -ge 2 ] || refuser "usage : $0 staging|production <fichier.js> [NOM=valeur …]"
base="$1"; fichier="$2"; shift 2
[ -f "$fichier" ] || refuser "fichier introuvable : $fichier"

case "$base" in
  staging) passerelle=meeshy-gateway-staging; conteneur=meeshy-database-staging ;;
  production)
    passerelle=meeshy-gateway; conteneur=meeshy-database
    [ "${FEU_VERT:-}" = "$(basename "$fichier")" ] || refuser "la production attend le feu vert du porteur : FEU_VERT=$(basename "$fichier")"
    ;;
  *) refuser "base inconnue : $base (staging ou production)" ;;
esac

options=""
for option in "$@"; do
  [[ "$option" =~ ^[A-Z_]+=[A-Za-z0-9._-]+$ ]] || refuser "option illisible : $option (attendu NOM=valeur)"
  options="$options -e $option"
done

dans_le_conteneur='f=$(mktemp /tmp/migration.XXXXXX); trap "rm -f $f" EXIT; cat > "$f"
mongosh "$U" --quiet --eval "quit(db.getCollectionNames().length > 0 ? 0 : 2)" >/dev/null 2>&1 || { echo "ILLISIBLE : la base ne rend aucune collection, rien n a ete joue" >&2; exit 2; }
mongosh "$U" --quiet "$f"'

echo "$base : $(basename "$fichier")$options"
ssh -o ConnectTimeout=20 "${MEESHY_HOTE:-root@meeshy.me}" "
  U=\$(docker exec $passerelle printenv DATABASE_URL) || exit 2
  [ -n \"\$U\" ] || { echo 'ILLISIBLE : aucun acces a la base' >&2; exit 2; }
  export U
  docker exec -i -e U$options $conteneur sh -c '$dans_le_conteneur'
" < "$fichier"
