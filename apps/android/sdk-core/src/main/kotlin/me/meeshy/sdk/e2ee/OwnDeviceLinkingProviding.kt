package me.meeshy.sdk.e2ee

/** Un de mes appareils, à SA génération : une place reprise par une réinstallation n'hérite de rien (#12543). */
public data class OwnDeviceGeneration(val deviceId: Int, val registrationId: Int)

/** Le code que CE téléphone montre à un de mes appareils : [qrPayload] se lit, [digits] se regarde seulement. */
public data class OwnDevicePairingCode(val deviceId: Int, val digits: String, val qrPayload: String) {
    /** Les 60 chiffres en 12 groupes de 5, comme Signal et l'app iOS les montrent. */
    val groups: List<String> get() = digits.filter(Char::isDigit).chunked(GROUP)

    private companion object {
        const val GROUP = 5
    }
}

/**
 * L'appareil qu'un QR lu désigne. Il ne vaut que rendu par [OwnDeviceLinkingProviding.candidate] : une autre instance est
 * refusée par [OwnDeviceLinkingProviding.approve].
 */
public interface OwnDeviceCandidate {
    public val deviceId: Int
    public val registrationId: Int
}

/**
 * Approuver MES autres appareils (#14617, spec E2EE § 3.5), comme l'app iOS : ce téléphone lit le QR d'un autre, l'utilisateur
 * confirme, et seulement alors la clé s'épingle ; l'autre fait de même en retour. Chaque appel vaut pour le compte de la
 * session ouverte, et un échec dit seulement que rien n'a changé.
 */
public interface OwnDeviceLinkingProviding {
    /** Mes autres appareils que CE téléphone a approuvés, à leur génération courante. */
    public suspend fun approved(): Result<Set<OwnDeviceGeneration>>

    public suspend fun pairingCode(deviceId: Int): Result<OwnDevicePairingCode>

    /** L'appareil que ce texte désigne ; un succès à `null` dit que ce code n'est celui d'aucun de mes appareils. */
    public suspend fun candidate(qrPayload: String): Result<OwnDeviceCandidate?>

    /** Épingle la clé du candidat, puis relit les messages que cet appareil avait envoyés en l'attendant. */
    public suspend fun approve(candidate: OwnDeviceCandidate): Result<Unit>

    public suspend fun revoke(deviceId: Int): Result<Unit>
}
