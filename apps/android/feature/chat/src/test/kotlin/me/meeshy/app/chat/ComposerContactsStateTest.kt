package me.meeshy.app.chat

import android.net.Uri
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.friend.ComposerFriendsSource
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.avatar.AvatarCircleLevels
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.ui.component.composer.ComposerDrawerTab
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Les puces, les cercles et la recherche de l'onglet Contact (#26246), miroir de `ComposerContactsShelfTests` et `ComposerPanelSearchTests`. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerContactsStateTest {

    private class Friends(
        override val offered: Boolean = true,
        var answer: NetworkResult<List<FriendRequestUser>> = NetworkResult.Success(PEOPLE),
        val cache: List<FriendRequestUser>? = null,
    ) : ComposerFriendsSource {
        override suspend fun cached() = cache
        override suspend fun refresh() = answer
    }

    private val searches = ComposerPanelSearches()

    private fun state(source: ComposerFriendsSource? = Friends(), read: Boolean = true) =
        ComposerContactsState(searches, source) { AvatarCircleLevels(mapOf("awa" to RelationLevel.CLOSE, "leo" to RelationLevel.FRIEND, "zoe" to RelationLevel.BLOOD)) }
            .also { if (read) runBlocking { it.loadFriends() } }

    private fun write(text: String) = searches.write(ComposerDrawerTab.Contact, text)

    @Test
    fun `les cercles vont du plus proche au plus large, sans « Ami » ni cercle vide`() {
        assertThat(state().available.map { it.chipId }).containsExactly("friends", "contacts", "circle:BLOOD", "circle:CLOSE").inOrder()
    }

    @Test
    fun `sans compte, ni Amis ni cercles`() {
        assertThat(state(Friends(offered = false)).available).containsExactly(ComposerContactsFilter.Contacts)
        assertThat(state(source = null).available).containsExactly(ComposerContactsFilter.Contacts)
    }

    @Test
    fun `une puce disparue rend la première`() {
        assertThat(ComposerContactsFilter.shown(ComposerContactsFilter.Circle(RelationLevel.CLOSE), listOf(ComposerContactsFilter.Friends)))
            .isEqualTo(ComposerContactsFilter.Friends)
    }

    @Test
    fun `la recherche s'ajoute au cercle choisi, et changer de puce garde le texte`() {
        val contacts = state()
        contacts.choose("circle:CLOSE")
        write("éo")
        assertThat(contacts.friendsFound).isEmpty()
        assertThat(contacts.outcome).isEqualTo(ComposerPanelSearchOutcome.ELSEWHERE)
        contacts.choose("friends")
        assertThat(contacts.friendsFound.map { it.user.id }).containsExactly("leo")
        assertThat(searches.text(ComposerDrawerTab.Contact)).isEqualTo("éo")
    }

    @Test
    fun `« Chercher partout » n'allume aucune puce, et effacer le texte rend celle d'avant`() {
        val contacts = state()
        contacts.choose("contacts")
        write("awa")
        contacts.searchEverywhere()
        assertThat(contacts.shown).isEqualTo(ComposerContactsFilter.Everywhere)
        write("")
        assertThat(contacts.shown).isEqualTo(ComposerContactsFilter.Contacts)
        write("leo")
        assertThat(contacts.shown).isEqualTo(ComposerContactsFilter.Contacts)
    }

    @Test
    fun `rien ne se dit « nulle part » tant que les amis ou le carnet se lisent`() {
        val contacts = state(read = false)
        write("inconnu")
        assertThat(contacts.outcome).isEqualTo(ComposerPanelSearchOutcome.READING)
        runBlocking { contacts.loadFriends() }
        contacts.phonebookGranted = true
        assertThat(contacts.outcome).isEqualTo(ComposerPanelSearchOutcome.READING)
        contacts.phonebook = listOf(AddressBookRow(Uri.parse("content://1"), "Kate Bell", "555"))
        assertThat(contacts.outcome).isEqualTo(ComposerPanelSearchOutcome.NOTHING)
        write("kate")
        assertThat(contacts.outcome).isEqualTo(ComposerPanelSearchOutcome.ELSEWHERE)
    }

    @Test
    fun `une lecture qui échoue garde les amis du cache, sinon le dit`() {
        val failure = NetworkResult.Failure(ApiError(message = "panne", httpStatus = 500))
        val kept = state(Friends(answer = failure, cache = PEOPLE))
        assertThat(kept.friendsFound).hasSize(3)
        val none = state(Friends(answer = NetworkResult.Failure(ApiError(message = "coupé"))))
        assertThat(none.friendsRead).isEqualTo(ComposerFriendsRead.OFFLINE)
    }

    @Test
    fun `la carte d'un ami porte son nom de profil et son adresse Meeshy, jamais le nom que je lui donne`() {
        val card = friendCard(FriendRequestUser(id = "awa", username = "awa_d", displayName = "Awa Diop", contactName = "Ma cousine"))
        assertThat(card?.displayName).isEqualTo("Awa Diop")
        assertThat(card?.websites?.single()).endsWith("/awa_d")
        assertThat(friendCard(FriendRequestUser(id = "x"))).isNull()
    }

    private companion object {
        val PEOPLE = listOf(
            FriendRequestUser(id = "zoe", username = "zoe_p", displayName = "Zoé"),
            FriendRequestUser(id = "awa", username = "awa_d", displayName = "Awa Diop"),
            FriendRequestUser(id = "leo", username = "leo_m", displayName = "Léo"),
        )
    }
}
