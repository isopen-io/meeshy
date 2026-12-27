package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.preview.ConversationActiveCall
import org.junit.Test

class ActiveCallRowLawTest {

    private val quiet = ActiveCallRow(isKnown = true, callId = null)
    private val unknown = ActiveCallRow(isKnown = false, callId = null)
    private fun live(id: String) = ActiveCallRow(isKnown = true, callId = id)

    private fun opening(row: ActiveCallRow, connected: Boolean = true) = ActiveCallRowLaw.onRow(null, row, connected)

    @Test
    fun `une ligne sans appel, socket ouverte, ne demande rien`() {
        assertThat(opening(quiet)).isEqualTo(ActiveCallStep.KEEP)
    }

    @Test
    fun `une ligne qui annonce un appel le fait demander, une fois`() {
        assertThat(opening(live("a"))).isEqualTo(ActiveCallStep.ASK)
        assertThat(ActiveCallRowLaw.onRow(live("a"), live("a"), true)).isEqualTo(ActiveCallStep.KEEP)
        assertThat(ActiveCallRowLaw.onRow(live("a"), live("b"), true)).isEqualTo(ActiveCallStep.ASK)
        assertThat(ActiveCallRowLaw.onRow(quiet, live("a"), true)).isEqualTo(ActiveCallStep.ASK)
    }

    @Test
    fun `un fil sans ligne, ou ouvert socket fermee, demande l'appel`() {
        assertThat(opening(unknown)).isEqualTo(ActiveCallStep.ASK)
        assertThat(opening(quiet, connected = false)).isEqualTo(ActiveCallStep.ASK)
    }

    @Test
    fun `la ligne qui arrive sans appel ne redemande rien`() {
        assertThat(ActiveCallRowLaw.onRow(unknown, quiet, true)).isEqualTo(ActiveCallStep.KEEP)
    }

    @Test
    fun `la fin de l'appel sur la ligne le retire sans requete`() {
        assertThat(ActiveCallRowLaw.onRow(live("a"), quiet, true)).isEqualTo(ActiveCallStep.CLEAR)
    }

    @Test
    fun `une reprise ne demande que socket fermee ou appel connu, jamais a l'ouverture`() {
        fun resume(opening: Boolean, known: Boolean, connected: Boolean) = ActiveCallRowLaw.onResume(opening, known, connected)

        assertThat(resume(opening = true, known = true, connected = false)).isEqualTo(ActiveCallStep.KEEP)
        assertThat(resume(opening = false, known = false, connected = true)).isEqualTo(ActiveCallStep.KEEP)
        assertThat(resume(opening = false, known = false, connected = false)).isEqualTo(ActiveCallStep.ASK)
        assertThat(resume(opening = false, known = true, connected = true)).isEqualTo(ActiveCallStep.ASK)
    }

    @Test
    fun `la ligne se lit de la conversation en cache`() {
        val call = ConversationActiveCall(id = "a", kind = "audio", startedAt = "2026-12-27T00:00:00.000Z")

        assertThat(ActiveCallRow.of(null)).isEqualTo(unknown)
        assertThat(ActiveCallRow.of(ApiConversation(id = "c1"))).isEqualTo(quiet)
        assertThat(ActiveCallRow.of(ApiConversation(id = "c1", activeCall = call))).isEqualTo(live("a"))
        assertThat(ActiveCallRow.of(ApiConversation(id = "c1", activeCall = call.copy(id = " ")))).isEqualTo(quiet)
    }
}
