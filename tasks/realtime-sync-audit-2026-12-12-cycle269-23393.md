# Cycle 269 — un appel vivant sans vol en cours ne prouve pas que le lecteur y est (#23393)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-nzbg6j` ·
**`dev` contenue** : `f63fa76165` · **Issue** : #23393 ·
**Milestone** : « Un appel vidéo tient en qualité et en énergie, passe derrière tout
pare-feu, et dit sa qualité » · **Instruit par** : les cycles 264 à 267

> **Numéroté 269, et 269 collisionne AUSSI.** Une autre session a livré #23478 pendant ce
> cycle, journal en `cycle268` ; j'ai cédé l'identifiant et pris 269 ; une troisième a
> livré #23408, journal en `cycle269`. **Renumérote­r est une course qu'on perd** — celui
> qui cède se place sur le numéro suivant, que le prochain qui cède occupe aussi. Je n'ai
> pas renuméroté une troisième fois : ce serait le même geste pour le même résultat.
> Un numéro de cycle ne s'ALLOUE pas, donc il collisionne (#5102), et aucun cliquet ne le
> garde puisque les fichiers diffèrent par leur suffixe d'issue — lequel, lui, identifie
> déjà le journal sans ambiguïté. Mesure et séquence complètes en commentaire de
> **#16871**, qui suit ce défaut depuis un `cycle143` doublé.

## Comment ce cycle a choisi son lot — et pourquoi il est WEB

`dev` VERTE sur sa tête (`f63fa761`). Les lots serveur bien spécifiés de cette famille
sont livrés ; ce qui reste au milestone est surtout CLIENT. Et c'est là qu'une contrainte
d'environnement a décidé, pas une préférence :

| outil | état mesuré |
|---|---|
| `xcodebuild`, `swift` | **ABSENTS** du conteneur |
| `dl.google.com` (chaîne Android) | **403** par le proxy — « this session's network settings don't allow this host » |
| CI de PR | **GELÉE** au niveau du dépôt (tous les runs `pull_request` du jour sont `skipped`) |

Le `CLAUDE.md` racine exige qu'un lot Android soit « prouvé par `assembleDebug` +
`testDebugUnitTest` verts sur sa PR, jamais par un “ça devrait compiler” ». Les deux voies
étant fermées — pas de compilateur local, pas de CI de PR — **un lot iOS ou Android ne
serait PAS prouvable ici**, et le fusionner reviendrait à livrer du natif non prouvé.
D'où #23393, qui vit dans `apps/web` et dont le critère nomme lui-même `bun test`.

> **Choisir un lot qu'on ne peut pas prouver, c'est choisir de le livrer sur une
> intention.** La contrainte ne se contourne pas en espérant que la CI de `dev` rattrape :
> elle juge APRÈS la fusion.

## Le défaut

`settle` renonçait à la dette de départ dès que `liveCallId` nommait l'appel :

```ts
const rejoined = due.rejoined || (!isCurrent && liveCallId === due.callId);
```

Or **`liveCallId` dit que l'appel est vivant LOCALEMENT, pas qu'une jointure a abouti.**
La seule preuve d'une jointure aboutie est `rejoined`, posé par un accusé POSITIF.

Les deux cas légitimes n'avaient jamais besoin de ce terme, et leurs témoins existaient
déjà : une autre jointure du même appel **encore en vol** fait ATTENDRE la dette
(`pending.some`), et une jointure **aboutie** la fait RENONCER (`rejoined`). Restait la
fenêtre que l'issue décrit : l'appel est vivant et sa rejointe **n'a pas encore commencé**
(micro en cours d'acquisition), donc ni vol en vol ni jointure aboutie. La dette y était
soldée sans départ — et si la rejointe était ensuite refusée, la participation admise par
le vol abandonné restait ouverte côté serveur.

Ce que ça coûte est écrit dans l'en-tête du module : un fantôme qui ne BAT jamais sort du
relevé de `getStaleHeartbeats`, donc le niveau 4 du ramasse-miettes ne peut plus juger la
session — **un fantôme tient la session ouverte** jusqu'au plafond horaire (#23535).

## La correction, et l'asymétrie qui la décide

La dette **ATTEND** le verdict de la rejointe au lieu d'être soldée.

> **Une dette TENUE ne peut pas raccrocher un appel vivant** — au pire elle n'est jamais
> payée, ce qui est exactement l'état d'avant ce lot. Y RENONCER sur une présomption, si.

C'est la même forme d'arbitrage que le reste du module : entre deux défauts possibles, on
choisit celui qui ne peut pas détruire. Le terme `liveCallId` disparaît donc du calcul du
départ, sans que la signature change.

## Le témoin qui avait tort

Mon troisième témoin attendait `call:end` **deux fois** — une fois au refus de la
rejointe, une fois à une tentative suivante refusée de même. Faux, et c'est la loi du
refus qui le dit : `CALL_ENDED` est classé `rien-a-quitter`
(`@meeshy/shared/types/call-join-refusal`), donc il PROUVE qu'aucune ligne n'a été
écrite — un vol frais refusé ainsi ne doit rien par lui-même. Le témoin est devenu
meilleur en étant corrigé : il prouve désormais qu'il n'y a **pas** de double paiement,
ce qui est le « exactement un `call:end` » du critère.

> **Un rouge n'est pas toujours une preuve que le code a tort.** Celui-là disait que mon
> attendu ignorait une classification que le dépôt porte en propre.

Et les deux témoins « la rejointe ABOUTIT » passaient **avant** le correctif : ce sont des
non-régressions, et c'est leur rôle — ils gardent le bord où une dette tenue pourrait
raccrocher quelqu'un qui est dans l'appel.

## Preuve

| gate | résultat |
|---|---|
| `join-flights.test.ts` | **75 pass / 0 fail** ; RED d'abord : 2 rouges, et prouvés rouges de nouveau par la mutation qui rétablit la présomption |
| tests d'appel du web (`src/lib/calls/`) | **2 756 pass / 0 fail**, 180 fichiers |
| **suite WEB ENTIÈRE** | **40 645 pass / 0 fail**, 3 215 fichiers |
| voie de parité web | **2 368 pass / 0 fail**, 147 fichiers |
| `tsc --noEmit` (apps/web) | vert |

## Ce que ce lot ne ferme pas

- **#23569** et **#23558** — décisions produit, laissées au porteur plutôt que tranchées.
- Les lots **iOS et Android** du milestone (#23377, #22565, #22564, #22522, #22519,
  #22526, #23540, #23461) : non prouvables dans cet environnement tant que la CI de PR
  est gelée et que les chaînes natives sont hors d'atteinte. Ce n'est pas une dette de
  code, c'est une borne d'outillage — et elle mérite d'être connue avant qu'une session
  livre du natif sur une intention.
