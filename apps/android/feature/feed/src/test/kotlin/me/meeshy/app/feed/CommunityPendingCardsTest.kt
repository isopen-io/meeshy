package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.publication.UnsentPublication
import me.meeshy.sdk.publication.UnsentPublicationKind
import me.meeshy.sdk.publication.UnsentPublicationStatus
import org.junit.Test

/** #21891 (iOS #21510) — l'onglet Publications d'une communauté montre ses envois en attente, en tête, sans doublon. */
class CommunityPendingCardsTest {

    private val author = MeeshyUser(id = "me", username = "amina", displayName = "Amina")

    private fun unsent(cmid: String, communityId: String?, kind: UnsentPublicationKind = UnsentPublicationKind.POST) =
        UnsentPublication(
            cmid = cmid,
            kind = kind,
            text = "Bonjour",
            mediaCount = 0,
            status = UnsentPublicationStatus.SENDING,
            createdAtMillis = 1_000L,
            failureReason = null,
            communityId = communityId,
        )

    private fun cards(vararg items: UnsentPublication) =
        PendingFeedPublications.cards(items.toList(), author, mediaBaseUrl = null, offline = true)

    @Test
    fun `only the sends laid in this community enter its tab, newest first`() {
        val all = cards(
            unsent("cmid_b", "c1"),
            unsent("cmid_x", "c2"),
            unsent("cmid_n", null),
            unsent("cmid_a", "c1", UnsentPublicationKind.REEL),
        )

        val shown = CommunityPendingCards.of(all, communityId = "c1", settled = emptySet())

        assertThat(shown.map { it.post.id }).containsExactly("cmid_b", "cmid_a").inOrder()
    }

    @Test
    fun `a send whose echo already reached the tab never shows twice`() {
        val all = cards(unsent("cmid_b", "c1"), unsent("cmid_a", "c1"))

        val shown = CommunityPendingCards.of(all, communityId = "c1", settled = setOf("cmid_b"))

        assertThat(shown.map { it.post.id }).containsExactly("cmid_a")
    }

    @Test
    fun `before the outbox is read, or with no community bound, nothing enters`() {
        assertThat(CommunityPendingCards.of(null, communityId = "c1", settled = emptySet())).isEmpty()
        assertThat(CommunityPendingCards.of(cards(unsent("cmid_b", "c1")), communityId = "", settled = emptySet())).isEmpty()
    }

    @Test
    fun `a pending card carries its community, so the tab and the feed read it alike`() {
        val card = cards(unsent("cmid_b", "c1")).single()

        assertThat(card.publication.communityId).isEqualTo("c1")
    }

    @Test
    fun `with a pending send on screen, the tab says neither empty, nor failed, nor offline, nor loading`() {
        val bare = CommunityPostsUiState(showSkeleton = true, isEmpty = true, failed = true, offline = true)

        val held = bare.alongsidePending(pendingCount = 1)
        val alone = bare.alongsidePending(pendingCount = 0)

        assertThat(held.showSkeleton).isFalse()
        assertThat(held.isEmpty).isFalse()
        assertThat(held.failed).isFalse()
        assertThat(held.offline).isFalse()
        assertThat(alone).isEqualTo(bare)
    }
}
