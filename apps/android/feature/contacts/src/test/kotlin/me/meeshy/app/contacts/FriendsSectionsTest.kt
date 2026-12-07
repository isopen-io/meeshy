package me.meeshy.app.contacts

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.ConnectAction
import me.meeshy.sdk.model.rail.RailChoice
import me.meeshy.sdk.model.rail.SectionRailState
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

    private fun friend(id: String) = FriendRequestUser(id = id, username = id)

    @Test
    fun `the sections carry received requests, friends with sent requests, and suggestions, each in its order`() {
        val sections = FriendsSections.of(
            requests(received = listOf(received("r1", "alice")), sent = listOf(sent("r2", "bob"))),
            suggesting(row("zoe"), row("amy")),
            friends = listOf(friend("carl"), friend("dina")),
        )

        assertThat(sections.toAnswer.map { it.id }).containsExactly("r1")
        assertThat(sections.friends.map { it.id }).containsExactly("carl", "dina").inOrder()
        assertThat(sections.suggestions.map { it.user.id }).containsExactly("zoe", "amy").inOrder()
        assertThat(sections.pending.map { it.id }).containsExactly("r2")
        assertThat(sections.isEmpty).isFalse()
    }

    @Test
    fun `a friend is never suggested`() {
        val sections = FriendsSections.of(requests(), suggesting(row("carl"), row("zoe")), friends = listOf(friend("carl")))

        assertThat(sections.suggestions.map { it.user.id }).containsExactly("zoe")
    }

    @Test
    fun `the friends section exists with friends or with sent requests alone`() {
        assertThat(FriendsSections.of(requests(), suggesting(), friends = listOf(friend("carl"))).hasFriendsSection).isTrue()
        assertThat(FriendsSections.of(requests(sent = listOf(sent("r2", "bob"))), suggesting()).hasFriendsSection).isTrue()
        assertThat(FriendsSections.of(requests(), suggesting()).hasFriendsSection).isFalse()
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
        assertThat(FriendsSections.showsSkeleton(cold, suggesting(row("zoe"), isLoading = false))).isFalse()
    }

    @Test
    fun `an empty list is said only once the three sources have answered, never before (#22531)`() {
        val settled = suggesting()

        assertThat(FriendsSections.showsSkeleton(requests(), suggesting(isLoading = true))).isTrue()
        assertThat(FriendsSections.showsSkeleton(requests(), DiscoverUiState())).isTrue()
        assertThat(FriendsSections.showsSkeleton(requests(), settled, friendsSettled = false)).isTrue()
        assertThat(FriendsSections.showsSkeleton(requests(), settled, friendsSettled = true)).isFalse()
        assertThat(FriendsSections.showsSkeleton(requests(), DiscoverUiState(errorMessage = "x"), friendsSettled = true)).isFalse()
    }

    @Test
    fun `the rail reads the three sections in list order, friends counting friends only, suggestions without a count`() {
        val sections = FriendsSections.of(
            requests(received = listOf(received("r1", "alice"), received("r3", "carl")), sent = listOf(sent("r2", "bob"))),
            suggesting(row("zoe")),
            friends = listOf(friend("dina"), friend("eve"), friend("finn")),
        )

        val rail = sections.railSections

        assertThat(rail.map { it.key })
            .containsExactly(FriendsSections.TO_ANSWER, FriendsSections.FRIENDS, FriendsSections.SUGGESTIONS).inOrder()
        assertThat(rail.map { it.count }).containsExactly(2, 3, null).inOrder()
        assertThat(rail[1].size).isEqualTo(4)
    }

    @Test
    fun `sent requests alone keep the friends chip, without a count`() {
        val sections = FriendsSections.of(requests(sent = listOf(sent("r2", "bob"))), suggesting())

        val friendsChip = sections.railSections.single { it.key == FriendsSections.FRIENDS }

        assertThat(friendsChip.isEmpty).isFalse()
        assertThat(friendsChip.count).isNull()
    }

    private fun railOn(choice: RailChoice<String>) = SectionRailState<String>(sections = emptyList(), active = choice)

    @Test
    fun `friends are sorted by letter when their section is alone on screen, outside a search`() {
        val withOthers = FriendsSections.of(requests(received = listOf(received("r1", "eve"))), suggesting(row("zoe")), listOf(friend("bob")))
        val alone = FriendsSections.of(requests(), suggesting(), listOf(friend("bob")))

        assertThat(withOthers.alphabetizesFriends(railOn(RailChoice.Section(FriendsSections.FRIENDS)), isSearching = false)).isTrue()
        assertThat(withOthers.alphabetizesFriends(railOn(RailChoice.All), isSearching = false)).isFalse()
        assertThat(alone.alphabetizesFriends(railOn(RailChoice.All), isSearching = false)).isTrue()
        assertThat(alone.alphabetizesFriends(railOn(RailChoice.All), isSearching = true)).isFalse()
        assertThat(FriendsSections.of(requests(sent = listOf(sent("r2", "bob"))), suggesting()).alphabetizesFriends(railOn(RailChoice.All), false))
            .isFalse()
    }
}
