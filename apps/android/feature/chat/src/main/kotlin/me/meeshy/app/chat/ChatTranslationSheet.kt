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

    fun transcript(message: ApiMessage, serverReads: Boolean): TranslationSheetLaw.Transcript {
        val voices = message.attachments.filter { it.isAudio }
        return when {
            voices.isEmpty() -> TranslationSheetLaw.Transcript.NONE
            serverReads && voices.any { it.transcription == null } -> TranslationSheetLaw.Transcript.ABSENT
            else -> TranslationSheetLaw.Transcript.READY
        }
    }
}
