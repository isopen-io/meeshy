package me.meeshy.app.contacts

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.friend.ConnectAction
import me.meeshy.sdk.net.api.UserSearchResult
import org.junit.Test

class FriendsSectionsTest {

    private fun received(id: String, from: String) = FriendRequest(id = id, senderId = from, receiverId = "me", status = "pending")

    private fun sent(id: String, to: String) = FriendRequest(id = id, senderId = "me", receiverId = to, status = "pending")

    private fun row(id: String, connect: ConnectAction = ConnectAction.Connect) =
        DiscoverRow(user = UserSearchResult(id = id, username = id), connect = connect)

    private fun requests(received: List<FriendRequest> = emptyList(), sent: List<FriendRequest> = emptyList(), synced: Boolean = true) =
        RequestsUiState(
            received = RequestsListState(rows = received, synced = synced),
            sent = RequestsListState(rows = sent, synced = synced),
        )

    private fun suggesting(vararg rows: DiscoverRow, isLoading: Boolean = false) =
        DiscoverUiState(rows = rows.toList(), isShowingSuggestions = true, isLoading = isLoading)

    @Test
    fun `the three sections carry received requests, suggestions and sent requests, each in its order`() {
        val sections = FriendsSections.of(
            requests(received = listOf(received("r1", "alice")), sent = listOf(sent("r2", "bob"))),
            suggesting(row("zoe"), row("amy")),
        )

        assertThat(sections.toAnswer.map { it.id }).containsExactly("r1")
        assertThat(sections.suggestions.map { it.user.id }).containsExactly("zoe", "amy").inOrder()
        assertThat(sections.pending.map { it.id }).containsExactly("r2")
        assertThat(sections.isEmpty).isFalse()
    }

    @Test
    fun `a person already in a request section is not suggested a second time`() {
        val sections = FriendsSections.of(
            requests(received = listOf(received("r1", "alice")), sent = listOf(sent("r2", "bob"))),
            suggesting(row("alice", ConnectAction.Accept("r1")), row("bob", ConnectAction.Pending), row("zoe")),
        )

        assertThat(sections.suggestions.map { it.user.id }).containsExactly("zoe")
    }

    @Test
    fun `a suggestion just added stays in place as pending until its request is listed`() {
        val sections = FriendsSections.of(requests(), suggesting(row("zoe", ConnectAction.Pending), row("amy")))

        assertThat(sections.suggestions.map { it.user.id to it.connect })
            .containsExactly("zoe" to ConnectAction.Pending, "amy" to ConnectAction.Connect).inOrder()
    }

    @Test
    fun `friends, blocked people and oneself are never suggested`() {
        val sections = FriendsSections.of(
            requests(),
            suggesting(row("ami", ConnectAction.Contact), row("bloque", ConnectAction.Blocked), row("moi", ConnectAction.Hidden)),
        )

        assertThat(sections.suggestions).isEmpty()
        assertThat(sections.isEmpty).isTrue()
    }

    @Test
    fun `search results are not suggestions`() {
        val searching = DiscoverUiState(query = "zo", rows = listOf(row("zoe")), isShowingSuggestions = false)

        assertThat(FriendsSections.of(requests(), searching).suggestions).isEmpty()
    }

    @Test
    fun `the skeleton shows only while nothing has answered yet`() {
        val cold = requests(synced = false)

        assertThat(FriendsSections.showsSkeleton(cold, suggesting(isLoading = true))).isTrue()
        assertThat(FriendsSections.showsSkeleton(requests(), suggesting(isLoading = true))).isFalse()
        assertThat(FriendsSections.showsSkeleton(cold, suggesting(row("zoe"), isLoading = false))).isFalse()
    }

    @Test
    fun `the rail reads the three sections in list order, suggestions without a count`() {
        val sections = FriendsSections.of(
            requests(received = listOf(received("r1", "alice"), received("r3", "carl")), sent = listOf(sent("r2", "bob"))),
            suggesting(row("zoe")),
        )

        val rail = sections.railSections

        assertThat(rail.map { it.key })
            .containsExactly(FriendsSections.TO_ANSWER, FriendsSections.SUGGESTIONS, FriendsSections.PENDING).inOrder()
        assertThat(rail.map { it.count }).containsExactly(2, null, 1).inOrder()
    }
}
