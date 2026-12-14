# Cycle 261 — les quatre refus de PORTE entrent dans le jeu de preuve, chacun avec sa preuve (#23524)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-1y5xnj` ·
**`dev` contenue** : `09cb9569` · **Issue** : #23524 · **Milestone** : #198 ·
**Instruit par** : les cycles 258 à 260, #23429 (qui a posé l'interdit d'élargir sans
instruire), #23404

## Comment ce cycle a choisi son lot

#23524 est le suivi que le cycle 258 a ouvert **contre lui-même** : il a classé les quatre
refus de PORTE à part, en écrivant qu'ils prouvent l'absence de ligne « eux aussi » et en
refusant de les faire entrer dans le jeu de preuve sans instruction. C'est le dernier
suivi PRODUIT de la série ; #23537 est un cliquet.

## La preuve que le cycle 258 n'avait pas faite

Le critère de fin exigeait, **pour chacun des quatre**, la preuve que `call:join` ne peut
pas le rendre après l'écriture ou une réactivation — y compris par le `catch`, dont le
code est le premier segment du MESSAGE de l'erreur. Mesuré :

| code | preuve |
|---|---|
| `NOT_AUTHENTICATED` | **aucun `throw` du dépôt ne le porte** (balayage de `services/gateway/src`) |
| `RATE_LIMIT_EXCEEDED` | idem — aucun `throw` |
| `VALIDATION_ERROR` | idem — aucun `throw` |
| `PERMISSION_DENIED` | **un seul `throw`**, `CallService.endCall` (« Anonymous users cannot end calls »), que ni le gestionnaire `call:join` ni `joinCallAttempt` n'appellent |

> **Le `catch` est la seule voie par laquelle un code peut être servi APRÈS l'écriture.**
> Un code qu'aucun `throw` ne porte ne peut donc pas y arriver : il n'existe que comme
> code d'ACCUSÉ, posé littéralement à la porte d'un gestionnaire. C'est une preuve
> d'ABSENCE, et elle se mesure — elle ne se raisonne pas.

S'y ajoute ce que le cliquet du cycle 258 prouvait déjà : sur `call:join`, les quatre sont
acquittés AVANT l'appel à `joinCall`, et la tranche post-écriture ne contient aucun
accusé. Comme ils précèdent `joinCall`, **aucune réactivation ne peut les précéder**.

## Ce que leur classe à part coûtait

Un vol ABANDONNÉ leur payait un `call:end` inutile, un `call:error NOT_A_PARTICIPANT` en
retour, et un jeton **non remboursable** sur le seau `CALL_LEAVE` que `call:end` partage
avec le vrai raccroché. Le cas de `RATE_LIMIT_EXCEEDED` était le plus mauvais des quatre :
le client dépensait un jeton du seau voisin **au moment précis où la passerelle venait de
lui dire qu'il en dépense trop**.

La classe `refus-d-entree` disparaît : elle n'avait plus de consommateur une fois la
preuve faite, et la garder aurait été deux noms pour une seule preuve.

## Les deux témoins qui ont changé de CODE, pas de propriété

Le critère l'exigeait, et c'est le point le plus instructif du lot. Deux témoins gelés
employaient `RATE_LIMIT_EXCEEDED` comme **tenant-lieu** de « refus sans preuve » :

- `engine-join-abandoned-twice` § « deux jointures abandonnées dont UN refus sans preuve »
- `engine-served-end-during-join-ack` § « après le raccroché émet UN départ »

Leur propriété — *un départ dû part UNE fois, au dernier accusé* — est intacte et
s'écrit désormais avec un code qui ne prouve VRAIMENT rien (« Participant not found after
joining »). Et chacun a gagné son JUMEAU qui atteste le comportement neuf : un refus de
porte n'émet aucun départ.

> **Un témoin écrit avec un tenant-lieu gèle un comportement que personne n'a décidé.**
> Celui-ci a tenu les quatre codes hors du jeu de preuve pendant un lot entier — non parce
> qu'une décision l'exigeait, mais parce qu'un exemple choisi pour illustrer une classe
> avait fini par la DÉFINIR. Le cycle 258 a eu raison de ne pas le changer sans
> instruction ; il avait tort de citer son existence comme une raison de fond.

## Preuve

| gate | résultat |
|---|---|
| `bun test src/lib/calls/` | **2 752 pass, 0 fail** (180 fichiers) |
| `vitest run __tests__/types/call-join-refusal.test.ts` | **17 pass** |
| cliquet de source passerelle | **6/6** |
| `bun run build` + `measure-weight.mjs` | voir le commentaire de clôture — la loi a PERDU une classe, donc le chunk ne peut que descendre |

## Ce que ce lot ne ferme pas

- **#23537** — la limite inter-procédurale du cliquet des refus. Seul suivi restant de la
  série, et le seul qui ne touche pas le produit.
- **#23461** — la parité iOS / Android. **Ce que les miroirs n'ont pas reçu : tout**, y
  compris ce jeu de preuve à dix codes (Android en a trois).
