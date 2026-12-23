## 2026-12-23 : La tenue de l'appel vit dans le magasin partagé (#26106)

**Décision.** La désignation de #25742 quitte la `Map` du processus pour `CacheStore` : clé `call:device-holder:{callId}:{userId}`, posée par `SET NX` (`setnxStrict`), déplacée par comparaison (`advanceStrict`), expirant après `CALL_BACKGROUND_HEARTBEAT_TIMEOUT_MS`. Le `call:heartbeat` du détenteur la repousse ; la fin diffusée par le gestionnaire (`broadcastCallEnded`, tous ses chemins) l'efface quel que soit le nœud qui l'a posée, les comptes étant relus sur les lignes de l'appel (#26191). Participants illisibles, magasin muet ou fin prononcée par `CallCleanupService` : elle expire seule en 300 s. Sans Redis configuré, la mémoire du processus fait foi, comme avant.

**Redis configuré et muet : repli sur la mémoire du nœud.** Le nœud désigne seul, sur ce qu'il a lu ou décidé, exactement comme avant #26106 : un appel se décroche toujours, et l'appareil perdant que ce nœud connaît reste dehors. Entre deux nœuds, pendant la coupure, c'est de nouveau « last join wins » ; l'adaptateur Socket.IO, qui passe lui aussi par Redis, ne relie alors plus les nœuds de toute façon. Refuser la réponse aurait rendu tout appel neuf impossible à décrocher pendant la coupure, pour un risque qui ne franchit pas la frontière du compte.

**Le chemin chaud ne lit pas Redis.** Un signal (candidat ICE, offre) n'est arbitré qu'au sein de la fenêtre de 30 s et contre la liste des perdantes : quand ce que le nœud sait déjà l'admet, il passe sans lecture. La réponse, la jointure et les signaux d'un appareil perdant interrogent le magasin.

**Une absence de tenue se retient 2 s, pour les candidats ICE seuls (#26191).** Sans cela, un compte qui n'a jamais répondu (groupe) relisait Redis à chaque candidat, avant le relais. Une rafale partage une seule lecture, et la réponse traitée par le nœud invalide l'absence. Prise sur un AUTRE nœud, la désignation ne se voit qu'à l'échéance : les candidats d'un appareil perdant peuvent donc encore partir pendant 2 s au plus. Les offres et `ice-restart`, qui peuvent renégocier la connexion du pair, relisent toujours.

**Listage en échec à la désignation.** Sans la liste des perdantes, une socket connectée après la désignation (`handshake.issued`) est neuve et n'est jamais refusée ; une socket connectée avant reste perdante 30 s. La comparaison suppose les horloges des nœuds synchronisées.

**Rétrocompatibilité.** Aucun événement ni champ ajouté ou retiré ; `call:already-answered` reste le seul message.

**Retour de Redis.** Ce que le magasin n'a pas pris (désignation, déplacement ou liste des perdantes décidés en mémoire) lui est recopié à la première lecture qui le trouve vide ou resté à la valeur remplacée, battement de cœur compris ; si un autre nœud a écrit la sienne entre-temps, c'est elle qui fait foi. Sans cette recopie, la première lecture effaçait la mémoire du nœud et l'appareil perdant entrait.

**Limites.** Le reste de la signalisation n'est pas encore multi-nœud : `resolveTargetSockets` et `evictStaleSameUserSockets` lisent la table socket → compte du seul processus.
