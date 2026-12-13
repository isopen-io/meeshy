## Un blocage coupe le partage de position hébergé par un autre nœud (#23722)

**SQUELETTE — en cours d'instruction.** Cycle 289 de la routine d'amélioration
continue du temps réel, suite du cycle 288 (#23701). Famille du constat C8 de
#21081.

### Le fait

`LiveLocationBlockCut.cutPair` (#16794) fait DEUX choses, et une seule traverse
la grappe : poser l'exclusion dans `blockRelated` de chaque session de la paire
ne touche que le nœud qui sert la route, quand le retrait de l'épingle passe par
`fetchSockets` que l'adaptateur résout partout.

Un partage hébergé par un AUTRE nœud garde donc son filtre d'avant pendant
`BLOCK_SET_REFRESH_MS` — une minute — et `LOCATION_LIVE_UPDATE` plafonne à 120
points par minute : **jusqu'à 120 positions GPS successives servies à un compte
qui vient de bloquer le partageur. Une trajectoire, pas un instant.**

LATENT : N = 1 en production. Mais c'est une propriété de CONFIDENTIALITÉ, et la
charge est la plus sensible de cette famille.

### La direction

Le canal existe (`socketio/liveLocationStopRelay.ts`, #23711), qui STATUE cette
coupure hors de son périmètre avec sa raison : ce qu'elle écrit est un FILTRE,
pas une fin de vie, et la liste de blocage ne voyage pas (#23600).

À instruire dans ce lot, et à écrire ici :
- la QUATRIÈME forme de l'ordre — elle nomme une PAIRE de comptes, et chaque nœud
  en dérive l'effet sur ses propres sessions ; **aucune liste de blocage sur le
  fil**, seulement les deux identifiants que la route connaît déjà ;
- le statut des DEUX mémoires du pas (`recentCuts`, le verdict retenu d'une
  session INCONNUE) : posées sur chaque nœud, ou hors sujet avec leur raison ;
- **c'est le premier effet qui VOUDRA relayer** — le verrou save/restore
  d'`applyLiveLocationStopOrder` a été écrit en nommant ce lot ;
- le doc-comment de `liveLocationCut.ts` cesse d'affirmer « la passerelle est
  mono-instance, donc cette coupure couvre tous les partages ».
