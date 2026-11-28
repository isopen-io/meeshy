## Un écart consigné est une AFFIRMATION comme les autres

**Date** : 2026-11-28 · **Lot** : #20825 · **Famille** : gardes, inventaires, doc-comments

### Ce qui s'est passé

`conversationUnreadBadge.ts` — le producteur de `aps.badge`, la pastille de
l'icône d'app — portait une garde juste, motivée et testée : « une carte
incomplète est une PANNE, et une panne ne doit pas se lire *plus rien de non
lu* : on lève, l'appelant omet le badge ». Son témoin ajoutait, en toutes
lettres :

> « Depuis #7199 (G2), `computeUnreadCounts` avale SA PROPRE panne et rend des
> zéros — une panne à CE niveau ne remonte donc plus jusqu'ici (écart consigné,
> voir `decisions.md`). »

La phrase était **vraie**. La garde comparait les TAILLES de la carte, ce qui
attrape le `catch` englobant (carte vide) et rate le repli PAR CONVERSATION une
couche plus bas, qui rend une carte COMPLÈTE de zéros. Donc : `aps.badge: 0`
poussé sur l'icône du destinataire pour un accroc Mongo, avec une garde en
place, un témoin vert, et l'écart écrit noir sur blanc dans le fichier.

### La règle

**Un « écart consigné » est une affirmation, et se vérifie comme telle** — comme
un compte (cycle 93), comme un tri (cycle 86 bis), comme une contrainte énoncée
en commentaire (cycle 94). Consigner un écart le rend visible et le rend
simultanément ACCEPTABLE : la phrase décrit une limite, et se relit comme une
décision qu'on n'a pas à instruire.

La question à poser devant une telle phrase n'est pas « est-elle exacte ? » mais
**« et c'est bien ? »** — la même que le cycle 89 a tirée de
`// 2FA case returns 200 (response schema strips requires2FA from serialized output)`,
un commentaire qui a tenu la connexion à deux facteurs fermée en le disant à
voix haute.

### Le discriminant

Un écart qu'on consigne dans le fichier où il fait mal est le plus coûteux des
trois cas :

| où l'écart est écrit | ce qui arrive |
|---|---|
| dans une ISSUE | il a un propriétaire et une échéance |
| dans `decisions.md` avec sa raison | il a été INSTRUIT — c'est une décision |
| dans un doc-comment ou un témoin, à côté de la garde | il se relit comme une décision **sans l'avoir été** |

Celui-ci était du troisième type, et renvoyait à `decisions.md` pour une
décision qui n'y était pas.

### Ce qu'il faut faire

- Devant un écart consigné sur place : ouvrir une issue, ou l'instruire. Pas le
  recopier.
- Un écart qui dit « la panne ne remonte plus jusqu'ici » se lit **« quelque
  chose avale cette panne, et ce quelque chose décide à ma place »**. C'est le
  signal d'un fail-open en amont, pas d'une limite de périmètre.
- Et quand on ÉCRIT un écart : préciser ce qu'on a mesuré, ce qu'on n'a pas
  mesuré, et ce que l'écart COÛTE. « Une panne ne remonte plus » ne dit pas que
  le badge du destinataire s'éteint.

### Voisines

- `tasks/lessons.md` § 261 — une énumération porte deux affirmations, et la
  seconde n'est presque jamais vérifiée.
- Cycle 94 — un commentaire qui ÉNONCE une contrainte de schéma est une
  affirmation.
- Cycle 84 — on ne laisse pas un piège armé au motif que personne n'a encore
  marché dessus.
