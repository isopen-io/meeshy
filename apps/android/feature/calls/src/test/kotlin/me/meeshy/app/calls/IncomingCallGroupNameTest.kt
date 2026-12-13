package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallState
import org.junit.Test

/**
 * #23709 — l'écran entrant d'un appel de groupe nomme qui appelle, puis le groupe où l'appel sonne : « Alice » ·
 * « Design Team ». Sans titre servi, ou pour un tête-à-tête, l'état présenté est exactement celui d'avant.
 */
class IncomingCallGroupNameTest {

    private val ringing = CallState.Ringing(isOutgoing = false)
    private val groupRing = CallConfig(
        peerId = "u-alice",
        peerName = "Alice",
        isVideo = false,
        isOutgoing = false,
        conversationId = "g-1",
        callId = "c-1",
        isGroupConversation = true,
        groupTitle = "Design Team",
    )

    private fun present(config: CallConfig) = CallPresenter.present(ringing, config, CallMedia())

    @Test
    fun `#23709 a group ring names the caller, then the group it rings in`() {
        val state = present(groupRing)

        assertThat(state.peerName).isEqualTo("Alice")
        assertThat(state.groupName).isEqualTo("Design Team")
    }

    @Test
    fun `#23709 the group name is trimmed`() {
        assertThat(present(groupRing.copy(groupTitle = "  Design Team  ")).groupName).isEqualTo("Design Team")
    }

    @Test
    fun `#23709 without a served title, a blank one, or in a one-to-one call, the screen is exactly the one of before`() {
        val before = present(groupRing.copy(groupTitle = null))

        assertThat(before.groupName).isNull()
        assertThat(present(groupRing.copy(groupTitle = " "))).isEqualTo(before)
        assertThat(present(groupRing.copy(isGroupConversation = false)))
            .isEqualTo(present(groupRing.copy(isGroupConversation = false, groupTitle = null)))
        assertThat(present(groupRing.copy(isGroupConversation = false)).groupName).isNull()
    }

    @Test
    fun `#23709 a title that only repeats the caller adds nothing under the name`() {
        assertThat(present(groupRing.copy(groupTitle = "Alice")).groupName).isNull()
    }
}
