package me.meeshy.sdk.model.lock

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationProtectionsTest {

    @Test
    fun `without a protected chat only the main pin is settled`() {
        val protections = ConversationProtections()

        assertThat(protections.offersUnlockAll).isFalse()
        assertThat(protections.offersCodeAccess).isFalse()
        assertThat(protections.masterPinRemoval).isEqualTo(MasterPinRemoval.OFFERED)
    }

    @Test
    fun `protected chats keep the main pin and offer to unlock them`() {
        val protections = ConversationProtections(protectedCount = 2, lockCount = 3)

        assertThat(protections.offersUnlockAll).isTrue()
        assertThat(protections.offersCodeAccess).isTrue()
        assertThat(protections.masterPinRemoval).isEqualTo(MasterPinRemoval.KEPT_BY_LOCKS)
    }

    @Test
    fun `chats kept in the Kernel are never hinted at, the removal just does not show`() {
        val protections = ConversationProtections(protectedCount = 0, lockCount = 1)

        assertThat(protections.offersUnlockAll).isFalse()
        assertThat(protections.offersCodeAccess).isFalse()
        assertThat(protections.masterPinRemoval).isEqualTo(MasterPinRemoval.UNAVAILABLE)
    }

    @Test
    fun `a search code already set can still be settled once the last chat is unlocked`() {
        assertThat(ConversationProtections(asksCode = true).offersCodeAccess).isTrue()
    }
}
