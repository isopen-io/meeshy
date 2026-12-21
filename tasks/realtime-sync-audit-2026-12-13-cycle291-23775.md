# Cycle 291 — « quels cliquets transverses mon diff peut-il casser ? » se lit par une commande (#23775)

## D'où vient ce lot

De mes deux propres régressions des cycles 288 et 289, qui ont rendu `dev`
ROUGE le même jour sur des cliquets que mes gates ne contenaient pas. C'est le
seul lot de ce run qui ne vienne pas d'une issue de la famille temps réel : il
vient de la leçon, et il la rend exécutable.

| ce qui est tombé | ce que le lot avait joué |
|---|---|
| `gateway-file-size-budget` (#4426) — `AuthHandler.ts` à 1 005 lignes | les suites du domaine, `tsc --noEmit`, la voie de parité |
| `tsc-never-loaded-tests-ratchet` (#6160) — quatre `TS2741` | idem, et `tsconfig.json` EXCLUT les tests |

## Pourquoi une commande, et pas une ligne de documentation de plus

Le dépôt l'a déjà tranché deux fois — `dev-verte.mjs` (#21661) et
`lot-libre.mjs` (#22200) — et la seconde fois sur une collision MESURÉE, causée
par une **asymétrie de forme** entre deux étapes du même relevé : celle qui
était une commande à code de sortie a été jouée par les deux sessions, celle qui
était en prose par une sur deux.

« Quels cliquets transverses mon diff peut-il casser ? » était exactement cette
seconde forme.

## Les cinq choses que ce lot a apprises

### 1. Mon premier remède était du même genre que l'erreur qu'il corrigeait

La leçon écrite après la première régression prescrivait « jouer les trois
cliquets de budget ». C'est une LISTE CHOISIE À LA MAIN. Elle a d'ailleurs raté
la seconde régression, que seul un balayage a trouvée — et le balayage n'était
pas dans la prescription, il a été joué par accident.

> **Un remède qui a la forme du défaut ne se voit pas, parce qu'il a l'air d'un
> remède.** Le discriminant est de demander ce que la prescription ferait d'un
> cas qu'on n'a pas encore vu.

### 2. Un cliquet transverse se reconnaît à ce qu'il INVENTORIE, pas à son nom

La convention (`sweep|guard|ratchet|budget`) marche aujourd'hui et rate celui
que quelqu'un nommera autrement — un faux négatif SILENCIEUX, c'est-à-dire la
forme qui coûte.

Le discriminant retenu est celui de `voie-parite.mjs`, appliqué à l'autre
moitié du problème : il se DÉRIVE du CONTENU. Un cliquet transverse parcourt
l'arborescence, interroge `git ls-files` ou lance un compilateur, et son verdict
porte sur ce qu'il a TROUVÉ.

Et les deux instruments sont **complémentaires, pas jumeaux** : la voie de parité
relève les tests qui lisent HORS de leur zone, celui-ci ceux qui INVENTORIENT la
leur. Un test qui parcourt `src/` lit chez lui — **c'est exactement par là que
mes deux régressions sont passées.**

### 3. La dérivation doit suivre les imports d'un cran, et c'est mesuré

`detached-promise-catch-sweep` délègue son parcours à un helper et n'en porte
aucune trace. C'est la leçon
`une-loi-portee-par-un-helper-devient-illisible-au-balayage-qui-la-garde.md`,
rencontrée ici dans le balayage qui garde les balayages. **Prouvé** : retirer le
second cran fait tomber ce cliquet, et lui seul.

Le cran s'arrête à UN : suivre les imports du helper remonterait aux modules de
production, dont beaucoup lisent le disque pour de bonnes raisons, et
l'heuristique cesserait de trier.

### 4. Un inventaire n'est pas toujours un inventaire de FICHIERS

`route-manifest-ratchet` compare le manifeste commité à celui que
`buildRouteManifest` produit en MONTANT le serveur : son corpus est la table des
ROUTES, en mémoire. **Aucune profondeur de suivi d'imports ne l'attraperait** —
mesuré, ni `index.ts` ni `collect.ts` ne portent le moindre signal de parcours,
parce qu'il n'y en a pas à porter.

D'où une courte liste DÉCLARÉE, avec sa raison par entrée — et l'auto-test la
tient honnête dans les DEUX sens : une entrée absente du disque rougit, et une
entrée devenue DÉRIVABLE rougit aussi, parce qu'une liste à la main repousse en
silence et que c'est ce que ce lot existe pour empêcher.

### 5. Un verdict TOUJOURS rouge n'apprend pas à regarder, il apprend à ignorer

Trouvé en jouant la commande pour de bon, et c'est ce qui a changé la forme du
lot. Les 225 cliquets tournent en 314 s — et rendent **ROUGE**, sur trois suites
de la famille des binaires absents (`heif-convert`, `avifenc`, `jpegtran`), que
la CI installe et qu'un conteneur de session n'a pas. **Sept des 225 en
dépendent** (famille `ExifStrip`, `avif-variants`, `stickerAssetGate`).

Un outil local dont le verdict est rouge en permanence est pire qu'absent : il
s'ignore, puis il s'ignore le jour où le rouge est vrai. C'est le symétrique
exact du reproche que le dépôt fait à une suite SAUTÉE — « une suite sautée est
verte, donc son silence ne prouve rien » (#21126) — et la réponse est la même :
**le discriminant est l'ENVIRONNEMENT, et il se dit.**

La dépendance n'est **pas dérivable du contenu**, et c'est mesuré : des trois
suites qui tombent, **une seule nomme son binaire** ; les deux autres
l'atteignent par le module de production qu'elles exercent. D'où une SONDE — le
discriminant que le `CLAUDE.md` racine prescrit déjà — et le code **3**, celui
que `dev-verte.mjs` emploie pour « aucun verdict ».

> La limite est écrite : la sonde ne décide PAS quelles suites sont tombées pour
> cette raison. Elle dit que l'environnement est incomplet, donc que le verdict
> ne peut pas être complet, et elle renvoie à la famille documentée pour que la
> comparaison soit faite — « ce qui n'y figure pas est à vous ».

## Un détail de méthode : j'ai marché dans le piège du cycle 285

En citant le suivi de portée dans le `CLAUDE.md`, j'ai écrit `#23776` **avant
d'ouvrir l'issue**, qui a reçu le numéro **23778**. C'est mot pour mot la leçon
`2026-12-13-un-numero-d-issue-ne-s-ecrit-qu-apres-que-l-issue-existe.md`, écrite
six cycles plus tôt dans ce même run. Corrigé avant la livraison, et noté ici
parce qu'une leçon qu'on refait est une mesure de ce qu'elle vaut.

## Gates

- `node scripts/ci/gates-transverses.mjs --self-test` : VERT — **225 cliquets
  (224 dérivés + 1 déclaré) sur 3 545 suites**, soit 6,3 % : l'heuristique trie.
- `--liste gateway` rend les 225 chemins ; la commande les JOUE et rend son
  verdict par code de sortie.
- `claude-md-paths-exist-guard` : 11 témoins verts.
- **ROUGE PROUVÉ cinq fois, chaque mutation nommant sa propre cause** :
  le parcours d'arborescence quitte le discriminant ⇒ 8 cliquets disparaissent,
  dont les deux tombés · le second cran retiré ⇒ `detached-promise-catch-sweep`,
  et lui seul · le déclaré devient dérivable ⇒ « déclaré ORPHELIN » · la
  dérivation prend tout ⇒ « 3 545 sur 3 545, l'heuristique a cessé de trier » ·
  une mesure vide ⇒ « le balayage ne rend RIEN ».
- **L'ORDRE des trois blocs de l'auto-test est une propriété, et il a dû être
  corrigé** : au premier jet, « la dérivation prend tout » rougissait sur le
  contrôle d'ORPHELIN — un détail — au lieu de « l'instrument a cessé de
  trier ». Le plus GLOBAL rougit désormais d'abord.

## Ce qui reste, nommé

- **#23778** — la portée à `packages/shared` (44 fichiers) et `apps/web` (35),
  chacun avec son lanceur et sa dérivation À MESURER plutôt qu'à recopier.
- **Une zone n'est pas close sur elle-même** : `shared-file-size-budget` vit
  dans les tests de la passerelle et mesure `packages/shared`.
- **#23763** (le découpage d'`AuthHandler.ts`) et **#23768** (le gel de la CI
  des PR) restent ouvertes.
