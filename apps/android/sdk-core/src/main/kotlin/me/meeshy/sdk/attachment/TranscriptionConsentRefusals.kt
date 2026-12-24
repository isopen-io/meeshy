package me.meeshy.sdk.attachment

import kotlinx.coroutines.flow.StateFlow

/** La pièce dont la transcription a été refusée faute d'accord sur le traitement de la voix. */
data class TranscriptionConsentRefusal(val messageId: String, val attachmentId: String)

/**
 * Les refus de transcription faute d'accord (#26306, #16420) : l'écran ouvre l'invite, puis la demande repart UNE fois
 * ([resume]) — un second refus est un échec ordinaire, jamais une nouvelle invite.
 */
interface TranscriptionConsentRefusals {
    val refusal: StateFlow<TranscriptionConsentRefusal?>

    suspend fun resume(refusal: TranscriptionConsentRefusal)

    fun dismiss()
}
