# Cycle 297 — le TROISIÈME transport de suppression n'avait pas la garde qu'il CITAIT (#19404)

## D'où vient ce lot

Du suivi nommé par le cycle 296, qui réclamait « un cliquet de PARITÉ DE
TRANSPORT » : l'instrument qui confronte les transports d'une même MUTATION au
lieu d'inventorier une famille d'événements. #19404 était ouverte depuis l'audit
du cycle 176 et décrit exactement ce défaut, sur une autre mutation — la
SUPPRESSION d'un message.

## Le défaut

`DELETE /messages/:messageId` (`routes/messages-writes.ts`) écrivait :

```ts
const deletedAt = new Date();
await prisma.message.update({ where: { id: messageId }, data: { translations: null, deletedAt } });
```

Aucune clause `deletedAt: null`. **Et le commentaire posé six lignes au-dessus
CITAIT cette garde**, pour expliquer qu'elle ferme la course avec l'édition —
la forme exacte de
`tasks/lessons/2026-11-08-une-garde-citee-par-le-chemin-qui-ne-l-a-pas.md`.

`softDeleteMessage` (`services/messaging/softDeleteMessage.ts`) existe depuis
#17079 pour cette course précise. Des trois transports, celui-ci — **la route
qu'ANDROID appelle**, alimentée par `OutboxKind.DELETE_MESSAGE` — était le seul
à ne pas l'appeler.

### La fenêtre est la plus large des trois

Entre la lecture sous `deletedAt: null` et l'écriture, le handler fait
`admitMessageDelete` (2 lectures), `messageRefusesPlainErasure` (1 lecture),
**puis la boucle de suppression des pièces jointes, avec ses E/S fichier et
objet**. Deux retraits concurrents (double tap, vidange d'outbox qui double une
requête en vol, auteur + modérateur) la franchissaient tous les deux.

Les deux appliquaient alors `applyMessageRemovalEffects` →
`conversationMessageStatsService.onMessageDeleted`, un `$inc` atomique dont
`ConversationMessageStatsService` documente lui-même la NON-idempotence :

| conséquence | portée |
|---|---|
| `GET /conversations/:id/stats` sous-compte mots, caractères et types | **définitive**, sans recours |
| `deletedAt` avance d'une milliseconde | déplace la borne des flux de pierres tombales |
| `message:deleted` part DEUX fois, deux horodatages ISO différents | + deux `emitConversationPreviewUpdate`, deux `emitUnreadCountsToRecipients` vers tous les participants |

## Ce que ce lot a appris

### 1. Le cliquet était vert pour DEUX raisons, et la seconde est la plus coûteuse

`TRANSPORTS` n'énumérait que deux des trois — défaut d'INVENTAIRE, celui que
l'issue nommait. Mais sa seconde assertion portait un défaut de DISCRIMINANT :

```ts
/deletedAt:\s*(new Date\(\)|now)\b/
```

**Aucun transport n'écrit plus cette forme.** Tous composent `data: {
translations: null, deletedAt }`, en abrégé. Le témoin ne pouvait donc plus
tomber — y compris sur le site fautif, qui portait l'abrégé lui aussi. Allonger
la liste sans toucher au discriminant aurait rendu un VERT de plus.

> Un cliquet a deux moitiés — **ce qu'il regarde** et **ce qu'il sait
> reconnaître** — et elles se périment séparément. Réparer l'inventaire d'un
> cliquet dont le discriminant est mort produit une certification, pas une
> garde.

### 2. Une garde LUE et une garde ÉCRITE portent le même nom de champ

Le premier discriminant juste — « un appel Prisma d'écriture dont le corps
mentionne `deletedAt` » — a condamné la route d'ÉDITION du même fichier, dont
`where: { id, deletedAt: null }` **est la garde que ce cliquet existe pour
exiger**. Seule la POSITION dans l'appel distingue les deux : le discriminant
juge donc le `data:`, extrait par équilibrage d'accolades.

### 3. « Trois transports » et « quatre écrivains » ont tous les deux raison

L'issue annonçait « le dépôt en compte pourtant trois ailleurs » en citant deux
fichiers. Mesuré : `atRestTranslationSource.ts` dit « trois transports », et
`messageRemovalEffects.ts` dit **« QUATRE écrivains »** — le quatrième étant le
balayage des messages vides de `MaintenanceService`.

Les deux comptes sont exacts parce qu'ils ne comptent pas la même chose, et
c'est cette distinction qui fixe la portée du cliquet. Le quatrième écrivain
n'est pas de cette classe pour une raison de FOND, pas de volume : il n'appelle
pas `applyMessageRemovalEffects`, donc **aucun `$inc` non idempotent ne le
suit**, et il ne diffuse rien. Là où les trois transports DÉCRÉMENTENT, il
RECALCULE — idempotent par construction.

> Une énumération porte deux affirmations (leçon 261), et quand deux
> énumérations voisines rendent deux nombres, **la bonne réaction n'est pas de
> choisir le plus grand** : c'est de trouver ce que chacune compte. L'exclusion
> qui en sort est elle-même une affirmation, donc elle est GARDÉE par un témoin
> — le jour où ce balayage appelle les effets ou diffuse, il devient un
> transport et son absence de garde redevient ce défaut.

### 4. Le hissage est la moitié du correctif, et elle ne vient pas de la garde

`softDeleteMessage` seul laissait la boucle de destruction des pièces jointes
AVANT l'écriture : le perdant de la course aurait détruit les octets du gagnant,
**puis** appris qu'il avait perdu. Les octets ne reviennent pas. L'écriture est
hissée au-dessus de la boucle ; les `mimeType` dont `applyMessageRemovalEffects`
a besoin sont déjà en mémoire, le `select` les capturant avec l'admission — et
son commentaire le disait déjà.

### 5. Un ROUGE prouvé sur un arbre REVENU ne prouve rien

Le protocole de preuve du lot a lui-même produit trois faux rouges : un
`git checkout --` de revert de mutation, posé sur un fichier portant du travail
NON committé, revient au dernier commit — c'est-à-dire à l'arbre qui porte le
défaut. Les mutations suivantes ont rendu des ✕ parfaitement formés **en jugeant
un autre arbre que celui qu'elles prétendaient juger**, et le même geste a
ensuite effacé cent cinquante lignes de témoins neufs.

Détecté par hasard — un script de mutation a JETÉ pendant que la suite rendait
quand même ses ✕. Détail et remède :
`tasks/lessons/2026-12-13-un-rouge-prouve-sur-un-arbre-revenu-ne-prouve-rien-et-il-a-la-meme-forme.md`.

## L'implémentation

- `routes/messages-writes.ts` : l'écriture passe par `softDeleteMessage`, rend
  `404 MESSAGE_NOT_FOUND` sur `already-deleted` **avant** tout effet, et est
  HISSÉE au-dessus de la boucle de destruction des pièces jointes.
- `softDeleteMessage.test.ts` : inventaire à TROIS, discriminant sur la CHARGE,
  non-vacuité, exclusion vérifiée du quatrième écrivain, témoins d'ORDRE portés
  sur le CORPS du gestionnaire, et le témoin de COURSE devant un monde qui
  ÉVALUE la clause.

## Gates

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle) | **0** |
| suites messagerie / retrait / stats (`-w 2`) | **130 / 130 suites, 3 074 témoins** |
| `softDeleteMessage.test.ts` | **13 / 13** (8 avant le lot) |
| binaires absents du conteneur | `heif-convert`, `avifenc`, `jpegtran` — famille documentée |

### ROUGE prouvé, cinq mutations, chacune sur l'arbre CORRECT

| mutation | ce qui tombe |
|---|---|
| l'écriture redevient directe, sans garde (le défaut) | **4** |
| la garde redescend sous la boucle de destruction | **1** — l'ordre, et lui seul |
| le verdict du perdant est ignoré | **1** — le `404` avant les effets |
| le quatrième écrivain cesse de RECALCULER | **1** — l'exclusion vérifiée |
| le discriminant devient aveugle | **1** — la non-vacuité |

## Ce qui reste, nommé

- **Le cliquet de PARITÉ DE TRANSPORT générique** que le cycle 296 réclamait
  n'existe toujours pas. Ce lot en pose un exemplaire À LA MAIN pour UNE
  mutation ; il ne DÉRIVE pas la liste des transports d'une mutation, et rien
  n'empêche la prochaine famille de recommencer. Le discriminant utile est
  apparu ici — « les appels Prisma d'écriture dont la charge pose le champ de la
  mutation » — et il est généralisable. **Lot à part.**
- **#20856** (le quatrième ÉMETTEUR de `message:edited`, hors loi `readership`)
  et **#20745** / **#20778** restent ouvertes.
