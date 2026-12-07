package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

/**
 * Les filtres de la section Amis et la recherche d'une personne (vue Amis v3, M1–M2, #22741) : seules les puces non
 * vides paraissent, avec leur compte ; le filtre retient sans reclasser ; la recherche répond sur le nom, le @pseudo et le
 * nom personnel.
 */
class FriendsFilterTest {

    private data class Friend(val id: String, val circle: RelationLevel? = null, val online: Boolean = false)

    private fun chips(friends: List<Friend>) = FriendsFilters.chips(friends, { it.circle }, { it.online })

    private fun kept(filter: FriendsFilter, friends: List<Friend>) =
        FriendsFilters.apply(filter, friends, { it.circle }, { it.online }).map { it.id }

    private val friends = listOf(
        Friend("blood", RelationLevel.BLOOD, online = true),
        Friend("friend-1", RelationLevel.FRIEND),
        Friend("close", RelationLevel.CLOSE, online = true),
        Friend("friend-2", RelationLevel.FRIEND),
        Friend("unknown"),
    )

    @Test
    fun `tous, puis les cercles non vides du plus proche au moins proche, puis en ligne, avec leur compte`() {
        assertThat(chips(friends)).containsExactly(
            FriendsFilterChip(FriendsFilter.All, null),
            FriendsFilterChip(FriendsFilter.Circle(RelationLevel.BLOOD), 1),
            FriendsFilterChip(FriendsFilter.Circle(RelationLevel.CLOSE), 1),
            FriendsFilterChip(FriendsFilter.Circle(RelationLevel.FRIEND), 2),
            FriendsFilterChip(FriendsFilter.Online, 2),
        ).inOrder()
    }

    @Test
    fun `sans cercle servi ni ami en ligne, la rangee ne se pose pas`() {
        assertThat(chips(listOf(Friend("a"), Friend("b")))).isEmpty()
        assertThat(chips(emptyList())).isEmpty()
    }

    @Test
    fun `un cercle en deca de Connaissance n'a pas de puce`() {
        assertThat(chips(listOf(Friend("a", RelationLevel.PUBLIC), Friend("b", RelationLevel.COMMUNITY)))).isEmpty()
    }

    @Test
    fun `le filtre retient ses amis dans l'ordre remis`() {
        assertThat(kept(FriendsFilter.All, friends)).containsExactly("blood", "friend-1", "close", "friend-2", "unknown").inOrder()
        assertThat(kept(FriendsFilter.Circle(RelationLevel.FRIEND), friends)).containsExactly("friend-1", "friend-2").inOrder()
        assertThat(kept(FriendsFilter.Online, friends)).containsExactly("blood", "close").inOrder()
    }

    @Test
    fun `un filtre dont la puce a disparu rend la main a Tous`() {
        val shown = chips(friends)
        assertThat(FriendsFilters.resolve(FriendsFilter.Online, shown)).isEqualTo(FriendsFilter.Online)
        assertThat(FriendsFilters.resolve(FriendsFilter.Circle(RelationLevel.ACQUAINTANCE), shown)).isEqualTo(FriendsFilter.All)
        assertThat(FriendsFilters.resolve(FriendsFilter.Online, emptyList())).isEqualTo(FriendsFilter.All)
    }

    @Test
    fun `la cle d'une puce se relit, une cle inconnue vaut Tous`() {
        val filters = listOf(FriendsFilter.All, FriendsFilter.Online) + FriendsOrder.CIRCLES.map(FriendsFilter::Circle)
        filters.forEach { assertThat(FriendsFilter.of(it.key)).isEqualTo(it) }
        assertThat(FriendsFilter.of("public")).isEqualTo(FriendsFilter.All)
        assertThat(FriendsFilter.of(null)).isEqualTo(FriendsFilter.All)
    }

    @Test
    fun `la rangee se pose quand la section Amis est seule, hors recherche`() {
        assertThat(FriendsFilters.showsRow(friendsAlone = true, isSearching = false)).isTrue()
        assertThat(FriendsFilters.showsRow(friendsAlone = false, isSearching = false)).isFalse()
        assertThat(FriendsFilters.showsRow(friendsAlone = true, isSearching = true)).isFalse()
    }

    // region Recherche (M2)

    private val elodie = FriendRequestUser(id = "u1", username = "elo_d", displayName = "Élodie Martin", contactName = "Maman")

    @Test
    fun `la recherche repond sur le nom, accents et casse replies`() {
        assertThat(PeopleSearch.matches(elodie, "elodie")).isTrue()
        assertThat(PeopleSearch.matches(elodie, "MARTIN")).isTrue()
        assertThat(PeopleSearch.matches(elodie, "martine")).isFalse()
    }

    @Test
    fun `la recherche repond sur le pseudo, avec ou sans arobase`() {
        assertThat(PeopleSearch.matches(elodie, "elo_")).isTrue()
        assertThat(PeopleSearch.matches(elodie, "@elo_d")).isTrue()
        assertThat(PeopleSearch.matches(elodie, " @ELO ")).isTrue()
    }

    @Test
    fun `la recherche repond sur le nom personnel`() {
        assertThat(PeopleSearch.matches(elodie, "maman")).isTrue()
        assertThat(PeopleSearch.matches(elodie.copy(contactName = null), "maman")).isFalse()
    }

    @Test
    fun `sous la longueur minimale, la recherche n'est pas active - tout le monde repond`() {
        assertThat(PeopleSearch.needle("", minimumLength = 1)).isNull()
        assertThat(PeopleSearch.needle(" @ ", minimumLength = 1)).isNull()
        assertThat(PeopleSearch.needle("z", minimumLength = 2)).isNull()
        assertThat(PeopleSearch.matches(elodie, "z", minimumLength = 2)).isTrue()
        assertThat(PeopleSearch.matches(elodie, "zz", minimumLength = 2)).isFalse()
    }

    @Test
    fun `une personne absente ne repond a aucune recherche active`() {
        assertThat(PeopleSearch.matches(null, "ab")).isFalse()
        assertThat(PeopleSearch.matches(null, "")).isTrue()
    }

    @Test
    fun `la liste de mes amis se cherche par le nom personnel et le pseudo arobase`() {
        val bob = FriendRequestUser(id = "u2", username = "bob", displayName = "Bob")
        assertThat(ContactList.visible(listOf(elodie, bob), ContactFilter.All, "maman")).containsExactly(elodie)
        assertThat(ContactList.visible(listOf(elodie, bob), ContactFilter.All, "@bob")).containsExactly(bob)
        assertThat(ContactList.visible(listOf(elodie, bob), ContactFilter.All, "élo")).containsExactly(elodie)
        assertThat(ContactList.visible(listOf(elodie, bob), ContactFilter.All, "  ")).containsExactly(elodie, bob).inOrder()
    }

    // endregion
}
