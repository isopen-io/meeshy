# Audit temps réel — #20991 : la lecture qui n'avait pas à exister

Cycle 13 de la routine du 2026-11-29. Branche `claude/exciting-planck-5wcfae`,
partie de `origin/dev` à `5985d37604` et le contenant. PR #21051.

## Ce que l'issue demandait, et ce que la source a rendu

L'issue prescrivait « la forme de #20305, appliquée aux quatre sites : hisser les
lectures hors du `try`, en best-effort ». Elle nommait un défaut réel. Sa forme
de réparation ne transposait pas, pour deux raisons mesurées :

1. **Sur deux des quatre sites, la lecture était REDONDANTE.**
   `_resolveParticipantId` lisait déjà `message.findUnique({ select: {
   conversationId } })` pour borner sa recherche de participant, puis jetait la
   valeur. Les deux gestionnaires la relisaient mot pour mot après l'ACK, et
   c'est cette relecture dont le `if (message)` gouvernait la diffusion ET
   l'enfilage durable. La réparation est de **rendre** ce qui avait été lu, pas
   de garder une seconde lecture : la panne se déplace alors AVANT l'écriture, et
   le chemin socket le plus chaud perd une requête par réaction.

2. **La « vraie question du lot » se tranche par le CLIENT.** L'issue demandait
   ce que vaut l'enfilage sans l'agrégation et laissait ouvert « charge dégradée
   ou rien ». Mesuré : le web POSE le compte reçu (`withCount`,
   `apps/web/src/lib/api/realtime-message-reactions.ts`) et Kotlin applique le
   résumé en bloc (`MessageDeltaApplier.kt`). Un agrégat fabriqué s'inscrirait
   donc durablement chez le destinataire hors ligne — le seul que rien ne viendra
   contredire. On perd plutôt que d'écrire faux, et le choix s'écrit en TÉMOIN
   (sa taille), pas en commentaire.

## Les quatre sites, et ce que chacun a reçu

| site | lecture redondante | agrégation | ce que le lot fait |
|---|---|---|---|
| `ReactionHandler` ajout | oui | `createUpdateEvent` | lecture SUPPRIMÉE ; agrégation : décision écrite + témoin de taille |
| `ReactionHandler` retrait | oui | `createUpdateEvent` | idem |
| `ReactionHandler` sync | — (même résolution) | — | partage `_resolveReactor` |
| `AttachmentReactionHandler._afterApplied` | non (conversation en paramètre ; audience déjà repliée par #20989) | `getReactionSummary` | décision écrite + témoin de taille |

## Mesure de la limitation 4 du balayage

Sur `src/` hors tests, le 2026-11-29 : **44** sites d'enfilage, dont **17** dans
un `try`, dont **12** dont ce `try` porte une lecture `await` avant l'enfilage.
Le balayage en voit **zéro**.

Et ces 12 ne sont pas 12 défauts : le discriminant est de savoir si la lecture
précède l'ÉCRITURE DURABLE (`starred-messages.ts` perd son `writer.star`,
`MessageHandler` son admission — la perdre refuse l'opération, c'est juste) ou si
elle la SUIT (le défaut de cette issue). Un balayage textuel ne distingue pas les
deux, et un inventaire tranché à la main serait faux au premier `try` qui change
de forme. C'est pourquoi la limite reste écrite au lieu d'être réparée.

## Preuve

- RED prouvé en révertant la seule production : **5 témoins tombent**, le 6e
  passe des deux côtés — c'est celui qui documente ce que le lot ne change PAS.
- `tsc --noEmit` passerelle : 0 erreur.
- `src/socketio` entier : 225 suites / 3393 témoins verts.
- Cliquets `tsc-never-loaded-tests` (76/19335) et `jest-suite-count` : verts.
- Budgets de taille source et tests : verts — `ReactionHandler.test.ts` ramené à
  1015 lignes, exactement son cliquet, par compression du commentaire corrigé.
- Balayage `live-emission-before-enqueue` et ses pièges : verts.

## Suivi ouvert

**#21050** — le troisième terme entre perdre et mentir : une entrée de file qui
demande une resynchronisation au lieu de porter un agrégat. Changement de
protocole à honorer par le web et Kotlin sous la règle de rétrocompatibilité,
donc son propre lot. Les témoins de taille de ce lot sont écrits pour tomber ce
jour-là.

## Leçon

`tasks/lessons/2026-11-29-avant-de-garder-une-lecture-demander-si-elle-avait-a-exister.md`
