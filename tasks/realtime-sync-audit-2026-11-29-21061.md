# #21061 — le troisième terme : omettre l'agrégation plutôt que la fabriquer ou tout perdre

**2026-11-29** · branche `claude/exciting-planck-0bn2m5` · issue #21061 · instruit #20991

## Le récit, parce qu'il est la leçon

Cette session a développé #20991 de bout en bout : le doublon de lecture retiré,
l'agrégation rendue récupérable, le contrat élargi, le web câblé, les témoins
rouges prouvés, la PR #21049 ouverte, la CI verte sur `a3ab411c2` après 70
minutes de file.

**Pendant ce temps, une AUTRE session livrait la même issue** (#21051, fusionnée
à 23:02), et elle a atteint `dev` d'abord. Les deux lots ont convergé sur une
moitié et DIVERGÉ sur l'autre :

| moitié de l'issue | #21051 (fusionné) | ce lot |
|---|---|---|
| la relecture dupliquée du `conversationId` | retirée | retirée — **conclusion identique, atteinte séparément** |
| la taille de la limitation 4 du balayage | 44 / 17 / 12, avec un meilleur discriminant | la mienne (11 / 6) **abandonnée au profit de la sienne** |
| l'agrégation qui emporte l'entrée de file | **déclinée**, et gelée par un témoin | **réparée** |

La règle du dépôt tranche sans négociation : *là où les deux côtés ont touché le
même endroit, la correction déjà sur `dev` se garde et le lot s'y adapte.* Son
`ReactionHandler.ts`, son `_resolveReactor`, sa limitation 4, son journal et son
fichier de témoins sont donc la base ; ce lot n'y ajoute que la moitié qui
manque. Mon propre fichier de témoins a été SUPPRIMÉ et ses deux témoins non
redondants repliés dans le sien — « il ne se double pas » vaut aussi quand c'est
son propre travail qu'on double.

> **Sur la limitation 4, sa mesure est meilleure que la mienne, et le dire coûte
> moins que de la défendre.** La mienne comptait « un appel awaité dans un `try`
> qui absorbe l'enfilage » et butait sur un discriminant incapable de distinguer
> une lecture qui lève d'une qui s'attrape. La sienne pose la bonne question :
> **la lecture précède-t-elle l'ÉCRITURE DURABLE** (la perdre refuse l'opération
> — c'est juste) **ou la suit-elle** (la perdre fait perdre une diffusion et une
> entrée de file pour une écriture commise — c'est le défaut) ? Garder la mienne
> aurait conservé un chiffre pour la fierté d'un chiffre.

## Le défaut qui subsistait, et la décision qu'il fallait instruire

#21051 a GELÉ par témoin la décision de ne pas réparer l'autre moitié :

> « ne fabrique AUCUNE charge quand l'agrégation tombe : le pair hors ligne
> n'apprend rien » … « Il tombera le jour où quelqu'un fabriquera une charge
> pour "ne rien perdre" — c'est son office. »

Son raisonnement : le client POSE le total qu'on lui sert (`withCount`), donc un
total fabriqué s'inscrit durablement, y compris hors ligne, où rien ne le
contredira. **Juste, et intact.** Mais il suppose DEUX termes — servir faux, ou
ne rien servir — et il y en a TROIS. Le troisième est d'OMETTRE le champ.

Relevé avant d'écrire : iOS déclare `aggregation?` et ne cale alors rien
(`ReactionLedger`), Android `aggregation: … ? = null` de même. **Le décodeur le
plus strict de cet événement était celui qui vit côté serveur**, et le web était
le seul à refuser la charge entière — fermé dans ce lot : l'absence passe, « ma
réaction » bascule, et le compte est laissé TEL QUEL, donc `withCount` n'est même
pas appelé.

Et les deux pertes ne sont pas symétriques : un total faux se corrige au prochain
`reaction:sync` ; une entrée de file absente ne se corrige par rien, car
`reaction:sync` suppose un pair qui REVIENT DANS LE FIL — précisément celui qui
n'y est pas.

> **Une décision gelée se relit par sa PRÉMISSE, pas par son verdict.** Le
> verdict — « ne pas fabriquer » — est juste, et ce lot l'applique : il ne
> fabrique rien. C'est la prémisse — « il faudrait fabriquer » — qui portait un
> terme de trop. Et le témoin de gel a rendu exactement le service qu'il
> annonçait : il a forcé le renversement à être DÉLIBÉRÉ et à s'écrire. Il est
> CORRIGÉ en place, jamais supprimé — la trace de la décision renversée vit là.

## Ce que le lot refuse, et pourquoi c'est le même piège vu de l'autre côté

`{ count: 0 }` et `participantIds: []` restent interdits, avec leur témoin. iOS
cale le nombre de lignes sur l'agrégat servi (`calibrated`, discriminant
`aggregate.participantIds.map(Set.init)`) : une liste **vide mais NON NULLE**
élague TOUTES les lignes attribuées à autrui. Le repli « honnête en apparence »
corrompt le cache de chaque lecteur — c'est exactement ce que #21051 avait raison
de refuser, et ce lot ne le fait pas.

## Preuve

| gate | verdict |
|---|---|
| `packages/shared` : `bun run build` | 0 erreur |
| `services/gateway` : `tsc --noEmit` (sans pipe) | 0 erreur |
| `services/gateway` : famille des réactions + les cliquets comptés + les balayages | voir le commentaire de livraison |
| `apps/web` : les deux suites de réaction temps réel | 40 verts |

Mutations prouvées sur l'arbre ADAPTÉ (base `dev`) :

| mutation | ce qui tombe |
|---|---|
| la lecture d'agrégation n'est plus récupérable (`throw error`) | les 2 témoins d'enfilage dégradé (ajout, retrait) |
| une agrégation de SUBSTITUTION est fabriquée (`{ count: 0, participantIds: [] }`) | les 2 mêmes — ils gardent l'ABSENCE de la clé, pas seulement la présence de l'entrée |
| web : la garde refuse de nouveau l'absence | 4 des 6 témoins web |
| web : l'absence est posée comme `0` | « le compte en cache est LAISSÉ TEL QUEL » + le retrait |

**Et le témoin de gel de #21051 est tombé sous ce lot avant d'être corrigé** —
c'est la meilleure preuve que le renversement n'est pas passé en silence.
