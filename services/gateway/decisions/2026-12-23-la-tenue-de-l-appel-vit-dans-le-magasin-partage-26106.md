## 2026-12-23 : La tenue de l'appel vit dans le magasin partagé (#26106)

**Décision.** La désignation de #25742 quitte la `Map` du processus pour `CacheStore` : clé `call:device-holder:{callId}:{userId}`, posée par `SET NX` (`setnxStrict`), déplacée par comparaison (`advanceStrict`), expirant après `CALL_BACKGROUND_HEARTBEAT_TIMEOUT_MS`. Le `call:heartbeat` du détenteur la repousse ; `call:end` l'efface. Sans Redis configuré, la mémoire du processus fait foi, comme avant.

**Redis configuré et muet.** Aucune désignation n'est prise en mémoire. La réponse SDP d'un détenteur que ce nœud connaît déjà se relaie ; les autres ne se relaient pas et sont acquittées `success: false` (`SIGNAL_FAILED`), que les clients rejouent. Pas de `call:error`, que les clients publiés lisent comme la fin de l'appel. Une jointure ou un candidat ICE ne sont refusés que sur ce que le nœud sait déjà : refuser sur un doute éjecterait l'appareil légitime.

**Listage en échec à la désignation.** Sans la liste des perdantes, une socket connectée après la désignation (`handshake.issued`) est neuve et n'est jamais refusée ; une socket connectée avant reste perdante 30 s. La comparaison suppose les horloges des nœuds synchronisées.

**Rétrocompatibilité.** Aucun événement ni champ ajouté ou retiré.

**Limites.** Pendant une coupure Redis, un appel neuf ne se décroche pas tant que Redis ne répond pas. Le reste de la signalisation n'est pas encore multi-nœud : `resolveTargetSockets` et `evictStaleSameUserSockets` lisent la table socket → compte du seul processus.
