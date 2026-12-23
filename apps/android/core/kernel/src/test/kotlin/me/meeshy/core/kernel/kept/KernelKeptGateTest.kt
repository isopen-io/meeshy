package me.meeshy.core.kernel.kept

import com.google.common.truth.Truth.assertWithMessage
import org.junit.Test

class KernelKeptGateTest {
    private val plain = KernelKeptFacts(
        messageType = "text", messageSource = "user", isDeleted = false, hasExpired = false, hasAccess = true, isEphemeral = false,
        isViewOnce = false, isBlurred = false, hasProtectedPiece = false, hasLivePlace = false, isSent = true, isDecrypted = true,
    )

    @Test
    fun `seul un message d'une personne, envoye, lisible et sans protection se garde`() {
        val cases = listOf(
            plain to null,
            plain.copy(messageSource = "agent") to null,
            plain.copy(messageType = "poll") to null,
            plain.copy(isDeleted = true) to KernelKeptRefusal.GONE,
            plain.copy(hasExpired = true) to KernelKeptRefusal.GONE,
            plain.copy(hasAccess = false) to KernelKeptRefusal.GONE,
            plain.copy(isEphemeral = true) to KernelKeptRefusal.PROTECTED,
            plain.copy(isViewOnce = true) to KernelKeptRefusal.PROTECTED,
            plain.copy(isBlurred = true) to KernelKeptRefusal.PROTECTED,
            plain.copy(hasProtectedPiece = true) to KernelKeptRefusal.PROTECTED,
            plain.copy(messageType = "location", hasLivePlace = true) to KernelKeptRefusal.LIVE_PLACE,
            plain.copy(messageType = "system") to KernelKeptRefusal.NOT_A_PERSON,
            plain.copy(messageSource = "ads") to KernelKeptRefusal.NOT_A_PERSON,
            plain.copy(messageSource = "inconnue") to KernelKeptRefusal.NOT_A_PERSON,
            plain.copy(isSent = false) to KernelKeptRefusal.NOT_SENT,
            plain.copy(isDecrypted = false) to KernelKeptRefusal.UNDECRYPTED,
            plain.copy(messageType = "hologram") to KernelKeptRefusal.UNKNOWN_TYPE,
        )
        cases.forEach { (facts, expected) -> assertWithMessage(facts.toString()).that(KernelKeptGate.refusal(facts)).isEqualTo(expected) }
    }
}
