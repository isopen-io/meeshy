package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.presence.PeekingChange
import me.meeshy.sdk.model.presence.PeekingEvent
import me.meeshy.sdk.model.presence.PeekingSnapshot
import org.junit.Test

class SocketEventsPeekingTest {

    private val change = """{"userId":"u1","conversationId":"c1"}"""

    @Test
    fun `la famille peeking se decode, champ inconnu ignore`() {
        assertThat(SocketEventsPeeking.decode("peeking:start", """{"userId":"u1","conversationId":"c1","x":1}"""))
            .isEqualTo(PeekingEvent.Started(PeekingChange("u1", "c1")))
        assertThat(SocketEventsPeeking.decode("peeking:stop", change)).isEqualTo(PeekingEvent.Stopped(PeekingChange("u1", "c1")))
        assertThat(SocketEventsPeeking.decode("peeking:snapshot", """{"conversationId":"c1","userIds":["u1","u2"]}"""))
            .isEqualTo(PeekingEvent.Snapshot(PeekingSnapshot("c1", listOf("u1", "u2"))))
    }

    @Test
    fun `viewing dit qui a ouvert la conversation, son activite ne dit rien de l'epiage`() {
        assertThat(SocketEventsPeeking.decode("viewing:start", change)).isEqualTo(PeekingEvent.Opened("c1", setOf("u1")))
        assertThat(SocketEventsPeeking.decode("viewing:stop", change)).isEqualTo(PeekingEvent.Closed("c1", "u1"))
        assertThat(SocketEventsPeeking.decode("viewing:snapshot", """{"conversationId":"c1","userIds":["u1"]}"""))
            .isEqualTo(PeekingEvent.OpenedSnapshot("c1", setOf("u1")))
        assertThat(SocketEventsPeeking.decode("viewing:activity", change)).isNull()
    }

    @Test
    fun `une charge illisible ou un autre evenement ne fabrique rien`() {
        assertThat(SocketEventsPeeking.decode("peeking:start", """{"nope":1}""")).isNull()
        assertThat(SocketEventsPeeking.decode("message:new", change)).isNull()
    }
}
