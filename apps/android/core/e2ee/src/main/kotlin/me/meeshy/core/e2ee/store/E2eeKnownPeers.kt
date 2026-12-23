package me.meeshy.core.e2ee.store

/**
 * **LES CONTACTS QUE CET APPAREIL A CONNUS CHIFFRÉS, PAR COMPTE, HORS DU COFFRE** (#20181) — miroir de
 * `E2EEKnownPeersProviding` (iOS) et de `peer-device-reach.ts` (web).
 *
 * Modèle de menace : serveur compromis. L'envoi à un contact sans appareil chiffré se redirige seul vers le tête-à-tête
 * lisible ; un serveur qui CACHE les appareils d'un contact connu obtiendrait donc le clair. Le coffre sait qui a été
 * connu, mais `E2eeDeviceRegistrar.reset()` le vide sur deux réponses que le serveur choisit (`E2EE_DEVICE_NOT_BOUND`,
 * puis `E2EE_IDENTITY_REVOKED`) : ce registre vit À PART et survit à cet effacement.
 *
 * Il ne s'oublie jamais : il ne sait que FERMER (un refus et un geste, au lieu d'une redirection automatique). Il ne tient
 * que des identifiants de comptes. L'implémentation durable vit dans `:sdk-core`.
 */
public interface E2eeKnownPeers {
    /** [peerUserId] a été connu chiffré par [accountUserId]. Durable au retour ; sans effet s'il l'était déjà. */
    public fun remember(accountUserId: String, peerUserId: String)

    public fun knows(accountUserId: String, peerUserId: String): Boolean
}
