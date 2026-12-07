package me.meeshy.sdk.model.profile

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

class InCommonDigestTest {

    private fun community(id: String) = InCommonCommunity(id = id, name = "C$id")
    private fun friend(id: String, name: String?, username: String = "u$id") =
        InCommonFriend(id = id, username = username, displayName = name)

    private fun open(vararg communities: InCommonCommunity, total: Int? = null) =
        InCommonList(InCommonAccess.Open, total ?: communities.size, communities.toList())

    private fun inCommon(
        communities: InCommonList<InCommonCommunity>? = null,
        friends: InCommonList<InCommonFriend>? = null,
        media: InCommonMediaPart? = null,
    ) = UserInCommon(id = "u2", communities = communities, friends = friends, media = media)

    @Test
    fun `sans lecture servie il n'y a pas de resume`() {
        assertThat(InCommonDigest.resolve(conversations = 3, inCommon = null)).isNull()
    }

    @Test
    fun `le resume dit conversations communautes amis dans cet ordre sans zero`() {
        val digest = checkNotNull(
            InCommonDigest.resolve(
                conversations = 6,
                inCommon = inCommon(
                    communities = open(community("1"), total = 3),
                    friends = InCommonList(InCommonAccess.Open, 12, listOf(friend("1", "Mina"))),
                ),
            ),
        )

        assertThat(digest.figures).containsExactly(
            InCommonDigest.Figure.Conversations(6),
            InCommonDigest.Figure.Communities(3),
            InCommonDigest.Figure.Friends(12),
        ).inOrder()
        assertThat(digest.isNothingInCommon).isFalse()
    }

    @Test
    fun `un zero n'entre pas dans le resume`() {
        val digest = checkNotNull(
            InCommonDigest.resolve(conversations = 0, inCommon = inCommon(communities = open(community("1")))),
        )

        assertThat(digest.figures).containsExactly(InCommonDigest.Figure.Communities(1))
    }

    @Test
    fun `rien en commun donne l'etat vide`() {
        val digest = checkNotNull(
            InCommonDigest.resolve(
                conversations = 0,
                inCommon = inCommon(communities = open(), friends = InCommonList(InCommonAccess.Open, 0, emptyList())),
            ),
        )

        assertThat(digest.isNothingInCommon).isTrue()
        assertThat(digest.figures).isEmpty()
    }

    @Test
    fun `une partie verrouillee ne compte pas et n'est pas dite vide mais fermee`() {
        val digest = checkNotNull(
            InCommonDigest.resolve(
                conversations = 0,
                inCommon = inCommon(
                    communities = InCommonList(InCommonAccess.Locked(RelationLevel.COMMUNITY), null, null),
                    media = InCommonMediaPart(InCommonAccess.Locked(RelationLevel.ACQUAINTANCE), emptyMap(), emptyList()),
                ),
            ),
        )

        assertThat(digest.locked).containsExactly(
            InCommonDigest.LockedPart(InCommonDigest.Part.COMMUNITIES, RelationLevel.COMMUNITY),
            InCommonDigest.LockedPart(InCommonDigest.Part.MEDIA, RelationLevel.ACQUAINTANCE),
        ).inOrder()
        assertThat(digest.figures).isEmpty()
    }

    @Test
    fun `les filtres de medias suivent l'ordre de la planche et seuls les types servis y sont`() {
        val media = InCommonMediaPart(
            InCommonAccess.Open,
            mapOf(InCommonMediaKind.FILE to 2, InCommonMediaKind.IMAGE to 5, InCommonMediaKind.VIDEO to 0),
            emptyList(),
        )
        val digest = checkNotNull(InCommonDigest.resolve(conversations = 0, inCommon = inCommon(media = media)))

        assertThat(digest.mediaFilters).containsExactly(InCommonMediaKind.IMAGE, InCommonMediaKind.FILE).inOrder()
        assertThat(digest.defaultFilter).isEqualTo(InCommonMediaKind.IMAGE)
        assertThat(digest.mediaTotal).isEqualTo(7)
    }

    @Test
    fun `les medias d'un type sont ceux de ce type dans l'ordre servi`() {
        val items = listOf(
            InCommonMedia(id = "m1", kind = InCommonMediaKind.IMAGE),
            InCommonMedia(id = "m2", kind = InCommonMediaKind.VIDEO),
            InCommonMedia(id = "m3", kind = InCommonMediaKind.IMAGE),
        )
        val media = InCommonMediaPart(InCommonAccess.Open, mapOf(InCommonMediaKind.IMAGE to 2, InCommonMediaKind.VIDEO to 1), items)
        val digest = checkNotNull(InCommonDigest.resolve(conversations = 0, inCommon = inCommon(media = media)))

        assertThat(digest.media(InCommonMediaKind.IMAGE).map { it.id }).containsExactly("m1", "m3").inOrder()
    }

    @Test
    fun `la pile d'amis dit deux prenoms puis le reste en nombre`() {
        val friends = InCommonList(
            InCommonAccess.Open,
            12,
            listOf(friend("1", "Mina Okafor"), friend("2", "Kwame"), friend("3", "Ada")),
        )
        val digest = checkNotNull(InCommonDigest.resolve(conversations = 0, inCommon = inCommon(friends = friends)))

        assertThat(digest.friendLead.names).containsExactly("Mina", "Kwame").inOrder()
        assertThat(digest.friendLead.others).isEqualTo(10)
    }

    @Test
    fun `un ami sans nom se dit par son identifiant`() {
        val friends = InCommonList(InCommonAccess.Open, 1, listOf(friend("1", null, username = "ada")))
        val digest = checkNotNull(InCommonDigest.resolve(conversations = 0, inCommon = inCommon(friends = friends)))

        assertThat(digest.friendLead.names).containsExactly("ada")
        assertThat(digest.friendLead.others).isEqualTo(0)
    }
}
