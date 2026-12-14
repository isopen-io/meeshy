#!/usr/bin/env bash
# L'EXPORT DES GABARITS DEPUIS iOS (#23144, lot C3) — sur un Mac, le simulateur
# démarré. Joue `StickerTemplateExportTests` une fois par langue (le témoin se
# saute sans ses deux variables), puis réunit les sept index.
#
#   apps/web/scripts/sticker-gabarits/export-ios.sh <dossier> [simulateur]
#   cd apps/web && bun scripts/sticker-gabarits.ts --from <dossier> --out <dossier des films>
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "usage : $0 <dossier de l'export> [nom du simulateur]" >&2
  exit 2
fi
mkdir -p "$1"
OUT=$(cd "$1" && pwd)
SIMULATEUR="${2:-Meeshy-iOS26}"
RACINE=$(cd "$(dirname "$0")/../../../.." && pwd)

if pgrep -fl xcodebuild >/dev/null; then
  echo "un xcodebuild tourne déjà : attendre qu'il finisse" >&2
  exit 1
fi

for langue in fr en de es it pt-BR ar; do
  echo "— $langue"
  rm -f "$OUT/index.$langue.json"
  (cd "$RACINE/packages/MeeshySDK" && \
    TEST_RUNNER_STICKER_TEMPLATE_EXPORT_DIR="$OUT" TEST_RUNNER_STICKER_TEMPLATE_EXPORT_LANG="$langue" \
    xcodebuild test -scheme MeeshySDK-Package \
      -destination "platform=iOS Simulator,name=$SIMULATEUR" \
      -testLanguage "$langue" \
      -only-testing:MeeshyUITests/StickerTemplateExportTests/test_export_lesDeuxCentsGabarits_sortentEnPDFAvecLeurIndex \
      -quiet)
  test -s "$OUT/index.$langue.json" || { echo "aucun index pour $langue : le témoin s'est-il sauté ?" >&2; exit 1; }
done

(cd "$RACINE/apps/web" && bun scripts/sticker-gabarits-assemble.ts "$OUT")
