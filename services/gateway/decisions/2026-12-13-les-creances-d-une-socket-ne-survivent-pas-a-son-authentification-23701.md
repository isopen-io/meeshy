## Les créances d'une socket ne survivent pas à son authentification (#23701)

**SQUELETTE — en cours d'instruction.** Lot pris le 2026-12-13, cycle 288 de la
routine d'amélioration continue du temps réel, suite du cycle 286 (#23700) qui a
nommé ce suivi.

### Le fait

`@socket.io/redis-adapter` répond à `FETCH_SOCKETS` en sérialisant le `handshake`
complet de chaque socket de la room, moins le seul `sessionStore`. `handshake.auth`
est exactement où vivent les créances. Chaque `fetchSockets()` inter-nœuds publie
donc, sur le canal pub/sub Redis, le JWT et le jeton de session de chaque socket
de la room lue.

### La direction

La passerelle ne contrôle pas ce que l'adaptateur publie. Elle contrôle ce que le
`handshake` CONTIENT au moment où il est lu. Les créances n'ont de raison d'être
dans le handshake que pendant l'authentification : après, elles ne sont plus lues.

À instruire dans ce lot, et à écrire ici :
- le site unique du retrait, et le moment où il s'applique ;
- ce qui RESTE dans `handshake.auth`, et pourquoi (les capacités que
  `callRoomRecipients` y lit sur un résultat de `fetchSockets`) ;
- le témoin qui dit ce que la grappe publie.
