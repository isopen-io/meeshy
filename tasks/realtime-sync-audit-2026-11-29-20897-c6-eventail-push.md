## #20897, constat C6 — l'éventail PUSH d'un message NEUF interroge la porte du lien

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-aot3lf` ·
**Issue** : #20897 (constat C6 de l'audit adversarial de #20906) ·
**Complément de** : #20947, qui a livré la moitié MENTIONS

### Ce lot a été SUPPLANTÉ sur sa plus grande partie, et il faut le dire d'abord

Ce cycle a instruit la moitié MENTIONS de #20897 : une loi composant le plancher
d'historique et la porte du lien pour les lecteurs NOMMÉS, les quatre transports
d'édition câblés, un cliquet de provenance, un éventail extrait de
`MessageHandler` sur refus du budget de taille, deux leçons et un audit
adversarial qui a rendu BLOQUANT sur cinq points réels.

**Pendant ce temps, une autre session a livré la même moitié** — #20947, « le nom
qui dit la loi (#20907) et la mention qui l'interroge (#20897) », fusionnée dans
`dev` à `53b6604faf`. La règle du dépôt tranche sans négociation (directive
2026-11-15) : **ce qui est sur `dev` est gardé**, et un fichier de `dev` ne se
remplace jamais par la version d'une branche. Les six fichiers de ce lot qui la
recouvraient ont été retirés au rapprochement.

C'est la deuxième fois en deux cycles : #20906 avait été supplanté par #20909 de
la même façon. **Le motif n'est pas la malchance, c'est la fenêtre** — la
doctrine de la branche poussée tôt (#5243) réduit la fenêtre de collision, elle
ne la supprime pas, et un lot qui passe par un audit adversarial puis par
plusieurs tours de CI élargit sa propre fenêtre d'autant.

### Ce que #20947 fait, et ce qu'il fait MIEUX

| question | ce lot | #20947 |
|---|---|---|
| la loi | `namedReadersWithheld` (plancher + lien) | `withheldMentionRecipients` — plancher, lien, **appartenance VIVANTE** et **demande en attente** |
| la demande de message en attente | laissée telle quelle | **mesurée honorée par UN transport sur QUATRE** : `withoutPendingMessageRequests` décorait l'ARGUMENT au seul `MessageHandler` |
| le nom de la porte | dette consignée (#20907) | **renommée** — `withoutDeadShareLinks`, le nom qui dit la loi |
| la borne de lecture | le plafond des mentions (50) | un `cap` explicite (`MENTION_RECIPIENT_SCAN_CAP`) |

La ligne de la demande en attente est celle qui compte : **ce lot ne l'avait pas
vue**, et c'est un défaut vivant que #20947 ferme. Mon audit avait relevé que
`emitMentionCreated` ne borne pas l'APPARTENANCE (#20967) ; il n'avait pas
remarqué que la garde de la demande ne valait que pour un transport.

### Ce qui RESTE, et pourquoi c'est le canal le plus large des trois

**#20947 ne touche pas `messageNotificationFanOut.ts`** (mesuré :
`git log HEAD..origin/dev -- …/messageNotificationFanOut.ts` rend vide). Le
constat **C6** de l'audit de #20906 reste donc entier, et c'est le canal le plus
large : les deux autres visent les NOMMÉS, celui-ci vise **tout membre** d'une
conversation à chaque message neuf.

Pour un inscrit entré par un lien ÉCHU, le compte des canaux était :

| canal | ce qu'il recevait |
|---|---|
| `message:edited`, `attachment-updated` | rien (#20868, #20906) |
| `mention:created`, notification de mention | rien (#20947) |
| aperçu `conversation:updated` d'une édition | rien (#20932) |
| octets, adresses signées | `403` |
| file hors ligne | aucune entrée |
| `GET …/messages` | refusé par cette exacte loi |
| **bannière d'écran verrouillé d'un message NEUF** | **le TEXTE**, plus la ligne `Notification` que le SDK iOS décode |

**La table dit ce que ce lot ferme, pas ce qui reste ouvert** : `message:new` et
l'aperçu du chemin d'ENVOI restent découverts (#20968), `GET /mentions/me` sert
le texte sous `isActive: true` nu (#20969), et les deux émetteurs à cru de
`MENTION_CREATED` n'exigent aucune appartenance (#20967).

### La forme du correctif

Deux moitiés, sur une lecture qui a DÉJÀ lieu :

- **une PROJECTION** — `...LINKED_READER_SELECT` (les colonnes que la porte
  exige, exportées PAR elle) ajouté au `select` imbriqué de l'audience. Quatre
  colonnes d'un document déjà lu, pas une requête ;
- **un FILTRE** — `withoutDeadShareLinks` sur les lignes lues, à la
  **COMPOSITION de `memberIds`**, donc les TROIS lots en héritent (`regular`, le
  gate de la réponse, et le lot de MENTIONS dont `memberIds` est la porte
  d'admission). Une garde posée sur l'un des trois se lirait comme posée sur le
  SUJET et ne le serait que sur son CHEMIN (cycle 127).

`silenced` reste calculé sur la liste ENTIÈRE : c'est une liste de REFUS, donc
la plus LARGE est la juste.

Coût : **zéro requête de lien** quand aucun membre n'est entré par un lien
(court-circuit de la loi), ce qui est le cas de presque toute conversation.

### Preuve

| mutation | rouges |
|---|---|
| l'éventail perd son **FILTRE** (projection gardée) | **2** témoins de VALEUR ; le témoin de requête reste VERT |
| l'éventail perd sa **PROJECTION** (filtre gardé) | **1** témoin de REQUÊTE ; les témoins de valeur restent VERTS |

**Les deux mutations sont la mesure qui compte**, et elles sont rejouées sur
l'arbre FUSIONNÉ : chaque moitié du correctif échoue dans le sens que l'autre ne
voit pas. Un double Prisma rend ce qu'on lui dit quel que soit son `select`,
donc un témoin de comportement reste vert quand la projection disparaît — et en
production la colonne manquante vaut `undefined`, donc « sans lien », donc ADMIS
(#20906, constat C1). Un témoin de requête, lui, ne voit pas un filtre retiré.

Gates sur l'arbre fusionné : `tsc --noEmit` **0** · la suite ENTIÈRE du gateway
**3 119 / 3 125 suites, 46 299 témoins**, les 6 rouges étant exactement la
famille documentée des binaires absents (17 témoins, vérifiée par la commande du
`CLAUDE.md`) · voie de parité **116 / 119** (3 de la même famille).

### Deux pièges payés au rapprochement, et ils sont dans le `CLAUDE.md`

- **Un `dist` périmé rend un rouge qui nomme le code d'un lot fraîchement
  fusionné.** `tsc` rendait `classicSince n'existe pas dans GameBaselineSummary`
  alors que `packages/shared/types/game-baseline.ts` le DÉCLARE. J'ai même
  mesuré ce rouge « sur `dev` nu » — contre le même `dist` périmé, donc la mesure
  ne prouvait rien. `cd packages/shared && npx prisma generate --generator
  client && bun run build` l'efface. **Un rouge local que la CI ne reproduit pas
  est un rouge d'arbre jusqu'à preuve du contraire**, et la preuve se fait sur un
  arbre PRÉPARÉ.
- **Ne jamais `git stash` pendant une fusion.** Fait pour aller mesurer sur
  `dev`, cela a emporté `MERGE_HEAD` : l'index gardait la résolution, mais
  valider aurait produit un commit SANS `dev` pour parent — donc une branche qui
  ne « contient » plus la tête de `dev` tout en en portant le contenu, ce que la
  directive #18654 exige précisément. Refaire la fusion depuis le commit poussé
  est la seule issue propre.

### Les suivis, tous indépendants de ce lot

#20965 (`translationReaders` rend `{ kind: 'room' }` sans avoir regardé le lien,
et c'est son verdict NOMINAL) · #20967 (six émetteurs de `mention:created`, et
aucun n'exige l'appartenance) · #20968 (`message:new` et l'aperçu du chemin
d'ENVOI — **l'écart le plus large**, et celui qui décide si l'objectif de cette
famille est atteint) · #20969 (`GET /mentions/me`) · #20972 (le repli vidéo
annonce « 0 o » pour une taille inconnue, là où le document ne rend rien).
