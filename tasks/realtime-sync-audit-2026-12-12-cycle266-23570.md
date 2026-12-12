# Cycle 266 — le troisième écrivain terminal tient la paire (#23570)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-nzbg6j` ·
**`dev` contenue** : `a2d4c2f1cf` · **Issue** : #23570 ·
**Milestone** : « Un appel vidéo tient en qualité et en énergie, passe derrière tout
pare-feu, et dit sa qualité » · **Instruit par** : les cycles 264 et 265

## Comment ce cycle a choisi son lot

`dev` VERTE sur sa tête (`dev-verte.mjs`, verdict `success` sur `a2d4c2f1`). #23570 LIBRE
par ISSUE **et par CHEMINS** — la question par chemins étant de nouveau jouable grâce au
cycle 265, qui venait de réparer l'outil qui la pose.

## Le lot a commencé par CORRIGER SON PROPRE CONSTAT

#23570 est une issue que **j'ai écrite** au cycle 264. Elle affirmait que le défaut était
« **VIVANT sur `endCall` aujourd'hui** », en citant son doc-comment : « An explicit
non-default reason … is preserved as endReason; only the status is normalized to
`missed` ».

**Mesuré FAUX avant d'écrire une ligne** :

```
preAnswerEndOutcome({ wasPreAnswered: true, effectiveReason: connectionLost,
                      pickup: { … reporterIsInitiator: true … } })
  → {"isMissed":true,"endReason":"missed"}
```

`endCall` grave `missed` / `missed`, la paire est intacte, la sonnerie fantôme EST
éteinte. **C'est mon propre lot #23559 qui l'avait fermé quelques heures plus tôt**, comme
conséquence de la règle de la paire — et le doc-comment que j'ai cité était PÉRIMÉ par ce
même lot.

> **Un constat d'issue est une affirmation, pas une mesure — y compris quand on l'a écrit
> soi-même, et surtout quand il cite un commentaire que son propre lot vient de
> périmer.** C'est la leçon du cycle 263 retournée contre son auteur : j'ai relu `endCall`
> par son doc-comment au lieu de son code. Le dépôt met en garde contre un document qui
> dit vrai sur le principe et faux sur l'état ; un doc-comment est un document.

Sans cette mesure, ce cycle aurait « réparé » du code sain — la forme de #23468, ouverte
puis fermée comme non fondée le même jour.

## Mais le défaut avait BOUGÉ, pas disparu

`forceEndOrphanedCallSession` — le TROISIÈME écrivain terminal, que #23559 a explicitement
laissé de côté — gardait l'ancienne règle, et grave donc `missed` / `connectionLost`
pré-réponse dès qu'une raison est annoncée. Les deux moitiés partent chacune de son côté :
`handleMissedCall` lit le STATUT et notifie, `sendCallCancellationPushes` lit la RAISON et
n'éteint pas la sonnerie fantôme. **L'appelé reçoit sa notification « appel manqué »
pendant que son téléphone sonne encore.**

Pas hypothétique : `CallEventsHandler` :1071 appelle ce site avec `connectionLost` **codé
en dur** sur la récupération d'erreur de déconnexion ; :1285 avec une raison CLIENT brute.

**Relevé des jumelles, pour borner le lot** : `CallCleanupService` n'en est pas une. Ses
quatre écritures terminales passent des paires EXPLICITES et cohérentes, chacune bornée
aux statuts qui la rendent juste. Le lot est d'UN site — et c'est la question « cette
entité a-t-elle une jumelle ? » posée au moment du correctif, non deux cycles plus tard.

## Un invariant de cohérence n'est pas forcément SYMÉTRIQUE

Le témoin gèle l'invariant plutôt que de réécrire la garde d'en face. Et il est
**orienté** : *un statut de manque implique une raison de manque.*

**Le premier jet du prédicat exigeait la converse, et la mesure l'a réfuté.** Il a rendu
**dix-sept** entrées « incohérentes », toutes de la même forme — `ended` portant une
raison de manque, c'est-à-dire un client qui déclare `reason: 'missed'` ou `'rejected'`
sur un appel DÉCROCHÉ. Aucune n'est nuisible : la poussée d'annulation ne va qu'à ceux qui
n'ont JAMAIS rejoint, donc éteindre leur sonnerie à la fin de l'appel est juste, et
`handleMissedCall`, gaté sur le statut, se tait comme il doit. Normaliser leur statut pour
« refermer » la paire déclencherait une notification « appel manqué » pour un appel qui a
bien eu lieu — **pire que ce qu'on corrige.**

> **C'est la mesure qui dit dans quel sens va un invariant.** Un prédicat écrit « par
> symétrie » condamne des états sains et envoie les réparer — et il le fait avec
> l'autorité d'un témoin, donc sans qu'on le relise.

## Ce que ce lot rend INUTILE

L'issue proposait d'ancrer `sendCallCancellationPushes` sur le STATUT. Une fois la paire
tenue par les trois écrivains, **les deux ancrages sont équivalents**, et le changement
coûterait de faire voyager le statut à travers les huit sites d'appel de
`broadcastCallEnded` pour aucun gain. Le témoin d'invariant est ce qui le rend inutile et
le gardera tel. L'issue a été RETITRÉE pour dire le défaut mesuré.

## Preuve

| gate | résultat |
|---|---|
| `CallService.terminalPairInvariant-23570.test.ts` (neuf) | **6 pass** ; RED d'abord : 3 rouges sur le site, plus 1 sur le PRÉDICAT lui-même, qui a conduit à le corriger |
| mutation : rétablir l'ancienne règle | **2 rouges** — les témoins tombent |
| suites d'appel de la passerelle | **207 suites / 2 337 témoins verts** |
| voie de parité passerelle | 127/130 ; les 3 rouges sont `heif-convert`, `avifenc`, `jpegtran` ABSENTS du conteneur (discriminant joué) |
| `tsc --noEmit` passerelle | vert |

Un témoin historique a changé : son titre — « preserves an explicit non-default
endReason » — DISAIT le défaut. Les deux assertions qui gelaient la paire scindée (le
retour et l'écriture en base) sont corrigées, avec la raison écrite sur place.

## Ce que ce lot ne ferme pas

- **#23569** — le verbe QUITTER ne transporte aucune raison (contrat, schéma,
  gestionnaire, trois clients). Décision produit d'abord.
- **#23558** — la symétrie de l'annulation de l'initiateur APRÈS le décroché, suivi du
  cycle 263.
- **#7457** — les branches orphelines, apparenté au cycle 265 : le relevé survit
  désormais à l'une d'elles, mais il ne peut toujours rien prouver à son sujet.
