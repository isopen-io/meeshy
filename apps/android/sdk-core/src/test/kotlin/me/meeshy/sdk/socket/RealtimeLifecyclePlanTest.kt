package me.meeshy.sdk.socket

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class RealtimeLifecyclePlanTest {

    @Test
    fun `signing in attaches then connects, in that order`() {
        val commands = RealtimeLifecyclePlan.commandsFor(wasAuthenticated = false, isAuthenticated = true)

        assertThat(commands)
            .containsExactly(RealtimeCommand.Attach, RealtimeCommand.Connect)
            .inOrder()
    }

    @Test
    fun `signing out disconnects`() {
        val commands = RealtimeLifecyclePlan.commandsFor(wasAuthenticated = true, isAuthenticated = false)

        assertThat(commands).containsExactly(RealtimeCommand.Disconnect)
    }

    @Test
    fun `staying signed in does nothing`() {
        val commands = RealtimeLifecyclePlan.commandsFor(wasAuthenticated = true, isAuthenticated = true)

        assertThat(commands).isEmpty()
    }

    @Test
    fun `staying signed out does nothing`() {
        val commands = RealtimeLifecyclePlan.commandsFor(wasAuthenticated = false, isAuthenticated = false)

        assertThat(commands).isEmpty()
    }

    @Test
    fun `connect never precedes attach on sign-in`() {
        val commands = RealtimeLifecyclePlan.commandsFor(wasAuthenticated = false, isAuthenticated = true)

        assertThat(commands.indexOf(RealtimeCommand.Attach))
            .isLessThan(commands.indexOf(RealtimeCommand.Connect))
    }
}
