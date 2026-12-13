# Cycle 292 — l'auteur d'une édition apprend que ses mentions n'ont pas pu être établies (#23781)

## D'où vient ce lot

Du cycle précédent, et pas comme une suite choisie : **#23639 a été fermée par
la fusion de sa PR AVANT les trois commits qui lui donnaient un effet.** Sur
`dev`, pendant un cycle, le vocabulaire a existé seul — `mentionsResolutionField`
et ses deux formes, avec sa décision et ses sept témoins — et **personne ne le
prononçait** : aucun accusé ne posait le champ, aucun client ne le lisait.

C'est le défaut du cycle 122 — « un correctif dont la valeur n'atteint aucun
lecteur n'a corrigé personne » — reproduit par la **mécanique de fusion** plutôt
que par un oubli de conception. Un seul des commits manquants avait survécu, sur
la branche de la session précédente ; les deux autres n'existaient pas.

## Les trois temps

| temps | site | ce qu'il fait |
|---|---|---|
| 1 | `socketio/handlers/MessageHandler.ts` | l'accusé SOCKET porte le champ (commit repris de la branche de la session précédente) |
| 2 | `routes/messages-writes.ts` | l'accusé REST — le transport du web et d'iOS — fait de même |
| 3 | `apps/web/src/lib/api/edit-message.ts`, `.../view/use-message-edit.ts` | le web l'AFFICHE, dans les sept langues |

Dans les trois, la diffusion `message:edited` **ne porte pas** le champ : le
destinataire du signal est l'AUTEUR seul, et la diffuser l'apprendrait à des
lecteurs tiers que cela ne regarde pas.

## Les quatre choses que ce lot a apprises

### 1. Ma première justification du témoin de porte était FAUSSE

C'est la leçon du cycle, et elle est écrite :
`tasks/lessons/2026-12-13-un-temoin-de-porte-se-justifie-par-la-mutation-qui-le-distingue-du-temoin-de-valeur.md`.

`PUT /messages/:messageId` ne déclare aucun `response:`. J'ai posé un témoin qui
lit la DÉCLARATION de route (`onRoute`) et écrit, pour le justifier, qu'« aucun
témoin de valeur ne tomberait » si la route gagnait un schéma.

**Mesuré faux** : sous un schéma MUET sur le marqueur, les deux tombent.

La phrase ne rendait pas le témoin inutile — elle le rendait **injustifié**. La
bonne mutation existait et je ne l'avais pas cherchée : un schéma **OUVERT**
(`additionalProperties: true`), sous lequel le champ PASSE, les trois témoins de
valeur restent VERTS, et celui-ci rougit SEUL.

> **Deux témoins ne sont des filets distincts que si l'on connaît une mutation
> qui en fait tomber un sans l'autre.** Tant qu'on ne l'a pas nommée, on a un
> doublon dont on ignore qu'il en est un — ou un filet distinct dont on ne sait
> pas dire ce qu'il attrape.

Et la mesure a changé ce que le témoin EST : non pas un filet plus large sur le
même défaut, mais une **sur-approximation assumée** qui rougit sur tout schéma
ne nommant pas le marqueur, *y compris celui qui le laisserait passer*. Sa
valeur est d'être le fil de déclenchement du « piège armé » du cycle 84.

### 2. Une mutation se pose DANS la garde qu'elle prétend affaiblir

La première mutation écrite contre `saysMentionsUnresolved` — `A || Boolean(x)`,
posée HORS de la chaîne de garde — a fait tomber **trois témoins d'un autre
lot** (#10581). Non parce que la propriété était violée : parce qu'elle LEVAIT
sur la charge `null` que la garde protégeait.

Un rouge collatéral dû à la FORME de la mutation se lit comme un signal sur le
code. Réécrite dans la chaîne, elle rougit exactement un témoin — celui qui la
nomme.

### 3. Le `=== true` se garde sur ce qui n'EST PAS ce `true`

Un serveur d'avant ce lot n'émet aucune clé, et l'absence veut dire « muet »,
jamais « non établi ». Une lecture truthy ferait annoncer l'échec sur toute
valeur non vide portée par hasard sous ce nom ; un `!== false` à tout le monde.

**Au seul cas `true`, aucun témoin ne peut distinguer « le marqueur est lu quand
il faut » de « n'importe quelle valeur le déclenche ».** C'est la leçon 261
appliquée à la valeur d'un CHAMP plutôt qu'à une liste de sites, et le jumeau du
« témoin de RANG qui s'écrit sur un rang AUTRE que le premier ».

### 4. Les sept langues sont tenues par le COMPILATEUR

`satisfies MessagePiecesCatalog` fait d'une clé absente d'une langue une erreur
de compilation. Il n'y avait donc **pas** de témoin de parité de catalogue à
écrire : en écrire un aurait doublé `tsc` sans rien garder de plus.

### 5. L'instrument du cycle 291 a attrapé un rouge que mes gates n'auraient pas vu

`node scripts/ci/gates-transverses.mjs gateway`, joué sur l'arbre FUSIONNÉ, a
rendu **`journal-one-file-per-entry-guard`** (#7711) rouge : mon fichier de
leçon ouvrait par `# Titre` et portait des sections `## `, quand le cliquet
exige un `## ` en PREMIÈRE ligne et **un seul** hors bloc de code.

C'est exactement la classe que le cycle 291 décrit : **un cliquet transverse ne
se reconnaît pas à son SUJET.** Aucun de mes gates — les suites du chemin
d'édition, les deux `tsc`, les suites web, la voie de parité — n'aurait lu
`tasks/lessons/`, et le nom du cliquet ne contient pas un mot de mon domaine.
Corrigé, puis le balayage rejoué : retour à la seule famille documentée.

> Le cycle 291 était né de deux régressions de `dev` causées par l'absence de ce
> balayage. Ici il a coûté une relance et évité la troisième.

## Gates

- **Passerelle** : `tsc --noEmit` VERT. Les trois suites du chemin d'édition :
  **28/28** (socket, REST, parité de transport).
- `node scripts/ci/gates-transverses.mjs gateway` : **222/225 cliquets verts**,
  verdict **PARTIEL** (code 3) — les trois rouges sont *exactement* la famille
  documentée des binaires absents (`ExifStrip.orientation`,
  `ExifStrip.gain-map`, `avif-variants` ; `heif-convert`, `avifenc`, `jpegtran`
  manquent au conteneur, la CI les installe). Rien du lot.
- **Web** : `tsc --noEmit` VERT. **9 952 témoins verts sur 771 fichiers**
  (`src/lib/api` + `src/lib/view`), 0 rouge.
- **Poids** : `bun run build` puis `measure-weight.mjs` rend **0** —
  `interface_catalogs_message_pieces` à **7,92 Ko** gzip -9 pour un plafond de 8.
  **Marge restante : 0,08 Ko.** Le prochain lot qui écrit dans ce catalogue le
  portera ; ce lot ne le porte pas, parce qu'un plafond se relève quand il est
  dépassé, sur mesure, jamais par précaution.
- **ROUGE PROUVÉ huit fois**, chaque mutation nommant sa propre cause :
  *socket* — l'accusé ne porte plus le fait · le marqueur part TOUJOURS · le
  marqueur part aussi sur la diffusion ; *REST* — les trois mêmes, plus un
  schéma MUET (deux témoins) et un schéma OUVERT (**le témoin de porte SEUL**) ;
  *web* — la lecture devient TRUTHY (un témoin) · l'issue ne distingue plus rien
  (deux) · l'annonce retombe sur « Message modifié » (un).

### 6. « Les DEUX accusés d'édition » en énumérait deux sur QUATRE

Posée au moment du correctif — *cette entité a-t-elle une jumelle ?* — la
question a rendu **quatre** entrées d'édition, pas deux :

| # | entrée | `reconcileEditedMentions` | marqueur |
|---|---|---|---|
| 1 | socket `message:edit` | oui | ✅ ce lot |
| 2 | `PUT /messages/:messageId` (web + iOS) | `messages-writes.ts:347` | ✅ ce lot |
| 3 | `PUT /conversations/:id/messages/:messageId` | `messages-advanced-edit.ts:397` | ❌ |
| 4 | `PATCH /messages/:messageId` (**Android**) | `messages-advanced-edit.ts:827` | ❌ |

Les deux muettes appellent déjà `reconcileEditedMentions` et répondent par
`sendSuccess` : le verdict y est en main, il ne manque que la ligne qui le dit.

C'est la **leçon 261 appliquée au CRITÈRE DE FIN d'une issue** plutôt qu'à une
liste de sites. « Les deux accusés d'ÉDITION portent le champ » portait deux
affirmations : *ces deux-là le portent* (vérifiable, et vérifiée) et *ce sont
LES accusés* (presque jamais vérifiée — fausse). Et le dépôt le savait : le
commentaire de la route 3 écrit « la SEULE des **quatre** entrées d'édition », et
le `CLAUDE.md` de la passerelle « les quatre transports d'édition ».

**Et la même lecture a trouvé un commentaire de la passerelle qui dit FAUX sur
son client vivant** : il affirme que « le web la passe en paramètre REQUIS de
`handleEditMessage` », identifiant qui n'existe nulle part dans `apps/web`
(parti avec le legacy, #7668). Ce n'est pas anodin — ce commentaire garde un
piège armé réel (un `default: 'fr'` retiré d'un schéma de requête) et prouve son
innocuité par l'identité de ses appelants, dont l'un a disparu.

> **Un commentaire qui prouve l'innocuité d'un piège par l'identité de ses
> appelants se périme quand un appelant disparaît, et il se périme en SILENCE** :
> rien ne rougit, et la phrase continue de rassurer.

Les deux moitiés sont dans **#23795**, avec leur mesure. Ce lot ne les prend pas :
son périmètre est celui de #23781, et les routes 3 et 4 déclarent toutes deux un
`response:`, donc leur correctif exige une déclaration de schéma que le témoin de
porte de la route 2 existe précisément pour rendre visible.

## Ce qui reste, nommé

- Le chemin d'**ENVOI** : `processMentionsInDB` rend `string[]` et jette
  `reconciled` — quatre niveaux de plomberie dans la méthode la plus chaude de
  `MessageProcessor`. Hors périmètre déclaré de #23781.
- Le **réessai par ids explicites** : ce lot AVERTIT, il ne répare pas.
- **#23795** — les deux entrées d'édition restées muettes (dont celle d'Android),
  et le commentaire périmé de la route 3.
- Les lecteurs **iOS** et **Android** : le champ étant additif, leur silence
  reste le comportement d'aujourd'hui, jamais une régression (#9223).
- **Une flakiness LATENTE du harnais `use-message-edit.test.tsx`**, vue une fois
  et non reproduite en six relances : `settle()` n'attend qu'UN tour de macrotâche
  quand `performMessageEdit` fait un `await import()` dynamique avant sa requête.
  Le premier témoin du fichier qui envoie une requête paie le chargement à froid.
  **#23790**, ouverte plutôt que harnais touché au passage — et le numéro écrit
  APRÈS que l'issue existe (leçon du cycle 285, refaite au 291).
