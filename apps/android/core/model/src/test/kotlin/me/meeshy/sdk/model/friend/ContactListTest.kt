package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.FriendRequest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.PackOrigin
import me.meeshy.sdk.model.ServedProfileDecorItem
import org.junit.Test

class ContactListTest {

    private fun user(
        id: String,
        username: String = id,
        displayName: String? = null,
        firstName: String? = null,
        lastName: String? = null,
        isOnline: Boolean? = null,
        lastActiveAt: String? = null,
    ) = FriendRequestUser(
        id = id,
        username = username,
        firstName = firstName,
        lastName = lastName,
        displayName = displayName,
        isOnline = isOnline,
        lastActiveAt = lastActiveAt,
    )

    private fun request(
        id: String,
        status: String = "accepted",
        sender: FriendRequestUser? = null,
        receiver: FriendRequestUser? = null,
    ) = FriendRequest(id = id, status = status, sender = sender, receiver = receiver)

    // MARK: - resolvedName

    @Test
    fun `resolvedName prefers display name`() {
        assertThat(user("u", username = "jdoe", displayName = "John Doe", firstName = "J").resolvedName)
            .isEqualTo("John Doe")
    }

    @Test
    fun `resolvedName falls back to first and last name when no display name`() {
        assertThat(user("u", username = "jdoe", firstName = "John", lastName = "Doe").resolvedName)
            .isEqualTo("John Doe")
    }

    @Test
    fun `resolvedName falls back to username when no names present`() {
        assertThat(user("u", username = "jdoe").resolvedName).isEqualTo("jdoe")
    }

    @Test
    fun `resolvedName ignores a blank display name`() {
        assertThat(user("u", username = "jdoe", displayName = "   ", firstName = "John").resolvedName)
            .isEqualTo("John")
    }

    // MARK: - fromAcceptedRequests

    @Test
    fun `only accepted requests become friends`() {
        val friends = ContactList.fromAcceptedRequests(
            received = listOf(
                request("r1", status = "accepted", sender = user("alice")),
                request("r2", status = "pending", sender = user("bob")),
            ),
            sent = emptyList(),
            currentUserId = "me",
        )
        assertThat(friends.map { it.id }).containsExactly("alice")
    }

    @Test
    fun `received request takes the sender, sent request takes the receiver`() {
        val friends = ContactList.fromAcceptedRequests(
            received = listOf(request("r1", sender = user("alice"), receiver = user("me"))),
            sent = listOf(request("s1", sender = user("me"), receiver = user("bob"))),
            currentUserId = "me",
        )
        assertThat(friends.map { it.id }).containsExactly("alice", "bob")
    }

    @Test
    fun `the current user is never listed as their own friend`() {
        val friends = ContactList.fromAcceptedRequests(
            received = listOf(request("r1", sender = user("me"), receiver = user("alice"))),
            sent = emptyList(),
            currentUserId = "me",
        )
        assertThat(friends.map { it.id }).containsExactly("alice")
    }

    @Test
    fun `one any-direction listing aggregates sent and received relations without duplicates`() {
        val me = user("me")
        val friends = ContactList.fromAcceptedRequests(
            requests = listOf(
                request("r1", sender = user("alice"), receiver = me),
                request("s1", sender = me, receiver = user("bob")),
                request("r2", sender = user("bob"), receiver = me),
                request("p1", status = "pending", sender = user("carol"), receiver = me),
            ),
            currentUserId = "me",
        )
        assertThat(friends.map { it.id }).containsExactly("alice", "bob")
    }

    @Test
    fun `a friend appearing in both received and sent is deduplicated`() {
        val friends = ContactList.fromAcceptedRequests(
            received = listOf(request("r1", sender = user("alice", isOnline = true))),
            sent = listOf(request("s1", receiver = user("alice", isOnline = false))),
            currentUserId = "me",
        )
        assertThat(friends.map { it.id }).containsExactly("alice")
        assertThat(friends.single().isOnline).isTrue()
    }

    @Test
    fun `a request with no valid counterparty is skipped`() {
        val friends = ContactList.fromAcceptedRequests(
            received = listOf(request("r1", sender = user("me"), receiver = null)),
            sent = emptyList(),
            currentUserId = "me",
        )
        assertThat(friends).isEmpty()
    }

    @Test
    fun `online friends sort before offline friends`() {
        val friends = ContactList.fromAcceptedRequests(
            received = listOf(
                request("r1", sender = user("offline1", isOnline = false)),
                request("r2", sender = user("online1", isOnline = true)),
            ),
            sent = emptyList(),
            currentUserId = "me",
        )
        assertThat(friends.map { it.id }).containsExactly("online1", "offline1").inOrder()
    }

    @Test
    fun `within the same presence, most recently active sorts first`() {
        val friends = ContactList.fromAcceptedRequests(
            received = listOf(
                request("r1", sender = user("older", isOnline = false, lastActiveAt = "2026-01-01T00:00:00Z")),
                request("r2", sender = user("newer", isOnline = false, lastActiveAt = "2026-06-01T00:00:00Z")),
            ),
            sent = emptyList(),
            currentUserId = "me",
        )
        assertThat(friends.map { it.id }).containsExactly("newer", "older").inOrder()
    }

    @Test
    fun `a null last-active date sorts after a dated one`() {
        val friends = ContactList.fromAcceptedRequests(
            received = listOf(
                request("r1", sender = user("undated", isOnline = false, lastActiveAt = null)),
                request("r2", sender = user("dated", isOnline = false, lastActiveAt = "2026-01-01T00:00:00Z")),
            ),
            sent = emptyList(),
            currentUserId = "me",
        )
        assertThat(friends.map { it.id }).containsExactly("dated", "undated").inOrder()
    }

    // MARK: - visible (filter + search)

    private val roster = listOf(
        user("alice", username = "alice", displayName = "Alice A", isOnline = true),
        user("bob", username = "bobby", displayName = "Bob B", isOnline = false),
        user("carol", username = "carol", displayName = "Carol C", isOnline = null),
    )

    @Test
    fun `All filter with a blank query returns everyone`() {
        assertThat(ContactList.visible(roster, ContactFilter.All, "").map { it.id })
            .containsExactly("alice", "bob", "carol").inOrder()
    }

    @Test
    fun `Online filter keeps only online friends`() {
        assertThat(ContactList.visible(roster, ContactFilter.Online, "").map { it.id })
            .containsExactly("alice")
    }

    @Test
    fun `Offline filter keeps everyone not online, including unknown presence`() {
        assertThat(ContactList.visible(roster, ContactFilter.Offline, "").map { it.id })
            .containsExactly("bob", "carol").inOrder()
    }

    @Test
    fun `Phonebook and Affiliates filters pass the list through unchanged`() {
        assertThat(ContactList.visible(roster, ContactFilter.Phonebook, "").map { it.id })
            .containsExactly("alice", "bob", "carol").inOrder()
        assertThat(ContactList.visible(roster, ContactFilter.Affiliates, "").map { it.id })
            .containsExactly("alice", "bob", "carol").inOrder()
    }

    @Test
    fun `search matches the username case-insensitively`() {
        assertThat(ContactList.visible(roster, ContactFilter.All, "BOB").map { it.id })
            .containsExactly("bob")
    }

    @Test
    fun `search matches the resolved name`() {
        assertThat(ContactList.visible(roster, ContactFilter.All, "carol c").map { it.id })
            .containsExactly("carol")
    }

    @Test
    fun `search is trimmed before matching`() {
        assertThat(ContactList.visible(roster, ContactFilter.All, "  alice  ").map { it.id })
            .containsExactly("alice")
    }

    @Test
    fun `search combines with the filter`() {
        assertThat(ContactList.visible(roster, ContactFilter.Online, "bob")).isEmpty()
    }

    @Test
    fun `search with no match returns empty`() {
        assertThat(ContactList.visible(roster, ContactFilter.All, "zzz")).isEmpty()
    }

    // MARK: - reconcile

    @Test
    fun `reconcile drops friends the cache no longer lists`() {
        val current = listOf(user("alice"), user("bob"))
        val result = ContactList.reconcile(current, cacheFriendIds = setOf("alice"))
        assertThat(result.friends.map { it.id }).containsExactly("alice")
        assertThat(result.needsRefetch).isFalse()
    }

    @Test
    fun `reconcile flags a refetch when the cache knows an unlisted friend`() {
        val current = listOf(user("alice"))
        val result = ContactList.reconcile(current, cacheFriendIds = setOf("alice", "bob"))
        assertThat(result.friends.map { it.id }).containsExactly("alice")
        assertThat(result.needsRefetch).isTrue()
    }

    @Test
    fun `reconcile is inert when the list already matches the cache`() {
        val current = listOf(user("alice"), user("bob"))
        val result = ContactList.reconcile(current, cacheFriendIds = setOf("alice", "bob"))
        assertThat(result.friends).isEqualTo(current)
        assertThat(result.needsRefetch).isFalse()
    }

    @Test
    fun `reconcile against an empty cache clears the list without a refetch`() {
        val result = ContactList.reconcile(listOf(user("alice")), cacheFriendIds = emptySet())
        assertThat(result.friends).isEmpty()
        assertThat(result.needsRefetch).isFalse()
    }

    // MARK: - counts (per-filter chip badges)

    @Test
    fun `counts reports the total, online and offline sizes of the roster`() {
        val counts = ContactList.counts(roster, query = "")
        assertThat(counts.all).isEqualTo(3)
        assertThat(counts.online).isEqualTo(1)
        assertThat(counts.offline).isEqualTo(2)
    }

    @Test
    fun `online and offline counts always partition the all count under any query`() {
        val counts = ContactList.counts(roster, query = "o")
        assertThat(counts.online + counts.offline).isEqualTo(counts.all)
    }

    @Test
    fun `counts respect the active search query`() {
        // only "bob" (username bobby / Bob B) matches, and bob is offline
        val counts = ContactList.counts(roster, query = "bob")
        assertThat(counts.all).isEqualTo(1)
        assertThat(counts.online).isEqualTo(0)
        assertThat(counts.offline).isEqualTo(1)
    }

    @Test
    fun `counts over an empty roster are all zero`() {
        val counts = ContactList.counts(emptyList(), query = "")
        assertThat(counts.all).isEqualTo(0)
        assertThat(counts.online).isEqualTo(0)
        assertThat(counts.offline).isEqualTo(0)
    }

    @Test
    fun `forFilter returns the matching count for a selectable filter`() {
        val counts = ContactList.counts(roster, query = "")
        assertThat(counts.forFilter(ContactFilter.All)).isEqualTo(3)
        assertThat(counts.forFilter(ContactFilter.Online)).isEqualTo(1)
        assertThat(counts.forFilter(ContactFilter.Offline)).isEqualTo(2)
    }

    @Test
    fun `forFilter counts the phonebook and affiliates views from the injected numbers, zero by default`() {
        assertThat(ContactList.counts(roster, query = "").forFilter(ContactFilter.Phonebook)).isEqualTo(0)
        val counts = ContactList.counts(roster, query = "", phonebook = 3, affiliates = 5)
        assertThat(counts.forFilter(ContactFilter.Phonebook)).isEqualTo(3)
        assertThat(counts.forFilter(ContactFilter.Affiliates)).isEqualTo(5)
    }

    // MARK: - fromAcceptedRequests — one `direction=any` listing

    @Test
    fun `a single any-direction listing yields the other party whichever side initiated`() {
        val friends = ContactList.fromAcceptedRequests(
            requests = listOf(
                request("r1", sender = user("alice"), receiver = user("me")),
                request("r2", sender = user("me"), receiver = user("bob")),
            ),
            currentUserId = "me",
        )

        assertThat(friends.map { it.id }).containsExactly("alice", "bob")
    }

    @Test
    fun `a relation accepted while the user was the RECEIVER is listed - the old received-only read lost it`() {
        val friends = ContactList.fromAcceptedRequests(
            requests = listOf(request("r1", sender = user("carol"), receiver = user("me"))),
            currentUserId = "me",
        )

        assertThat(friends.map { it.id }).containsExactly("carol")
    }

    @Test
    fun `the any-direction listing keeps only accepted rows`() {
        val friends = ContactList.fromAcceptedRequests(
            requests = listOf(
                request("r1", status = "accepted", sender = user("alice")),
                request("r2", status = "pending", sender = user("bob")),
                request("r3", status = "rejected", sender = user("carol")),
            ),
            currentUserId = "me",
        )

        assertThat(friends.map { it.id }).containsExactly("alice")
    }

    @Test
    fun `the first occurrence of a person wins the deduplication`() {
        val friends = ContactList.fromAcceptedRequests(
            requests = listOf(
                request("r1", sender = user("alice", displayName = "first", isOnline = false)),
                request("r2", sender = user("me"), receiver = user("alice", displayName = "second", isOnline = true)),
            ),
            currentUserId = "me",
        )

        assertThat(friends).hasSize(1)
        assertThat(friends.single().displayName).isEqualTo("first")
    }

    @Test
    fun `a self-referencing row never lists the user as their own contact`() {
        val friends = ContactList.fromAcceptedRequests(
            requests = listOf(
                request("r1", sender = user("me"), receiver = user("me")),
                request("r2", sender = user("me"), receiver = null),
            ),
            currentUserId = "me",
        )

        assertThat(friends).isEmpty()
    }

    @Test
    fun `online contacts come first, then the most recently active`() {
        val friends = ContactList.fromAcceptedRequests(
            requests = listOf(
                request("r1", sender = user("offline-old", isOnline = false, lastActiveAt = "2026-01-01T00:00:00Z")),
                request("r2", sender = user("online", isOnline = true, lastActiveAt = "2025-01-01T00:00:00Z")),
                request("r3", sender = user("offline-new", isOnline = false, lastActiveAt = "2026-06-01T00:00:00Z")),
                request("r4", sender = user("never-seen")),
            ),
            currentUserId = "me",
        )

        assertThat(friends.map { it.id })
            .containsExactly("online", "offline-new", "offline-old", "never-seen").inOrder()
    }

    @Test
    fun `last activity is compared as an instant, not as text, across time zones`() {
        val friends = ContactList.fromAcceptedRequests(
            requests = listOf(
                request("r1", sender = user("earlier", isOnline = false, lastActiveAt = "2026-06-01T10:30:00+02:00")),
                request("r2", sender = user("later", isOnline = false, lastActiveAt = "2026-06-01T09:00:00Z")),
            ),
            currentUserId = "me",
        )

        // 10:30+02:00 is 08:30Z, so 09:00Z is the more recent instant although it sorts lower as text.
        assertThat(friends.map { it.id }).containsExactly("later", "earlier").inOrder()
    }

    @Test
    fun `an empty listing is an empty contact list`() {
        assertThat(ContactList.fromAcceptedRequests(requests = emptyList(), currentUserId = "me")).isEmpty()
    }

    @Test
    fun `injected phonebook and affiliates counts show on their chips and hide at zero`() {
        val counts = ContactList.counts(listOf(user("a", isOnline = true)), query = "", phonebook = 4, affiliates = 0)

        assertThat(counts.forFilter(ContactFilter.Phonebook)).isEqualTo(4)
        assertThat(counts.badgeFor(ContactFilter.Phonebook)).isEqualTo(4)
        assertThat(counts.badgeFor(ContactFilter.Affiliates)).isNull()
        assertThat(counts.badgeFor(ContactFilter.Offline)).isNull()
        assertThat(counts.badgeFor(ContactFilter.Online)).isEqualTo(1)
    }

    @Test
    fun `caption says online for a live online state and last seen for an older activity`() {
        val now = 1_700_000_000_000L
        val iso = java.time.Instant.ofEpochMilli(now - 5 * 60_000L).toString()

        assertThat(ContactList.caption(me.meeshy.sdk.model.PresenceState.ONLINE, null, now))
            .isEqualTo(ContactPresenceCaption.Online)
        assertThat(ContactList.caption(me.meeshy.sdk.model.PresenceState.OFFLINE, iso, now))
            .isEqualTo(ContactPresenceCaption.LastSeen(me.meeshy.sdk.model.PresenceLastSeen.MinutesAgo(5)))
        assertThat(ContactList.caption(null, null, now)).isEqualTo(ContactPresenceCaption.None)
    }

    @Test
    fun `the avatar ring served with a request is read, and a broken decor reads as no ring`() {
        fun userWith(decor: String?) =
            FriendRequestUser(id = "u", profileDecor = decor?.let { Json.parseToJsonElement(it) })

        assertThat(userWith("""{"avatarRing":{"pack":"core","item":"aurora","origin":"builtin","contract":null},"banner":null}""").avatarRing)
            .isEqualTo(ServedProfileDecorItem("core", "aurora", PackOrigin.BUILTIN, null))
        assertThat(userWith(null).avatarRing).isNull()
        assertThat(userWith("""{"avatarRing":null}""").avatarRing).isNull()
        assertThat(userWith("""{"avatarRing":{"pack":"core"}}""").avatarRing).isNull()
        assertThat(userWith(""""broken"""").avatarRing).isNull()
        assertThat(userWith("[1,2]").avatarRing).isNull()
    }
}
