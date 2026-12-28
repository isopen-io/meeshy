package me.meeshy.app.chat

import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.isAudio
import me.meeshy.sdk.model.translation.DeviceTranslationEligibility
import me.meeshy.sdk.translation.TranslationEngineDecision
import me.meeshy.sdk.translation.TranslationSheetLaw

/** Ce que la feuille dit d'un message : qui le traduira, et s'il reste un vocal à transcrire. Lois pures. */
internal object ChatTranslationSheet {

    /** « Rien n'est envoyé » n'est promis que pour un message que le serveur ne lit pas. */
    fun engine(message: ApiMessage, access: ChatTranslationAccess, interfaceLanguage: String, isOnline: Boolean): TranslationEngineDecision {
        val serverReads = access.serverReads(message)
        if (serverReads && !access.mayTranslate(message, interfaceLanguage)) return TranslationEngineDecision.Available
        val hasDevice = !serverReads && access.deviceTargets.values.any { it.isNotEmpty() } && message.content.isNotBlank()
        return TranslationEngineDecision.resolve(
            TranslationEngineDecision.Input(
                available = false,
                automatic = false,
                encryptionMode = if (serverReads) null else "e2ee",
                isProtected = !DeviceTranslationEligibility.isUnprotected(message),
                isDeleted = message.deletedAt != null,
                device = if (hasDevice) TranslationEngineDecision.DeviceCapability.READY else TranslationEngineDecision.DeviceCapability.UNSUPPORTED,
                isOnline = isOnline,
            ),
        )
    }

    /**
     * Qui traduirait la suite de cette conversation (#26427) : Meeshy quand le serveur la lit, sinon l'appareil s'il sait.
     * Le message touché est peut-être déjà traduit : la réponse de l'appareil se lit alors sur un voisin qui ne l'est pas.
     */
    fun conversationEngine(
        message: ApiMessage,
        loaded: List<ApiMessage>,
        access: ChatTranslationAccess,
        interfaceLanguage: String,
        isOnline: Boolean,
    ): TranslationEngineDecision {
        val serverReads = access.serverReads(message)
        val deviceTranslates = !serverReads &&
            (listOf(message) + loaded.takeLast(NEIGHBOURS)).any { access.deviceTranslates(it, interfaceLanguage) }
        return TranslationEngineDecision.resolve(
            TranslationEngineDecision.Input(
                available = false,
                automatic = true,
                encryptionMode = if (serverReads) null else "e2ee",
                isProtected = false,
                isDeleted = false,
                device = if (deviceTranslates) TranslationEngineDecision.DeviceCapability.READY else TranslationEngineDecision.DeviceCapability.UNSUPPORTED,
                isOnline = isOnline,
            ),
        )
    }

    private const val NEIGHBOURS = 50

    fun transcript(message: ApiMessage, serverReads: Boolean): TranslationSheetLaw.Transcript {
        val voices = message.attachments.filter { it.isAudio }
        return when {
            voices.isEmpty() -> TranslationSheetLaw.Transcript.NONE
            serverReads && voices.any { it.transcription == null } -> TranslationSheetLaw.Transcript.ABSENT
            else -> TranslationSheetLaw.Transcript.READY
        }
    }
}
