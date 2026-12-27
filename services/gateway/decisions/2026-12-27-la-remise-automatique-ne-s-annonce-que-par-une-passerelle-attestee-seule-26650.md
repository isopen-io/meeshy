## La remise automatique ne s'annonce que par une passerelle attestée seule (#26650)

**Contexte.** À la réception d'un message, la passerelle marque déjà « remis » les destinataires connectés, et chaque client renvoyait en plus son propre accusé. Pour qu'il s'en dispense, il doit savoir que la passerelle tient la promesse, et une passerelle plus ancienne ou à plusieurs exemplaires ne la tient pas.

**Décision.**
- `authenticated` porte `capabilities: ['auto-delivery']` (`SERVER_CAPABILITIES`, `@meeshy/shared`). Le jeton promet que tout `message:new` d'une personne livré par la socket est marqué remis, ou l'est déjà.
- **Il ne s'annonce que par une instance attestée unique** (`gatewayInstanceCensus.ts`). La remise automatique lit une table de connexions locale au processus : à deux passerelles, le destinataire servi par l'autre n'y figure pas. Sans attestation (Redis muet, recensement en cours, seconde instance), le champ est absent et le client envoie son accusé.
- Les avis système adressés à quelques personnes ne sont pas marqués automatiquement : le client garde son accusé pour `messageType: 'system'`.
- **Une remise que la base refuse se reprend ici** (`RECEIPT_RETRY_DELAYS_MS`, trois fois en 26 secondes), pour la seule personne manquée : son client ne rattrape plus. Au-delà, la perte est journalisée et la lecture du fil la répare.
- Une ligne de membre remise à quelques personnes seulement (`noticeDelivery().deliverTo`) est accusée au même endroit, pour elles seules.
- Une liste de jetons plutôt qu'un numéro de version : un jeton inconnu s'ignore, un jeton absent rend le chemin d'avant.

**Limites.** Si une seconde instance démarre après l'annonce, les sockets déjà ouvertes gardent le jeton jusqu'à leur prochaine authentification. Aucune correction de plus : l'instance qui envoie ne connaît pas ces sockets, donc elle met le message dans la file hors ligne, et la file rejouée à la reconnexion écrit la remise (`drainDeliveryReceipt.ts`). Le « remis » attend au plus la fin du chevauchement, que le déploiement d'aujourd'hui n'a pas (un seul conteneur nommé `meeshy-gateway`, arrêté avant que le suivant démarre). Après un arrêt brutal, le recensement met 30 à 40 secondes à redevenir affirmatif : les sockets revenues entre-temps gardent leur accusé.

**Écarté.** Annoncer le jeton d'après la configuration (`GATEWAY_INSTANCES`) seule : le recensement constate, la configuration suppose. Rendre la remise automatique juste à plusieurs instances : elle demanderait une présence partagée sur le chemin de chaque message, pour un déploiement qui n'a qu'une passerelle.

**Compatibilité.** Champ absent : le client garde son accusé. Un client plus ancien ignore le champ et son accusé reste accepté.
