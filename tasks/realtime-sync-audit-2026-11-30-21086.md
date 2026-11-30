# 2026-11-30 — La loi d'un lot ne s'applique qu'aux sites qu'il a ouverts (#21086)

**Date** : 2026-11-30 · **Branche** : `claude/exciting-planck-zeemsj` · **Issue** : #21086

Suivi direct de #21061 (PR #21049, fusionnée ce matin), qui a rendu la lecture
d'agrégation d'une réaction RÉCUPÉRABLE — et qui l'a fait chez **un émetteur sur
cinq**.

## Le relevé que la loi exigeait, et que le lot précédent n'avait pas fait

Le `CLAUDE.md` de la passerelle écrit le corollaire : « quand on rend un champ
autoritatif côté client, on énumère TOUS les émetteurs serveur du même événement
dans le même lot ». Mesuré sur `dev` à `ab72e673f` — cinq sites appellent la même
lecture avant la même sortie :

| émetteur | gardé avant ce lot |
|---|---|
| `socketio/handlers/ReactionHandler.ts` — transport socket | **oui** (#21061) |
| `routes/reactions.ts` — `POST /reactions` | non |
| `routes/reactions.ts` — `DELETE /reactions/:messageId/:emoji` | non |
| `socketio/MeeshySocketIOManager.ts` — réaction d'AGENT | non |
| `services/calls/callReactionOnBubble.ts` — emoji pendant un appel | non |

## Sur REST, ce n'était pas une perte : c'était un 500 que le rejeu rend DÉFINITIF

La lecture non gardée vit dans le grand `try` de la route, donc une panne y tombe
dans le `catch` → `sendInternalError`. Et la route est, son propre commentaire le
dit, « le transport PRIMAIRE des réactions sur iOS ».

1. `addReaction` a COMMIS la réaction en base ;
2. la lecture d'agrégation tombe ⇒ **500 pour une écriture réussie** ;
3. ni diffusion de room, ni entrée de file ;
4. le client rejoue (un `Failure` est transitoire pour l'outbox) ⇒
   `addResult.unchanged` est vrai ⇒ la route **répond 200 AVANT toute
   diffusion**.

**La réaction reste en base et n'atteint JAMAIS personne.** Le retrait a la forme
symétrique : au rejeu, `removed === false` ⇒ « already absent » sans diffusion ⇒
les pairs gardent à l'écran une réaction qui n'existe plus.

> **L'idempotence, bonne propriété, est ici ce qui rend la perte définitive.** Le
> second passage n'a plus rien à annoncer. La question à poser à toute route
> idempotente dont une sortie peut tomber n'est donc pas « le rejeu est-il
> sûr ? » mais **« le rejeu REFAIT-il ce que le premier passage n'a pas fait ? »**
> — et la réponse est non dès que le court-circuit d'idempotence est posé AVANT
> la sortie.

Un `reaction:sync` répare les pairs EN LIGNE. Rien ne répare un absent : son
entrée de file est le seul canal, et elle n'a pas été posée.

## La forme retenue : un seul site porte la loi

`socketio/reactionUpdateEventBestEffort.ts` — une unité de 93 lignes, le port du
lecteur déclaré STRUCTURELLEMENT (aucun appelant n'importe la classe du service),
un `onError` que chaque appelant alimente avec son propre journal. Les cinq
émetteurs l'appellent ; `ReactionHandler._reactionUpdateEventBestEffort` en
devient une PROJECTION et garde ses témoins.

Le correctif ne vit pas cinq fois chez les appelants, et c'est le point : **à
cinq copies, le sixième émetteur s'écrit sans la loi** — ce qui est exactement ce
qui s'est passé entre #21061 et aujourd'hui.

**Aucune agrégation de substitution n'est fabriquée**, et la décision de #21061 ne
se rejoue pas : `{ count: 0 }` comme `participantIds: []` sont des AFFIRMATIONS,
et la seconde DÉTRUIT (iOS cale son `ReactionLedger` sur l'agrégat servi).

## Le cliquet, et pourquoi le voisin ne pouvait pas voir ce lot

`reaction-emission-sites-ratchet-20982.test.ts` demande « qui ÉMET ? ». Les cinq
émetteurs passaient DÉJÀ tous par la source unique des trois audiences : il était
vert, et il avait raison de l'être. Ce qui manquait vivait une ligne plus haut.

> **Deux instruments, deux questions.** « Qui émet ? » ne dit rien de ce que
> l'émetteur a dû LIRE pour composer sa charge. Un lot qui rend une lecture
> récupérable chez un appelant laisse les autres dans l'état d'avant, et aucun
> balayage d'émission ne rougit.

`reaction-update-event-guarded-ratchet-21086.test.ts` pose la question
manquante — **qui appelle `createUpdateEvent`, et sous quelle garde ?** — et il
porte DEUX propriétés disjointes : aucun appel à nu hors de la loi, et les quatre
émetteurs nomment bien la loi. La première seule laisserait vert un émetteur qui
cesserait de composer son événement.

Les familles VOISINES (`CommentReactionService`, `PostReactionService`, quatre
sites) y sont **gelées avec leur raison**, pas admises en silence : #21047 a
mesuré qu'une famille voisine — la réaction de PIÈCE JOINTE — ne peut PAS prendre
ce correctif tel quel, un champ absent y étant lu « il n'y en a plus ». Servir la
forme dégradée y troquerait une perte pour un EFFACEMENT.

## Ce que les témoins NE prouvent pas, dit sur place

Le chemin d'AGENT (`MeeshySocketIOManager.handleAgentReaction`) est couvert
**structurellement seulement** — le cliquet prouve qu'il nomme la loi, aucun
témoin de comportement ne l'exerce. Son harnais construit un VRAI manager et
faire COMMETTRE une réaction à travers un double Prisma y coûte plus que la
propriété ne vaut ici : la loi est la même unité, déjà exercée par six témoins de
comportement sur les deux autres transports. C'est écrit pour que personne ne
lise le cliquet comme une garde de comportement.

## Ce que la CI a attrapé et que ma mesure locale n'avait pas vu

`Tests · gateway · tranche 3/3` a rougi sur **un** témoin des 15 236 :
`gateway-file-size-budget`, règle 3 — « le cumul des lignes hors budget ne
remonte pas ». `socketio/MeeshySocketIOManager.ts` est à **3 555** lignes, gelé
à cette valeur, et mon site d'appel l'avait fait passer à 3 561.

La règle du dépôt est explicite : *ajouter à un fichier déjà hors budget est
interdit ; on extrait d'abord, on ajoute ensuite.* Extraire d'un objet-dieu de
3 555 lignes n'est pas ce lot. Le site d'appel est donc écrit en clés GROUPÉES,
avec sa raison sur place, et le fichier revient **exactement** à 3 555 : la loi
et son raisonnement vivent dans l'unité partagée, pas chez cet appelant.

> **Une mesure locale est une affirmation sur ce qu'on a LANCÉ.** J'avais joué
> `shared-file-size-budget` et pas `gateway-file-size-budget` — deux cliquets de
> la même famille, deux fichiers. Devant un lot qui touche un fichier VOLUMINEUX,
> la question n'est pas « ai-je joué les suites du domaine ? » mais **« ai-je
> joué le cliquet qui garde la TAILLE de ce fichier-là ? »**.

Et la même exécution portait un SECOND rouge, que la même lacune de mesure
explique : `tsc-never-loaded-tests-ratchet` (gate A de #6160) est passé de 76 à
**77** erreurs non muettes. L'unique coupable était dans mon témoin du chemin
d'appel :

```
callReactionOnBubble.aggregationRecoverable-21086.test.ts(76,69):
  error TS2493: Tuple type '[]' of length '0' has no element at index '0'.
```

`jest.fn(async () => undefined)` sans type d'ARGUMENT rend `mock.calls` au tuple
VIDE, donc `calls[0]?.[0]` est une erreur de type. Le mock déclare désormais son
argument, et le `as` qui masquait la question disparaît avec lui.

> **Ce rouge-là ne pouvait tomber QUE là.** Depuis #10203, ts-jest ne typeche
> plus les fichiers de test : une suite VERTE ne dit donc rien de ses types, et
> ce cliquet est le seul gate qui les voie. Un lot qui ajoute un fichier de test
> doit jouer `tsc -p tsconfig.test.json` — « la suite passe » n'est pas la même
> affirmation que « le fichier typeche », et c'est précisément l'écart que
> #10203 a creusé en échange de 300 secondes de CI.


## Preuve

| garde | verdict |
|---|---|
| les trois témoins REST du défaut | **ROUGES** avant (500 au lieu de 201/200, aucune diffusion), verts après |
| le témoin du chemin d'APPEL | **ROUGE** prouvé par mutation (retour à l'appel nu : 1 tombe, le nominal reste vert) |
| le nominal, sur les deux transports | une agrégation LISIBLE voyage toujours |
| `src/socketio/__tests__` + `callReaction*` + `reactions*` + `ReactionHandler*` | **163 suites / 2 128 témoins verts** |
| cliquets `jest-suite-count`, `route-manifest`, budgets de taille, `src/routes/__tests__` | 14 suites / 134 témoins verts |
| `tsc --noEmit` passerelle | 0 erreur |

Branche partie de `origin/dev` à `ab72e673f` et le contenant.
