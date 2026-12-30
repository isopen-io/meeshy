package me.meeshy.sdk.model.lock

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #20761 — les codes suivent l'appareil tant qu'un de ses comptes se rouvre sans mot de passe. */
class ConversationLockExitRuleTest {

    @Test
    fun `an account left but kept keeps every code`() {
        assertThat(ConversationLockExitRule.wipesLocks(setOf("a"))).isFalse()
        assertThat(ConversationLockExitRule.wipesLocks(setOf("a", "b"))).isFalse()
    }

    @Test
    fun `the last kept session gone, every code goes`() {
        assertThat(ConversationLockExitRule.wipesLocks(emptySet())).isTrue()
    }

    @Test
    fun `sessions that cannot be counted are not sessions that are gone`() {
        assertThat(ConversationLockExitRule.wipesLocks(null)).isFalse()
    }
}
