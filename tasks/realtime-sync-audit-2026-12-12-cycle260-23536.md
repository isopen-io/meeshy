# Cycle 260 — une dette acquittée AVANT sa livraison n'est pas une dette (#23536)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-1y5xnj` ·
**`dev` contenue** : `99f2401f` · **Issue** : #23536 ·
**Milestone** : #198 · **Instruit par** : l'audit adversarial du cycle 258 (constat 6), les
cycles 258 et 259, #22437, #23404

## Comment ce cycle a choisi son lot

Troisième des trois suivis que l'audit adversarial du cycle 258 a ouverts, et le dernier
qui touche le PRODUIT (#23537 est un cliquet). Il est aussi celui qui **rouvre le défaut
que le cycle 258 venait de fermer**, par le chemin même qui le crée.

## Le défaut

`settle` retire la dette de son registre **avant** que le départ ne soit émis, et
l'émission est un `void request(...)` que `request` avale entièrement : transport absent,
rejet, délai — il rend `null` dans les trois cas. Un `call:end` perdu était donc
**définitif** : ni file, ni réessai, ni trace.

Et le cas où il se perd est précisément celui qui a produit la dette : **une socket tombée
rend `NO_ACK`, donc une dette, donc un départ émis sur la socket qui vient de tomber.**

Pire, le fantôme qui en résulte est de l'espèce la plus chère, celle que le cycle 259 a
mesurée : une participation qui n'a **jamais battu** sort du relevé de
`getStaleHeartbeats`, donc le niveau 4 de `CallCleanupService` ne peut pas juger sa
session.

> **Une dette acquittée avant que sa livraison soit confirmée n'est pas une dette : c'est
> une intention.** Le registre savait exactement ce qu'il fallait faire, et le disait au
> bon moment ; ce qui manquait est la question d'après — *est-ce arrivé ?*

## La décision : n'importe quelle RÉPONSE paie, le silence ne paie pas

Un refus paie la dette. `call:end` sur un appel qu'on ne tient plus rend
`NOT_A_PARTICIPANT`, ce qui **PROUVE** qu'il n'y a plus rien à quitter. Rejouer sur un
refus brûlerait, à chaque reconnexion et pour rien, un jeton du seau `CALL_LEAVE` — que
`call:end` partage avec le vrai raccroché et dont il ne rend rien (#23404).

C'est la même asymétrie que le jeu de preuve des refus de jointure, posée un étage plus
bas : **une réponse est une preuve, un silence n'en est pas une.**

## La borne, et pourquoi elle n'est pas un détail

La carte des dettes est bornée à huit, les plus ANCIENNES évincées. Une dette impayée est
une anomalie de réseau, pas une file de travail : la retenir sans borne échangerait un
fantôme contre une fuite de mémoire. L'éviction par ancienneté est le bon sens — un
fantôme récent est celui qu'on a encore une chance de fermer, et le serveur finira par
juger les autres par leur session.

**Et la borne a son témoin, prouvé rouge** : porter la constante à 99 fait tomber le
témoin des neuf dettes. Une borne sans témoin est un piège armé dans l'autre sens — elle
se retire en silence.

## Preuve

| gate | résultat |
|---|---|
| les trois témoins de réessai AVANT le correctif | **ROUGES** |
| les deux témoins de non-réessai (accusé positif, refus) | **VERTS avant** et après — ils gardent ce que le correctif ne doit pas changer |
| le témoin de la borne, sous `DEPARTS_DUS_MAX = 99` | **ROUGE** |
| `bun test src/lib/calls/` | **2 750 pass, 0 fail** (180 fichiers) |
| `tsc --noEmit -p apps/web` | aucune erreur |

## Ce que ce lot ne ferme pas

- **#23537** — la limite inter-procédurale du cliquet des refus de `call:join`.
- **#23461** — la parité iOS / Android du mécanisme de vols. **Ce que les miroirs n'ont
  pas reçu : tout**, y compris ce réessai.
- Le réessai ne couvre que le départ DÛ par le registre. Un `call:end` perdu sur un
  raccroché ORDINAIRE n'est pas visé, et c'est délibéré : cette participation-là a BATTU,
  donc le niveau 4 du ramasse-miettes peut la juger.
