package me.meeshy.sdk.model.chat

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class GroupFlagTeleportTest {

    @Test
    fun `la traduction du dernier message deplace les drapeaux de la suite`() {
        val moves = GroupFlagTeleport.moves(
            previousRows = setOf("a", "b"),
            rows = listOf("b", "a"),
            previousCarriers = setOf("a"),
            carriers = setOf("b"),
            arrival = null,
        )
        assertThat(moves).isTrue()
    }

    @Test
    fun `un message qui arrive deja traduit emporte les drapeaux de la suite`() {
        val moves = GroupFlagTeleport.moves(
            previousRows = setOf("a"),
            rows = listOf("b", "a"),
            previousCarriers = setOf("a"),
            carriers = setOf("b"),
            arrival = "b",
        )
        assertThat(moves).isTrue()
    }

    @Test
    fun `des porteurs inchanges ne teleportent rien`() {
        val moves = GroupFlagTeleport.moves(
            previousRows = setOf("a", "b"),
            rows = listOf("b", "a"),
            previousCarriers = setOf("a"),
            carriers = setOf("a"),
            arrival = null,
        )
        assertThat(moves).isFalse()
    }

    @Test
    fun `une page d'historique qui apporte ses porteurs ne teleporte rien`() {
        val moves = GroupFlagTeleport.moves(
            previousRows = setOf("c", "b"),
            rows = listOf("c", "b", "a"),
            previousCarriers = setOf("c"),
            carriers = setOf("c", "a"),
            arrival = null,
        )
        assertThat(moves).isFalse()
    }

    @Test
    fun `un porteur retire du fil ne teleporte rien`() {
        val moves = GroupFlagTeleport.moves(
            previousRows = setOf("a", "b"),
            rows = listOf("a"),
            previousCarriers = setOf("b"),
            carriers = emptySet(),
            arrival = null,
        )
        assertThat(moves).isFalse()
    }

    @Test
    fun `une rangee qui se retire pendant que les drapeaux changent laisse la liste faire`() {
        val moves = GroupFlagTeleport.moves(
            previousRows = setOf("a", "b", "c"),
            rows = listOf("b", "a"),
            previousCarriers = setOf("c"),
            carriers = setOf("b"),
            arrival = null,
        )
        assertThat(moves).isFalse()
    }

    @Test
    fun `un premier porteur qui parait sur une rangee deja la se joue aussi`() {
        val moves = GroupFlagTeleport.moves(
            previousRows = setOf("a"),
            rows = listOf("a"),
            previousCarriers = emptySet(),
            carriers = setOf("a"),
            arrival = null,
        )
        assertThat(moves).isTrue()
    }
}
