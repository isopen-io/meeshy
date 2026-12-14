## 2026-12-12 : le troisième écrivain terminal tient la PAIRE, et sa converse n'est PAS exigée

**Issue** : #23570 · **Suivi de** : #23559 (cycle 264) ·
**Milestone** : « Un appel vidéo tient en qualité et en énergie, passe derrière tout
pare-feu, et dit sa qualité »

### Contexte

#23559 a posé « un manque est une PAIRE, et elle ne se scinde pas » sur `endCall` et
`leaveCall`, et a laissé de côté le TROISIÈME écrivain terminal,
`forceEndOrphanedCallSession`. Il gardait l'ancienne règle — normaliser la raison
seulement quand elle valait `completed` — donc pré-réponse avec une raison ANNONCÉE il
gravait `missed` / `connectionLost`.

Les deux moitiés partent alors chacune de son côté :

| lecteur | moitié lue | effet |
|---|---|---|
| `handleMissedCall` (`CallEventsHandler` :1096, :1312) | STATUT `missed` | notifie « appel manqué » |
| `sendCallCancellationPushes` (:456) | RAISON `connectionLost` | n'éteint PAS la sonnerie fantôme |

L'appelé recevait donc sa notification « appel manqué » **pendant que son téléphone
continuait de sonner**, jusqu'à son propre délai client. Et ce n'était pas
hypothétique : `CallEventsHandler` :1071 appelle ce site avec
`CallEndReason.connectionLost` **codé en dur** sur le chemin de récupération d'erreur de
déconnexion ; :1285 l'appelle avec `resolveEndReason(reason)`, donc une raison CLIENT
brute.

### La décision

**Le troisième écrivain emploie la loi partagée** (`preAnswerEndOutcome`), comme ses deux
frères. Un `rejected` explicite y prend le statut `rejected`, de sorte que la paire tienne
dans les deux formes. Aucune preuve de décroché n'est interrogée : ce site force la fin
d'une session ORPHELINE, il n'a aucun émetteur dont la ligne prouverait quoi que ce soit.

Les deux appelants diffusent `call:ended` INCONDITIONNELLEMENT (vérifié), donc aucun
statut n'y fait taire la diffusion — contrairement aux trois gardes littérales
`'ended' || 'missed'` qui bornent `leaveCall` (#23559).

**`CallCleanupService` n'est PAS une jumelle**, et c'est mesuré : ses quatre écritures
terminales passent des paires explicites et cohérentes, chacune bornée aux statuts qui la
rendent juste (`missed`/`missed` au palier pré-réponse ; `ended`/`garbageCollected` et
`ended`/`heartbeatTimeout` aux paliers post-réponse). Le lot est d'UN site.

### La direction qui porte le dommage, et pourquoi la CONVERSE n'est pas exigée

L'invariant est gelé par un témoin, et il est **orienté** :

> **Un statut de manque implique une raison de manque.**

Ainsi `handleMissedCall` ne peut pas partir sans que `sendCallCancellationPushes` parte
aussi. **La converse n'est pas exigée, et le premier jet du témoin l'exigeait à tort** :
il a rendu dix-sept entrées « incohérentes », toutes de la même forme — `ended` portant
une raison de manque, c'est-à-dire un client qui déclare `reason: 'missed'` ou
`'rejected'` sur un appel DÉCROCHÉ. Aucune n'est nuisible : la poussée d'annulation ne va
qu'à ceux qui n'ont JAMAIS rejoint, donc éteindre leur sonnerie quand l'appel se termine
est juste, et `handleMissedCall`, gaté sur le statut, se tait comme il doit. Normaliser
le statut en `missed` pour « refermer » la paire déclencherait au contraire une
notification « appel manqué » pour un appel qui a bien eu lieu — **un défaut pire que
celui qu'on corrige.**

> **Un invariant de cohérence n'est pas forcément symétrique, et c'est la mesure qui dit
> dans quel sens il va.** Un prédicat écrit « par symétrie » condamne des états sains et
> envoie les réparer.

### Ce que ce lot NE fait pas, et pourquoi c'est devenu inutile

L'issue proposait d'ancrer `sendCallCancellationPushes` sur le STATUT au lieu de la
RAISON. **Une fois la paire tenue par les trois écrivains, les deux ancrages sont
équivalents** — et le changement coûterait de faire voyager le statut jusqu'à
`broadcastCallEnded` à travers ses huit sites d'appel, pour aucun gain de comportement.
C'est le témoin d'invariant qui rend ce changement inutile, et qui le gardera tel.

### Rétrocompatibilité

Aucune charge nouvelle. `missed` / `missed` et `rejected` / `rejected` sont des paires que
ces mêmes chemins servent déjà, et que les trois clients rendent depuis l'origine.
