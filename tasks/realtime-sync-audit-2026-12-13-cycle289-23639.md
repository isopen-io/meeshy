# Cycle 289 — L'auteur apprend qu'une mention n'a pas pu être établie (#23639, #23781)

## Ce que le cycle a trouvé, et ce qu'il a livré

#23587 avait fermé le côté serveur : une liste de mentionnables illisible
n'établit plus rien et ne détruit plus les mentions d'un message édité.
**L'abstention restait SILENCIEUSE.** L'auteur voit son message partir, et rien
ne lui dit que son `@Alice Dupont` n'a atteint personne. Le seul signal est une
ABSENCE de surlignage — et une absence n'est pas un message, d'autant que le web
met la réponse en cache (`staleTime: Infinity`).

Le lot livre le fait, du serveur jusqu'au pixel, sur le chemin d'ÉDITION.

## Les quatre moitiés

| moitié | site | témoins |
|---|---|---|
| le VOCABULAIRE | `services/messaging/mentionsResolutionField.ts` | 7 |
| l'accusé SOCKET | `MessageHandler.handleMessageEdit` | 3 (sur 14) |
| l'accusé REST | `routes/messages-writes.ts` (`PUT /messages/:id`) | 3, de PORTE |
| le web l'AFFICHE | `edit-message.ts`, `use-message-edit.ts`, 7 catalogues | 5 (sur 22) |

### Le champ porte TROIS états, et le troisième est celui qu'on n'écrit pas

| ce que l'accusé porte | phrase | le client |
|---|---|---|
| `validatedMentions: [...]`, pas de marqueur | j'ai calculé : voici | écrit |
| `validatedMentions: []`, pas de marqueur | j'ai calculé : aucune | efface |
| `mentionsUnresolved: true` | **je n'ai pas pu calculer** | garde, et le DIT |
| ni l'un ni l'autre | muet (serveur d'avant #23639) | garde |

Jumeau de forme de `bridgeComputed` / `bridgeNotComputed`
(`socketio/unreadBridgeField.ts`) : un émetteur qui ne sait rien de la
résolution ne doit pas pouvoir AFFIRMER quelque chose par omission.

`mentionsResolutionField` prend le verdict ENTIER et non son seul booléen —
c'est ce qui rend impossible de l'appeler avec la bonne valeur tirée du mauvais
verdict, les chemins d'édition en portant DEUX (les mentions et les liens).

### Pourquoi un champ NEUF et non une forme élargie

Faire de `validatedMentions` un type somme exprimerait les trois états d'un seul
champ — et ferait échouer le décodage chez tout client livré. Le dépôt a déjà
payé ce prix : *un décodeur strict rend l'élargissement plus cher que le nom
neuf* (cycle 128, `UserPreferencesReorderedEventData`). Un champ ADDITIF est
ignoré par les clients livrés, donc aucune bascule (#9223).

### Le témoin REST est un témoin de PORTE, et il le dit

`PUT /messages/:messageId` ne déclare **aucun `response:`** (vérifié : pas une
occurrence dans le fichier), donc `fast-json-stringify` ne construit pas de
sérialiseur et la clé traverse. **Le marqueur arrive donc chez l'auteur par une
absence de déclaration, pas par une déclaration.**

Le jour où quelqu'un dote cette route d'un schéma — pour une raison
parfaitement légitime — la clé non déclarée est supprimée, l'auteur cesse d'être
averti, et **aucun témoin de valeur ne tombe** : l'absence du marqueur est
exactement ce que dit une résolution RÉUSSIE. D'où un témoin qui garde la PORTE
(« la route gagne-t-elle un schéma muet sur le marqueur ? »), dans la lignée de
*une non-fuite ACCIDENTELLE se garde par un témoin* (cycle 84) — avec la
polarité inverse.

Ses commentaires sont DÉPOUILLÉS avant jugement : sans cela, le doc-comment du
site d'appel, qui nomme le champ ET la règle de schéma, répondrait à la place du
code.

### Le web exige `=== true`, jamais la présence de la clé

Un serveur d'avant ce lot n'envoie aucune clé, et lire son absence comme « non
établi » avertirait à CHAQUE édition. Un `mentionsUnresolved: false` se lit de
même « rien à signaler ».

`'ok-mentions-unresolved'` est un ÉTAT à part et non un drapeau ajouté à `'ok'` :
ce qu'on en fait est d'en AVERTIR l'auteur, et une issue qui se dit dans la
région vivante du fil n'a qu'une phrase à porter.

## Mesures

- `npx tsc --noEmit` passerelle : 0 erreur (arbre fusionné avec `dev`).
- Suites passerelle touchées : **24/24**, 3 suites
  (`mentionsResolutionField`, `MessageHandlerEditedContract`,
  `mentions-unresolved-rest-ack-23639`).
- `npx tsc --noEmit` `apps/web` : 0 erreur ; `bun test edit-message use-message-edit` : **22/22**, 40 assertions.
- Poids web : `bun run build` + `node scripts/measure-weight.mjs` →
  `interface_catalogs_message_pieces` **7,89 Ko** gzip -9 pour un plafond de 8
  (7,68 avant) ; `interface_catalogs` inchangé à 236,67 pour 237.
  **Aucun plafond à porter.**
- Mutations, chacune faisant tomber son témoin et lui seul : polarité du helper
  inversée (4 tombent) · `false` explicite au lieu de l'absence (3) · l'ack
  socket perd le champ (1) · le marqueur part toujours (1) · il part aussi sur la
  diffusion (1) · le spread REST retiré (2) · un `response:` réel ajouté (1) · un
  second site REST pose le champ (1) · le client ignore le marqueur (1) ·
  présence de clé au lieu de `=== true` (1).

## L'INCIDENT DE PILOTAGE, et sa leçon

**La PR #23776 a été fusionnée à `5cb9ac0b3` — deuxième commit sur quatre.**
Elle avait été ouverte avec `draft: true` ; quelqu'un l'a sortie du brouillon et
la fusion automatique a suivi. Sur `dev` a donc atterri le VOCABULAIRE seul : le
champ existe, aucun accusé ne le pose, aucun client ne le lit. Et **#23639 s'est
fermée**, alors que son critère de fin demandait qu'au moins un client l'honore.

Le reste est repris par **#23781**, nommée par son résultat. L'issue d'origine
n'est pas rouverte : rouvrir effacerait la trace de ce qui EST sur `dev`.

Leçon :
`tasks/lessons/2026-12-13-un-brouillon-n-est-pas-un-verrou-chaque-commit-pousse-doit-pouvoir-fusionner-seul.md`.
Elle COMPLÈTE celle du 2026-11-12, qui prescrit le brouillon en supposant que le
drapeau est sous le contrôle de la session qui l'a posé.

## Ce que le lot NE fait pas, et où c'est suivi

| reste | issue |
|---|---|
| le chemin d'ENVOI (`processMentionsInDB` jette `reconciled`, 4 niveaux de plomberie) | **#23784** |
| iOS lit le marqueur | **#23785** |
| Android lit le marqueur | **#23786** |
| la mention non établie se RÉESSAIE au lieu d'être signalée | **#23787** |

## Trouvé en chemin

`tasks/lessons.md` portait **deux entrées pour un même fichier**
(`une-directive-dit-l-intention-un-cliquet-dit-la-regle.md`), l'une étant la
version courte de l'autre — séquelle d'une résolution de conflit « garder les
deux côtés » sur un fichier purement additif. La plus longue est gardée.
