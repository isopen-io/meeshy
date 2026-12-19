# Cycle 11 — l'extrait d'une réaction ignorait le masquage PERSONNEL (#20986)

Date : 2026-11-29. Branche : `claude/exciting-planck-5wcfae`. Issue : #20986.

## Le défaut

`resolveConversationLastReaction` (`routes/conversations/utils/last-reaction.ts`)
n'appliquait que trois gardes : le « supprimer pour TOUS » (`deletedAt`), le
plancher d'historique, et la protection du message (éphémère / vue unique /
flouté / chiffré). Mesuré : **zéro** occurrence de `userMessageDeletion`,
`clearHistoryBefore` ou `resolvePersonalPreviewOverrides` dans ce fichier comme
dans ses deux consommateurs.

Or « supprimer pour moi » (`UserMessageDeletion`) et « effacer l'historique »
(`UserConversationPreferences.clearHistoryBefore`) sont une loi réelle, appliquée
partout ailleurs **sur la même ligne de liste** :

| surface | ce qui applique la loi |
|---|---|
| aperçu REST de la liste | `resolveVisibleLastMessages` |
| aperçu POUSSÉ de la liste | `resolvePersonalPreviewOverrides` |
| **extrait de réaction** (poussé ET REST) | **rien** |

**Et c'est pire ici que sur l'aperçu.** L'aperçu ne porte que le DERNIER message
du fil ; l'extrait de réaction porte le message RÉAGI, qui peut être n'importe
lequel. Je retire un message de ma vue, n'importe qui y réagit à n'importe quel
moment, son texte revient dans ma ligne de liste — et `GET /conversations`
servait la même chose, donc **aucun rafraîchissement ne réparait**.

## La correction mesurée de l'issue, et c'est elle qui donne l'argument du lot

L'issue demandait un témoin pour les DEUX formes de masquage sur les DEUX
consommateurs, « rouge aujourd'hui ». Re-mesuré : **`clearHistoryBefore` ne
manquait qu'au temps réel.** Le chemin REST le replie déjà dans le PLANCHER qu'il
sert par conversation :

```ts
historyFloorFor: (conversationId) => {
  if (unreadableFloors.has(conversationId)) return new Date(8.64e15);
  const floors = [historyFloors.get(conversationId), clearHistoryBeforeById.get(conversationId)]…
```

Donc sur REST le seuil est honoré avant que la résolution ne commence, et seul
« supprimer pour moi » y manquait.

> **Et ce n'est pas une excuse, c'est la démonstration.** Une loi qui vit chez UN
> appelant est une loi que l'AUTRE appelant n'a pas — ici, le fan-out temps réel,
> qui ne la repliait nulle part. C'est exactement l'argument de l'issue (« la loi
> vit dans la RÉSOLUTION, pas chez un appelant — sinon il y aura un troisième
> écart »), et la moitié déjà appliquée en est la preuve plutôt que le
> contre-exemple.

## Ce que le lot livre

**La sonde est partagée** : `services/personalMessageMasking.ts` porte la
question ANTÉRIEURE à celle des deux résolveurs d'aperçu — « ce message-ci, pour
ces lecteurs-ci, est-il masqué ? » — qui n'a pas besoin de chercher un
REMPLAÇANT, parce que l'extrait d'une réaction n'a rien à remplacer : s'il est
masqué, il n'y a rien à dire, pas autre chose à dire. Elle existait, en ligne,
dans `personalPreviewOverride.ts` ; elle en sort et ses deux consommateurs la
partagent.

**Elle rend un VERDICT, elle ne décide pas** : `{ hiddenFor, complete }`, et
`maskVerdictOf` en tire `visible | masked | unknown`. Parce que ses deux
consommateurs n'arbitrent pas une lecture tombée pareil, et qu'aucun n'a tort :

| consommateur | lecture tombée | pourquoi |
|---|---|---|
| aperçu poussé | **OUVERT** (inchangé) | dégrader en fermé ferait disparaître la ligne de liste de TOUTE une conversation |
| extrait de réaction | **FERMÉ** | ce qu'on perd en se taisant est une ligne « Alice a réagi ❤️ » ; ce qu'on risque est le TEXTE d'un message retiré |

Un booléen aurait forcé la sonde à trancher pour les deux, et elle aurait tranché
faux pour l'un.

**Le champ est REQUIS** (`LastReactionReader.personalMask`), et le compilateur a
nommé **exactement** les deux consommateurs qui l'ignoraient. Un champ optionnel
aurait laissé les deux compiler inchangés : le défaut en place, sous une garde
qui a l'air posée.

**Et les lectures sont deux formes de la même borne**, une par sens de l'index :
un message × N comptes (fan-out), un compte × N messages (page de liste). Ce qui
ne doit pas diverger entre elles n'est pas le `where` mais la BORNE —
`clearHistoryBefore > createdAt`, stricte des deux côtés — écrite une seule fois,
dans le module.

## RED prouvé dans les deux sens

Garde retirée du résolveur (`void reader.personalMask`), les onze témoins
rendent :

| témoin | sans la garde |
|---|---|
| fan-out — se tait pour qui a fait « supprimer pour moi », et sert les autres | **✕** |
| fan-out — se tait pour qui a effacé son historique avant le message réagi | **✕** |
| fan-out — se tait pour TOUS quand la sonde tombe (fail-closed) | **✕** |
| REST — se tait quand le lecteur a fait « supprimer pour moi » | **✕** |
| REST — se tait quand la sonde tombe | **✕** |
| fan-out / REST — ne masque rien quand personne n'a rien masqué | ✓ (non-régression) |
| fan-out — sonde le message RÉAGI, seuil comparé à SA date | ✓ (forme de la sonde) |
| fan-out — ne sonde rien hors d'une mise à jour de réaction | ✓ (coût) |
| REST — ne sonde rien pour un invité de lien, et c'est `visible` | ✓ (forme de la sonde) |
| REST — une seule lecture indexée pour la page | ✓ (forme de la sonde) |

Les cinq ✕ sont les deux critères de fin de l'issue plus son troisième
(l'arbitrage écrit). Les six ✓ passent dans les deux mondes, et le dire est la
moitié du RED.

## Un rouge rendu par le lot, et c'est la troisième fois de la session

Les cinq harnais existants de `resolveConversationLastReaction` et de
`ActivityPrisma` sont tombés — non pas parce qu'ils assertaient quoi que ce soit
de faux, mais parce qu'ils **ne modélisaient pas les deux tables**, si bien que
la sonde levait, rendait `unknown`, et la garde fail-closed faisait taire
l'extrait. C'est la garde qui parlait, pas une régression.

> Un double qui ne modélise que ce que ses appelants d'AUJOURD'HUI lisent garde
> un rouge en réserve pour la prochaine loi. Et quand la nouvelle loi est
> fail-CLOSED, ce rouge ne ressemble pas à « le double est incomplet » : il
> ressemble à « le lot a cassé le comportement ».

## Preuve

| garde | résultat |
|---|---|
| `npx tsc --noEmit` (gateway) | 0 erreur |
| `npx jest src/socketio src/routes/conversations src/services file-size` | **679/683 suites, 9 305/9 320 témoins** |
| les 4 rouges | les suites documentées qui exigent `heif-convert` / `avifenc` / `jpegtran` — mesuré ABSENTS du conteneur, installés par la CI |
| cliquet des tests jamais chargés (plafond 76) | **76** — 79 au premier jet, trois `TS2554` de mes propres doubles (`jest.fn(async () => …)` déclare zéro argument sous `toHaveBeenCalledWith`), corrigés à la source |
| `npx jest personalPreviewOverride emitConversationPreviewUpdate` | 70/70 — le partage de la sonde ne change rien à son comportement |

Dimensions mûres : sécurité (1) au sens « ce que CE lecteur a le droit de voir »,
expérience utilisateur (8), complétude (13), maintenabilité (11).
