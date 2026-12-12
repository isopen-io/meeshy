#!/usr/bin/env bash
#
# INSTALLER LES NAVIGATEURS PLAYWRIGHT EN CI — SITE UNIQUE (#23498, suite d'#23474).
#
# POURQUOI CE FICHIER EXISTE
#
# Le 2026-12-12, le premier verdict COMPLET rendu sur `dev` depuis 90 minutes
# (run 48937323880, sha e616a94b) est rouge, et sa cause est hors du dépôt :
#
#     Err:6 https://packages.microsoft.com/ubuntu/24.04/prod noble InRelease
#       403  Forbidden
#     Failed to install browsers
#     Error: Installation process exited with code: 100
#
# `npx playwright install --with-deps chromium` lance `apt-get update` AVANT de
# télécharger le navigateur. Un dépôt tiers de l'image du runner — dont aucune
# garde n'installe rien — refuse, apt sort non nul, et Chromium n'est **jamais**
# téléchargé. Les **16** gardes de la tranche 2 ont alors toutes rougi sur
# « Executable doesn't exist », donc **zéro invariant mesuré**.
#
# C'EST LA MÊME CLASSE QU'#23474, ET SA FORME EST DÉJÀ TRANCHÉE
#
# `scripts/ci/apt-install.sh` l'a fermée pour la passerelle, et sa phrase est
# celle qu'il faut reprendre : **le rafraîchissement des listes cesse d'être un
# verdict.** Ce lot n'invente donc rien — il fait entrer Playwright dans la
# forme existante. Le cliquet d'#23474 ne pouvait pas le voir : il cherche la
# chaîne `apt-get` dans les workflows, et `--with-deps` est de l'apt sous un
# autre nom.
#
# LES TROIS ÉTAGES, ET QUI REND LE VERDICT
#
#   1. les DÉPENDANCES SYSTÈME (`playwright install-deps`) — ADVISORY. C'est
#      l'étage qui touche apt. Les images de runner GitHub portent déjà les
#      bibliothèques de Chromium, donc cet appel est en général un no-op ; quand
#      un tiers refuse, on le DIT et on continue.
#   2. le BINAIRE (`playwright install`) — il ne passe par aucun apt. Son échec
#      est un vrai échec : le téléchargement vient de chez Playwright.
#   3. le LANCEMENT — le verdict. C'est le seul étage qui prouve ce dont les
#      gardes ont besoin : non pas « le téléchargement a rendu 0 » mais « ce
#      binaire DÉMARRE ». Sans lui, une dépendance système réellement absente
#      laisserait l'étape verte et ferait rougir les gardes une par une, en
#      rendant un verdict de garde sur un invariant que personne n'a mesuré.
#
# > **Un garde qui ne peut pas mesurer ne doit pas rendre un verdict de garde.**
# > C'est pourquoi l'étape d'installation ÉCHOUE ici, à un endroit qui ne
# > prétend rien sur le produit, plutôt que de laisser seize gardes échouer à sa
# > place. Les gardes du job exigent en retour que cette étape ait réussi
# > (`steps.navigateurs.outcome == 'success'`), donc elles SAUTENT au lieu de
# > mentir — et `scripts/__tests__/playwright-install.test.mjs` refuse qu'une
# > garde neuve oublie cette précondition.
#
# Ce script NE NOMME AUCUN dépôt fautif, pour la raison qu'#23474 écrit : une
# énumération de tiers porte la seconde affirmation que personne ne vérifie
# (leçon 261). On ne liste pas les tiers ; on cesse de leur laisser le verdict.
#
# APPEL — toujours par un chemin ABSOLU, et le CLI est configurable
#
#   "$GITHUB_WORKSPACE/scripts/ci/playwright-install.sh" <navigateur>...
#
# Le chemin absolu n'est pas une coquetterie : le job `glory-frames` pose
# `defaults.run.working-directory: docs/product/cadres-de-gloire/generateur`,
# donc un `scripts/ci/…` relatif y désigne un fichier qui n'existe pas. La
# première écriture de ce lot l'a fait, et c'est le cliquet qui le garde
# désormais.
#
# `PLAYWRIGHT_CLI` (défaut `npx playwright`) existe pour la même raison : ce
# job installe DÉLIBÉRÉMENT `playwright@1.56.1` dans son répertoire de travail,
# parce que cette version livre le Chromium 141.0.7390.37 qui a produit ses
# cibles versionnées. `npx` y résoudrait une autre version, et la comparaison
# pixel ne vaut qu'à Chromium identique. **Une version épinglée pour une raison
# de MESURE ne se remplace pas par une résolution « équivalente ».**
#
set -uo pipefail

# Le CLI Playwright à employer. Un appelant qui a épinglé sa version la nomme ;
# les autres prennent celle du dépôt.
PLAYWRIGHT_CLI=${PLAYWRIGHT_CLI:-npx playwright}
read -r -a CLI <<< "$PLAYWRIGHT_CLI"

if [ "$#" -eq 0 ]; then
  echo "::error::playwright-install.sh attend au moins un nom de navigateur (ex. chromium)."
  exit 2
fi

# ÉTAGE 1 — les dépendances système. Le seul qui touche apt, donc le seul dont
# le code de sortie est dit sans être propagé.
if ! "${CLI[@]}" install-deps "$@"; then
  echo "::warning::playwright install-deps a refusé (dépôt tiers de l'image du runner). Les bibliothèques de l'image suffisent en général ; c'est le LANCEMENT du navigateur qui tranche (#23498)."
fi

# ÉTAGE 2 — le binaire. Aucun apt sur ce chemin : son échec est un vrai échec.
if ! "${CLI[@]}" install "$@"; then
  echo "::error::playwright install a échoué pour : $*"
  exit 1
fi

# ÉTAGE 3 — le verdict. Un téléchargement qui rend 0 ne prouve pas qu'un
# navigateur DÉMARRE ; les gardes ont besoin du second.
#
# MAIS UNE SONDE QUI NE PEUT PAS TOURNER N'EST PAS UNE PREUVE D'ÉCHEC.
#
# La première écriture de cet étage faisait `require('playwright')` et traitait
# l'absence du module comme un navigateur cassé. Sous le layout ISOLÉ de bun,
# `playwright` est une dépendance TRANSITIVE d'`@playwright/test` : il n'est pas
# résoluble depuis la racine du dépôt. Les quatre tranches de gardes navigateur
# de `dev` sont devenues rouges pour cette seule raison — alors que les étages 1
# et 2 avaient réussi et que le navigateur était bien téléchargé —, et le
# message d'erreur accusait « une dépendance système manque ».
#
# > C'est exactement le défaut que cet étage existe pour fermer, commis par
# > l'étage lui-même : **rendre un verdict sur ce qu'on n'a pas mesuré.** Une
# > sonde qui ne trouve pas son module n'a rien appris du navigateur ; elle le
# > DIT et se saute, au lieu de conclure.
#
# Deux noms sont essayés, parce que les deux appelants n'ont pas le même
# paquet : `playwright` (le job à version épinglée l'installe directement) puis
# `@playwright/test` (dépendance DIRECTE de la racine, qui réexporte `chromium`).
for navigateur in "$@"; do
  sonde=$(node -e "
const noms = ['playwright', '@playwright/test'];
const nom = process.argv[1];
let moteur = null;
for (const candidat of noms) {
  try {
    const mod = require(candidat);
    if (typeof mod?.[nom]?.launch === 'function') { moteur = mod[nom]; break; }
  } catch {}
}
if (moteur === null) { console.log('INDISPONIBLE'); process.exit(0); }
moteur
  .launch({ args: ['--no-sandbox'] })
  .then(async (b) => { const v = b.version(); await b.close(); console.log('OK ' + v); })
  .catch((e) => { console.log('ECHEC ' + String(e).split('\\n')[0]); });
" "$navigateur" 2>&1) || sonde="INDISPONIBLE"

  case "$sonde" in
    OK*)
      echo "navigateur joignable : $navigateur ${sonde#OK }"
      ;;
    INDISPONIBLE*)
      echo "::warning::impossible de SONDER $navigateur — ni \`playwright\` ni \`@playwright/test\` n'est résoluble depuis $(pwd). Le binaire est installé (étage 2 vert) ; la sonde de démarrage est SAUTÉE plutôt que de rendre un verdict sur ce qu'elle n'a pas mesuré (#23498)."
      ;;
    *)
      echo "::error::$navigateur est installé mais ne DÉMARRE pas : ${sonde#ECHEC }"
      echo "::error::Les gardes de ce job sauteront plutôt que de rendre un verdict sur un invariant non mesuré (#23498)."
      exit 1
      ;;
  esac
done
