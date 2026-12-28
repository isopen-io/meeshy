package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.call.ActiveCallIdentity
import me.meeshy.ui.theme.MeeshyPalette
import org.junit.Test

class ConversationRowJoinCallTest {

    private val callLine = RowCallLine(text = "En appel audio", isVideo = false)

    @Test
    fun `a call line on screen offers to join`() {
        assertThat(ConversationRowJoinCall.isVisible(callLine = callLine)).isTrue()
    }

    @Test
    fun `no call line, no chip — a locked, typing or drafting row says no call`() {
        assertThat(ConversationRowJoinCall.isVisible(callLine = null)).isFalse()
    }

    @Test
    fun `the chip stays while the device is not in the call or already in it`() {
        listOf(ActiveCallIdentity.Presence.NotIn, ActiveCallIdentity.Presence.InTheCall).forEach {
            assertThat(ConversationRowJoinCall.isVisible(callLine, presence = it)).isTrue()
        }
    }

    @Test
    fun `no chip while the device rings for this call or has just ended it`() {
        listOf(ActiveCallIdentity.Presence.RingingHere, ActiveCallIdentity.Presence.EndedHere).forEach {
            assertThat(ConversationRowJoinCall.isVisible(callLine, presence = it)).isFalse()
        }
    }

    @Test
    fun `only the device in the call reads the row as being in the call`() {
        assertThat(ConversationRowJoinCall.isInTheCall(ActiveCallIdentity.Presence.InTheCall)).isTrue()
        assertThat(ConversationRowJoinCall.isInTheCall(ActiveCallIdentity.Presence.NotIn)).isFalse()
    }

    @Test
    fun `in the call the chip reads inside in the success green and tells the reader it is in the call`() {
        assertThat(ConversationRowJoinCall.chipLabel(inTheCall = true)).isEqualTo(R.string.row_in_call_chip)
        assertThat(ConversationRowJoinCall.chipDescription(inTheCall = true)).isEqualTo(R.string.row_in_call_a11y)
        assertThat(ConversationRowJoinCall.chipColor(inTheCall = true)).isEqualTo(MeeshyPalette.Success)
    }

    @Test
    fun `outside the call the chip offers to join in the brand primary, as on iOS (#24314)`() {
        assertThat(ConversationRowJoinCall.chipLabel(inTheCall = false)).isEqualTo(R.string.row_join_call)
        assertThat(ConversationRowJoinCall.chipDescription(inTheCall = false)).isEqualTo(R.string.row_join_call_a11y)
        assertThat(ConversationRowJoinCall.chipColor(inTheCall = false)).isEqualTo(MeeshyPalette.Indigo500)
    }
}
