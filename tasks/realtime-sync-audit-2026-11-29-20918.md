# 2026-11-29 — Les adresses SIGNÉES par lecteur rejoignent le site unique de la borne (#20918)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-thh7o5` ·
**Issue** : #20918 · **Ouvert par** : l'audit adversarial de #20906

## Le défaut

`readerSignedTargets` (`services/gateway/src/socketio/readerSignedDelivery.ts`)
lisait ses participants ainsi :

```ts
const rows = await prisma.participant.findMany({
  where: { conversationId: input.conversationId, ...ADMITTED_FILE_READER_WHERE },
  select: { id: true, userId: true, ...LINKED_READER_SELECT },
});
```

**Aucun `take`.** Sur le chemin qui compose les adresses signées par lecteur
d'une pièce protégée (#9646), donc à chaque `message:new`, `message:edited` et
`message:attachment-updated` porteur d'une telle pièce : la table de
participation ENTIÈRE, sans borne, sans sonde, et sans aucun moyen de dire
qu'elle n'avait pas tout vu.

Ses pairs passent tous par `scanLiveParticipants`, le site unique de la borne, de
la sonde `cap + 1`, du journal de troncature et du verdict de complétude.

**Le défaut était GELÉ, et c'est ce qui le rend mesurable** : le fichier figurait
dans `FROZEN_UNBOUNDED` de `live-audience-bound-sweep.test.ts`, l'inventaire des
quinze lectures nues de cette question. Retirer sa ligne EST la preuve.

## L'arbitrage de la troncature, et il est l'OPPOSÉ de celui de ses deux voisins

C'est la seule décision de ce lot, et elle méritait d'être mesurée avant d'être
prise. Les deux lots qui ont précédé sur ce balayage ont tous deux REFUSÉ de
servir une lecture tronquée :

| lot | ce qu'une troncature coûtait là | verdict |
|---|---|---|
| #20050 (plancher d'historique) | elle fait disparaître des BLOQUÉS ⇒ la room entière servie ⇒ elle **SOUS-exclut**, donc elle FUIT | `{kind:'unknown'}`, rien ne part |
| #20051 (superset de `message:new`) | elle remet à la file une liste PARTIELLE que la file traite comme entière ⇒ perte DURABLE | rendue comme une panne (`undefined`) |
| **#20918 (adresses signées)** | elle **SOUS-adresse** : les lecteurs non nommés ne reçoivent rien en direct | **servie**, et le verdict porté |

Ce qui décide n'est pas le goût mais ce qu'il y a DERRIÈRE l'audience. Mesuré
dans `messageNewEmission.emitPerReader` : en régime par lecteur il n'y a
**AUCUNE diffusion de room** — la boucle n'itère que `targets`. Donc :

- refuser (comme #20050) priverait les 50 000 premiers pour épargner la queue ;
- rendre `null` serait PIRE que tout : `null` signifie « la diffusion de room
  suffit », donc l'adresse NUE d'une pièce établie comme protégée.

La troncature SOUS-adresse — une remise perdue, jamais une adresse nue. Servir
ce qui a été nommé est donc strictement meilleur, et c'est l'arbitrage que la
file hors ligne prend déjà pour le même compromis (« les 50 000 premiers valent
mieux que personne »).

> **Devant une lecture d'audience à borner, la question n'est pas « que coûte une
> troncature ? » mais « que fait le site d'EN FACE de ceux qu'elle n'a pas
> nommés ? »** — et la réponse se lit dans la boucle d'émission, pas dans la
> lecture. Trois lots, trois verdicts opposés, un seul discriminant.

## La panne, elle, LÈVE encore — et c'est pour ça que l'idiome a déménagé

`scanLiveParticipants` ne lève jamais : une panne et une troncature en sortent
par la MÊME valeur (`complete: false`). Juste pour le site de la borne,
insuffisant pour un appelant.

L'adaptateur qui les sépare existait — `boundedRead`, **privé à
`translationReaders.ts`**. Il a UN appelant, et un idiome à un appelant ne garde
pas une règle : il documente qu'un site l'applique. Il vit désormais dans
`socketio/participantScanBound.ts` sous le nom `boundedParticipantRead`, avec sa
raison, et ses deux consommateurs.

L'arbitrage conservé est celui que #16965 a écrit sur place : les destinataires
n'ont **aucune** valeur de repli — « retomber sur la room servirait l'adresse nue
d'une pièce établie comme protégée » — donc la panne remonte et l'appelant se
tait en direct (`PLAN_UNAVAILABLE`). Ce lot ne le retourne pas.

## Le verdict est PORTÉ, pas seulement journalisé

`ReaderSignedTargets = { targets, complete }`, et `ReaderSignedPlan` porte
`complete` — la forme sous laquelle les six appelants du plan peuvent le lire.

Deux journaux, et ils ne disent pas la même chose :

- `scanLiveParticipants` nomme la troncature d'une **LECTURE**
  (`{conversationId, cap, named, scan: 'reader-signed-targets'}`) ;
- `planFor` nomme sa **CONSÉQUENCE** — « ces lecteurs ne recevront rien en
  direct » — ce que le site de la borne, générique, ne peut pas dire.

Un verdict qu'aucun porteur ne transporte ne serait lu par personne (cycle 122) ;
un verdict porté et jamais journalisé serait une décoration.

## Preuve

| gate | verdict |
|---|---|
| le témoin du lot, sur l'arbre d'avant | **4 ROUGES**, et c'est le DOUBLE PARTAGÉ qui les rend : « une lecture de participants sans `take` est un `findMany` NU (#4165) » |
| `live-audience-bound-sweep.test.ts` (cliquet) | **2 ROUGES** avant retrait de la ligne gelée : l'inventaire passe de 15 à 14 fichiers |
| `tsc --noEmit` (passerelle, sans pipe) | **0** |
| `src/socketio` + `src/__tests__/unit/socketio` | **324 suites / 4 376 témoins** verts |

Le rouge le plus parlant n'est pas celui du témoin neuf mais celui du CLIQUET :
il prouve que la borne est passée par le site unique, et pas seulement qu'un
`take` a été ajouté quelque part — ce qu'un `expect(args.take)` n'atteste pas
(« un `expect(args.take)` atteste un argument, pas une propriété »).

## Le coût de forme : une signature changée, cinq sites d'appel

`readerSignedTargets` rendait un tableau ; il rend un couple. Cinq appels de
témoins ont suivi (trois fichiers), dont deux qui construisaient un
`ReaderSignedPlan` à la main et déclarent désormais leur `complete`.

**Aucun site de PRODUCTION n'a eu à changer** : `planFor` est le seul appelant,
et les six consommateurs du plan lisent `plan.targets`, dont la forme n'a pas
bougé. Mesuré au compilateur, pas supposé.

## Ce que le lot NE ferme pas, et c'est écrit

- **La dernière puce du critère de fin de #20918 est reportée** : « le double
  local de `admittedAudience.sessionOnlyLink-20906.test.ts` peut redevenir le
  double partagé ». Elle est désormais VRAIE — c'est ce que le premier témoin de
  ce lot démontre, en passant le double partagé sur ce chemin — mais ce fichier
  est réécrit par #20957 (le renversement du défaut de `projectRows`), et deux
  lots sur le même harnais mélangeraient deux mesures.
- **La borne elle-même n'est pas une réponse au-delà de 50 000 participants
  vivants** : la réparation y serait de paginer cette lecture sous un index qui
  serve son tri, qu'aucun index de `Participant` ne fait aujourd'hui (mesuré par
  l'audit de #20007). La borne rend la troncature VISIBLE ; elle ne la supprime
  pas.
- **Quatre suites rouges en local**, toutes de la famille documentée des binaires
  absents (`heif-convert`, `avifenc`, `jpegtran` absents du conteneur, présents
  en CI) — vérifié par la commande du `CLAUDE.md`, et reproductible sur `dev` nu.

## Ce que l'audit du cycle a trouvé À CÔTÉ, et qui part en issues

Deux audits de familles voisines ont tourné pendant ce lot. **Chaque constat
ci-dessous a été re-mesuré dans la source avant d'être écrit** ; aucun n'est
repris sur la foi d'un rapport.

| issue | le défaut | la famille |
|---|---|---|
| **#20978** | l'accusé de remise du drain diffuse UN agrégat pour une écriture qu'il fait PAR MESSAGE ⇒ les coches de l'expéditeur restent bloquées sauf sur le dernier message | accusés |
| **#20980** | l'extrait de `lastReaction` porte le TEXTE d'un message vers une room personnelle sans interroger la porte des liens — son jumeau l'interroge | la famille de #20897 |
| **#20982** | une réaction posée pendant un appel n'entre dans AUCUNE file hors ligne et ne fait monter la conversation chez personne | réactions |
| **#20983** | l'instantané de pastille à la reconnexion sert pastille ET pont à un membre banni-mais-actif, que le drain d'à côté refuse | pastilles |

Trois d'entre eux partagent une forme, et elle vaut d'être dite : **un
instrument qui garde une PROPRIÉTÉ ne garde pas chaque SITE qui la porte.**
#20982 échappe au balayage par famille parce que la famille `reaction:added`
*est* enfilée ; #20983 échappe aux deux balayages d'audience parce que son
`where` nomme un lecteur (donc « une porte ») et n'a pas de `conversationId`
scalaire ; #20978 a un fichier de témoins dédié qui assert le périmètre de
l'ÉCRITURE et jamais celui de la DIFFUSION.
