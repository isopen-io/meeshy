package me.meeshy.sdk.translation

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
enum class TranslationEngine(val wire: String) {
    @SerialName("device") DEVICE("device"),
    @SerialName("meeshy") MEESHY("meeshy");

    companion object {
        fun of(raw: String?): TranslationEngine? = entries.firstOrNull { it.wire == raw }
    }
}

/**
 * La loi du moteur : qui traduit, et ce qu'on a le droit d'envoyer (#26311).
 *
 * Miroir de `packages/shared/utils/translation-engine.ts`, qui fait foi ; vecteurs
 * `fixtures/reading-modes/translation-engine.vectors.json`. Déjà disponible, puis
 * l'appareil, puis Meeshy. Un contenu protégé ou chiffré de bout en bout ne part JAMAIS au
 * serveur ; un mode de chiffrement inconnu se lit comme le bout en bout.
 */
sealed interface TranslationEngineDecision {
    data object Available : TranslationEngineDecision
    data class Device(val asksDownload: Boolean, val keepsResult: Boolean) : TranslationEngineDecision
    data object Meeshy : TranslationEngineDecision
    data class None(val reason: Refusal) : TranslationEngineDecision

    enum class Refusal(val wire: String) { DELETED("deleted"), PROTECTED("protected"), ENCRYPTED("encrypted"), OFFLINE("offline") }

    enum class DeviceCapability(val wire: String) { READY("ready"), DOWNLOAD("download"), DECLINED("declined"), UNSUPPORTED("unsupported") }

    data class Input(
        val available: Boolean,
        /** Le mode automatique ne demande jamais un téléchargement ; un geste, oui. */
        val automatic: Boolean,
        val encryptionMode: String?,
        val isProtected: Boolean,
        val isDeleted: Boolean,
        val device: DeviceCapability,
        val isOnline: Boolean,
    )

    /** Un moteur peut-il recevoir une nouvelle demande ? */
    val mayRequest: Boolean get() = this is Device || this is Meeshy

    companion object {
        private val SERVER_READABLE_MODES = setOf("", "none", "server", "hybrid")

        fun serverMayRead(encryptionMode: String?): Boolean = encryptionMode.orEmpty().trim().lowercase() in SERVER_READABLE_MODES

        fun resolve(input: Input): TranslationEngineDecision {
            if (input.isDeleted) return None(Refusal.DELETED)
            if (input.available) return Available

            val serverReads = serverMayRead(input.encryptionMode)
            val mayLeaveDevice = serverReads && !input.isProtected
            val downloads = input.device == DeviceCapability.DOWNLOAD && !input.automatic && input.isOnline
            return when {
                input.device == DeviceCapability.READY || downloads ->
                    Device(asksDownload = input.device == DeviceCapability.DOWNLOAD, keepsResult = mayLeaveDevice)
                !mayLeaveDevice -> None(if (serverReads) Refusal.PROTECTED else Refusal.ENCRYPTED)
                input.isOnline -> Meeshy
                else -> None(Refusal.OFFLINE)
            }
        }
    }
}

/** La ligne de confidentialité : une seule, celle du moteur qui servira. */
enum class TranslationPrivacyNote(val wire: String) {
    ON_DEVICE("on-device"), MEESHY_SERVER("meeshy-server");

    companion object {
        fun of(engine: TranslationEngine): TranslationPrivacyNote = if (engine == TranslationEngine.DEVICE) ON_DEVICE else MEESHY_SERVER
    }
}
