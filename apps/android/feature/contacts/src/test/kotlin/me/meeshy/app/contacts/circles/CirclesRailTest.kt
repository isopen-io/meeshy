package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.rail.RailChoice
import me.meeshy.sdk.model.rail.SectionRail
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLink
import org.junit.Test

class CirclesRailTest {

    private fun link(userId: String, level: RelationLevel) = RelationLink(userId = userId, effectiveLevel = level, grantedByMe = level)

    private fun raise(id: String) = FriendRequest(id = id, senderId = "x", receiverId = "me", status = "pending")

    @Test
    fun `the raises come first, then one section per level from the closest`() {
        val state = CirclesUiState(
            links = listOf(link("a", RelationLevel.FRIEND), link("b", RelationLevel.BLOOD), link("c", RelationLevel.FRIEND)),
            incomingRaises = listOf(raise("r1")),
            outgoingRaises = listOf(raise("r2")),
        )

        val sections = CirclesRail.sections(state)

        assertThat(sections.map { it.key })
            .containsExactly(CirclesRail.RAISES, RelationLevel.BLOOD.wire, RelationLevel.FRIEND.wire).inOrder()
        assertThat(sections.map { it.count }).containsExactly(2, 1, 2).inOrder()
    }

    @Test
    fun `without raises and with two levels the circles pose no rail`() {
        val state = CirclesUiState(links = listOf(link("a", RelationLevel.FRIEND), link("b", RelationLevel.CLOSE)))

        val rail = SectionRail.resolve(CirclesRail.sections(state), RailChoice.All, isSearching = false)

        assertThat(rail.showsRail).isFalse()
    }
}
