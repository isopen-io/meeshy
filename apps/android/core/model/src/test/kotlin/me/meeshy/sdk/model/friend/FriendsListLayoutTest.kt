package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

/**
 * La liste de mes amis telle qu'elle se pose (vue Amis v3, L4 et M1, #22741) : le filtre retient, le tri range, les
 * en-têtes ne se posent que si la section Amis est seule, l'index des lettres que sous l'alphabet, et une recherche
 * garde son ordre.
 */
class FriendsListLayoutTest {
    private data class Friend(val name: String, val circle: RelationLevel? = null, val online: Boolean = false, val streak: Int? = null)

    private fun facts(friend: Friend) =
        FriendsOrderFacts(name = friend.name, streakDays = friend.streak, circle = friend.circle, online = friend.online)

    private fun layout(
        friends: List<Friend>,
        choice: FriendsOrderChoice = FriendsOrderChoice.Standard,
        filter: FriendsFilter = FriendsFilter.All,
        headed: Boolean = true,
        isSearching: Boolean = false,
        leading: Int = 1,
    ) = FriendsListLayout.of(friends, choice, filter, headed, isSearching, leading, Locale.FRENCH, ::facts)

    private val few = listOf(Friend("Zoé"), Friend("Ali", RelationLevel.BLOOD, online = true, streak = 3), Friend("Bob", RelationLevel.FRIEND))

    @Test
    fun `sous l'alphabet, section seule, les lettres font les en-tetes et disent leur place`() {
        val result = layout(few)

        assertThat(result.friends.map { it.name }).containsExactly("Ali", "Bob", "Zoé").inOrder()
        assertThat(result.groups.map { it.header }).containsExactly(
            FriendsOrderHeader.Letter("A"), FriendsOrderHeader.Letter("B"), FriendsOrderHeader.Letter("Z"),
        ).inOrder()
        assertThat(result.headers).containsExactly("A", 1, "B", 3, "Z", 5)
        assertThat(result.filled).containsExactly("A", "B", "Z").inOrder()
        assertThat(result.showsRail).isFalse()
    }

    @Test
    fun `l'index des lettres se pose sur une longue liste, et garde l'ordre du rail meme inverse`() {
        val many = ('A'..'N').map { Friend("$it") }

        val natural = layout(many)
        val reversed = layout(many, FriendsOrderChoice(FriendsOrderKey.ALPHABET, reversed = true))

        assertThat(natural.showsRail).isTrue()
        assertThat(reversed.showsRail).isTrue()
        assertThat(reversed.friends.first().name).isEqualTo("N")
        assertThat(reversed.filled).isEqualTo(natural.filled)
        assertThat(reversed.headers["N"]).isEqualTo(1)
    }

    @Test
    fun `sous le cercle, un en-tete par cercle et aucun index`() {
        val many = ('A'..'N').map { Friend("$it", if (it < 'C') RelationLevel.BLOOD else RelationLevel.FRIEND) }

        val result = layout(many, FriendsOrderChoice(FriendsOrderKey.CIRCLE))

        assertThat(result.groups.map { it.header }).containsExactly(
            FriendsOrderHeader.Circle(RelationLevel.BLOOD), FriendsOrderHeader.Circle(RelationLevel.FRIEND),
        ).inOrder()
        assertThat(result.showsRail).isFalse()
        assertThat(result.headers).isEmpty()
    }

    @Test
    fun `sous un autre tri, aucun en-tete`() {
        val result = layout(few, FriendsOrderChoice(FriendsOrderKey.STREAK))

        assertThat(result.groups).hasSize(1)
        assertThat(result.groups.single().header).isNull()
        assertThat(result.friends.first().name).isEqualTo("Ali")
        assertThat(result.showsRail).isFalse()
    }

    @Test
    fun `avec d'autres sections a l'ecran, le tri range sans en-tete`() {
        val result = layout(few, headed = false)

        assertThat(result.friends.map { it.name }).containsExactly("Ali", "Bob", "Zoé").inOrder()
        assertThat(result.groups.single().header).isNull()
        assertThat(result.showsRail).isFalse()
    }

    @Test
    fun `le filtre retient, le tri range`() {
        val result = layout(few + Friend("Abel", RelationLevel.BLOOD), filter = FriendsFilter.Circle(RelationLevel.BLOOD))
        val online = layout(few, filter = FriendsFilter.Online)

        assertThat(result.friends.map { it.name }).containsExactly("Abel", "Ali").inOrder()
        assertThat(online.friends.map { it.name }).containsExactly("Ali")
    }

    @Test
    fun `pendant une recherche, l'ordre de la recherche reste`() {
        val result = layout(few, FriendsOrderChoice(FriendsOrderKey.STREAK), FriendsFilter.Online, isSearching = true)

        assertThat(result.friends).isEqualTo(few)
        assertThat(result.groups.single().header).isNull()
        assertThat(result.showsRail).isFalse()
    }

    @Test
    fun `sans ami retenu, rien ne se pose`() {
        val result = layout(emptyList())

        assertThat(result.friends).isEmpty()
        assertThat(result.groups).isEmpty()
        assertThat(result.showsRail).isFalse()
    }
}
