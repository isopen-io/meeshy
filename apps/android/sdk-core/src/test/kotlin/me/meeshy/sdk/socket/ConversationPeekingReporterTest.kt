package me.meeshy.sdk.socket

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ConversationPeekingReporterTest {

    private val emitted = mutableListOf<String>()
    private var online = true
    private val socket: SocketManager = mockk(relaxed = true) {
        every { isConnected } answers { online }
        every { emit(any<String>(), any<JSONObject>()) } answers {
            emitted += "${firstArg<String>()} ${secondArg<JSONObject>().getString("conversationId")}"
        }
    }
    private val reporter = ConversationPeekingReporter(socket)

    @Test
    fun `l'apercu dit son debut et sa fin, jamais viewing`() {
        reporter.previewShown("c1")
        reporter.previewHidden("c1")

        assertThat(emitted).containsExactly("peeking:start c1", "peeking:stop c1").inOrder()
        assertThat(reporter.announced.value).isNull()
    }

    @Test
    fun `l'arriere-plan arrete, le retour reannonce`() {
        reporter.previewShown("c1")
        reporter.setForeground(false)
        reporter.setForeground(true)

        assertThat(emitted).containsExactly("peeking:start c1", "peeking:stop c1", "peeking:start c1").inOrder()
    }

    @Test
    fun `hors ligne rien ne part, la reconnexion annonce l'apercu encore affiche`() {
        online = false
        reporter.previewShown("c1")
        assertThat(emitted).isEmpty()

        online = true
        reporter.renew()
        assertThat(emitted).containsExactly("peeking:start c1")
    }

    @Test
    fun `entrer dans la conversation arrete l'epiage, et plus rien ne le renouvelle`() {
        reporter.previewShown("c1")
        reporter.conversationEntered("c1")
        reporter.renew()
        reporter.previewHidden("c1")

        assertThat(emitted).containsExactly("peeking:start c1", "peeking:stop c1").inOrder()
    }
}
