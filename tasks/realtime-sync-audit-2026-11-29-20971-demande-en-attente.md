# 2026-11-29 — #20971, quatrième population : le lot est ÉCRIT, MESURÉ, et NON FUSIONNÉ

Lot développé sur `claude/exciting-planck-aot3lf` puis **retiré avant la PR**, sur
le verdict BLOQUANT de l'audit adversarial. Ce fichier garde la mesure, parce
que c'est elle qui a de la valeur ; le code, non.

## Ce que je croyais corriger

#20969 avait fermé trois des quatre populations que #20971 énumère pour
`GET /mentions/me` — le banni-mais-actif, l'inscrit au lien échu, celui que le
plancher d'historique exclut. La quatrième, le porteur d'une DEMANDE DE MESSAGE
EN ATTENTE, se vérifiait en une commande :

```
$ grep -n "messageRequestAt\|pendingRequest" src/routes/mentions.ts
(rien)
```

J'en ai conclu, et écrit quatre fois, qu'« un inconnu dont la demande n'est pas
acceptée lisait ici le TEXTE intégral du message qui le nomme », et j'ai rangé
le lot en sécurité (1). **C'est faux, et c'est la mesure la plus importante de
ce fichier.**

## Pourquoi le lot ne se fusionne pas — la marque n'interdit pas de LIRE

`Participant.messageRequestAt` est un interdit de **SOLLICITATION**, pas de
lecture. Mesuré sur trois sites :

| ce que la marque empêche | site |
|---|---|
| sonner | `callRingPolicy.ts` |
| pousser une bannière | `messageNotificationFanOut.ts` |
| compter dans la pastille | `conversationUnreadBadge.ts` |
| émettre `mention:created` | les six émetteurs, #20970 |

Et ce qu'elle **n'empêche pas**, par conception :

- `viewerRequestClause('only')` est littéralement « **la boîte de demandes** »
  (`services/messaging/messageRequests.ts:245`) : la conversation EST servie au
  porteur par `GET /conversations?requests=…` ;
- aucune garde `messageRequestAt` sur la lecture des messages — mesuré sur
  `messages-retrieval.ts`, `messages-list.ts`, `core.ts` : zéro occurrence. La
  ligne du porteur est ACTIVE et NON BANNIE, donc `PARTICIPATION_VIVANTE`
  l'admet.

Le dépôt a déjà tranché que cette absence est un choix : `togetherGate.ts:103`
— « *elle ne lit pas `messageRequestAt` […] C'est une question de produit, pas
un oubli : **#19757*** ».

> **Le porteur d'une demande en attente a le droit de lire ce texte.** Ce lot
> n'aurait donc pas fermé une fuite : il aurait aligné une surface PULL sur la
> règle de SOLLICITATION — exactement le point 1 de #20971, « la question de
> produit d'abord », que j'avais lu puis contourné.

## Et l'implémentation avait une régression EXPLOITABLE

`MentionService.getRecentMentionsForUser` applique **`take: 50` DANS la
requête**, `orderBy mentionedAt desc`, et la route répond
`sendSuccess(reply, tableau)` — **aucune pagination**. Toute garde de cette
route filtre donc APRÈS la fenêtre, et le client n'a aucun moyen d'atteindre ce
qui a été jeté.

Attaque, avec un simple compte inscrit : ouvrir N tête-à-tête avec la victime et
la nommer dans chacun. Chaque conversation pose `messageRequestAt` sur la ligne
de la victime, les lignes `Mention` sont écrites avant toute garde ⇒ les 50
lignes les plus récentes sont toutes jetées et **`GET /mentions/me` répond
`[]`**, pendant que les mentions légitimes existent en base, hors fenêtre,
inatteignables.

**Avant le lot la victime voyait du spam ; après, elle voyait une boîte VIDE.**
Pour une surface dont la raison d'être est de ne pas rater une mention, c'est
une régression, pas une amélioration.

La limitation de débit qu'on croirait invoquer n'existe pas : `validateMentionCount`
et `messageValidationHook` (`middleware/rate-limiter.ts`) n'ont **aucun appelant
de production**, et le plafond « 5/min par destinataire » que le `CLAUDE.md` du
gateway annonce est introuvable dans le code. Seul le global 300 req/min/IP
s'applique.

La forme du défaut est **PRÉ-EXISTANTE** — les trois filtres de #20969 sont déjà
posés après le `take` — mais les populations de #20969 ne sont pas à la main d'un
attaquant, alors qu'ouvrir cinquante tête-à-tête l'est.

## Le troisième constat : le GRAIN du prédicat, et une preuve indémontrable

J'avais écrit le filtre par LIGNE, et justifié l'absence de seconde lecture par
le schéma : `@@unique([conversationId, userId, sessionTokenHash])` ferait d'un
inscrit un `(C, userId, null)`, donc une seule ligne par conversation.

Trois choses rendent cette preuve impropre à porter une garde :

1. **La polarité est l'inverse de celle de la loi partagée.**
   `mentionRecipients.ts` l'écrit : « *Le lien ouvre un DROIT : on l'accorde dès
   qu'une ligne l'accorde. La demande en attente est une RESTRICTION : on la
   garde dès qu'une ligne la porte.* » Mon filtre par ligne ADMET une
   conversation dès qu'une ligne propre existe — le seul site du dépôt à prendre
   la polarité permissive sur une restriction. Un témoin de multiplicité le fait
   tomber.
2. **Deux sites du même sous-système supposent le contraire**, dont celui que je
   citais en référence : `mentionRecipients.ts:218` affirme que « *le schéma
   autorise plusieurs participations d'un même `User.id` dans une conversation* »
   depuis le MÊME `@@unique`, et `conversationEntryAdmission.ts:367` lit au
   PLURIEL puis arbitre « le plus restrictif d'abord ».
3. **L'index n'est pas mesuré en base.** Le dépôt porte deux scripts de
   réparation sous deux NOMS différents, et `scripts/fix-participant-identity-index.mongodb.js`
   commence par compter les collisions et refuse d'agir s'il en trouve — son
   auteur ne tenait pas l'unicité pour acquise. Le bon grain était la
   CONVERSATION, que mon propre commentaire nommait sans l'appliquer.

## Ce qui est VRAI dans ce lot et part en issues

| constat | issue |
|---|---|
| la décision de produit, avec la mesure ci-dessus | la nouvelle issue `décision-produit` |
| `GET /mentions/me` filtre après `take: 50` sans pagination — **toute** garde de cette route peut affamer la page | son issue |
| `GET /mentions/messages/:messageId` contrôle l'accès sur `isActive` **NU** : un banni-mais-actif y lit l'existence du message et l'IDENTITÉ de chaque personne nommée | son issue — et c'en est une VRAIE, pas un choix de produit |
| le prédicat partagé déclare ses champs OPTIONNELS, donc une projection manquante compile et admet tout le monde | son issue |
| `validateMentionCount` sans appelant, et le plafond « 5/min » annoncé par le `CLAUDE.md` inexistant | son issue |

## La leçon, et elle n'est pas celle que je croyais écrire

> **Avant de ranger un lot en « sécurité », mesurer que la population qu'on
> retient n'a PAS le droit de lire ce qu'on lui retire.** La marque que je
> prenais pour une interdiction en était une — sur une autre action. Trois
> sites la lisaient comme « ne pas solliciter », et j'ai lu « ne pas servir »
> parce que l'asymétrie avec la surface voisine ressemblait exactement à celle
> que #20969 venait de corriger. **Une asymétrie entre deux surfaces n'est pas
> une preuve qu'une des deux a tort** : elle peut être la trace d'une règle qui
> ne gouverne qu'une des deux.

Et le corollaire de forme : un lot dont la valeur serait un correctif de
confidentialité, mais qui n'en est pas un, **dépense la confiance des cycles où
il y en a vraiment un** — d'où le retrait plutôt que la reformulation.
