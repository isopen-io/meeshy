package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #24654 (miroir de `KernelKeepPublicationTests`, iOS) — ce qu'une publication, un repartage ou une story laisse entrer dans le Kernel. */
class PublicationKernelKeepTest {
    private val author = "auteur"
    private val viewer = "lecteur"

    private fun media(id: String, mime: String = "image/jpeg", order: Int? = null) =
        ApiPostMedia(id = id, originalName = "$id.jpg", fileName = "stored-$id", mimeType = mime, fileUrl = "https://cdn.test/$id", order = order, duration = 1200)

    private fun post(
        medias: List<ApiPostMedia> = listOf(media("a"), media("b", "video/mp4"), media("c")),
        by: String? = author,
        type: String? = "POST",
        effects: StoryEffects? = null,
        repostOf: ApiRepostOf? = null,
        repostOfId: String? = null,
        copies: Boolean = false,
    ) = ApiPost(
        id = "p1", type = type, author = by?.let { ApiAuthor(id = it) }, media = medias, storyEffects = effects,
        repostOf = repostOf, repostOfId = repostOfId, copiesEphemeralSource = copies,
    )

    private fun source(
        by: String? = author,
        effects: StoryEffects? = StoryEffects(),
        type: String? = "POST",
        original: String? = null,
        copies: Boolean = false,
        medias: List<ApiPostMedia> = listOf(media("a"), media("b")),
    ) = ApiRepostOf(
        id = "r1", type = type, author = by?.let { ApiAuthor(id = it) }, storyEffects = effects, originalRepostOfId = original,
        copiesEphemeralSource = copies, media = medias,
    )

    @Test
    fun `a plain publication offers every media in served order, and the shown one only when the host names it`() {
        val keep = PublicationKernelKeep.of(post(listOf(media("c", order = 2), media("a", order = 0), media("b", order = 1))), viewer)!!
        assertThat(keep.whole.map { it.id }).containsExactly("a", "b", "c").inOrder()
        assertThat(keep.asksFirst).isFalse()
        assertThat(keep.medias(PublicationKernelKeep.Choice.SHOWN)).isEmpty()

        val third = keep.showing("c")
        assertThat(third.asksFirst).isTrue()
        assertThat(third.shownPosition).isEqualTo(3)
        assertThat(third.medias(PublicationKernelKeep.Choice.SHOWN).single().name).isEqualTo("c.jpg")
        assertThat(third.medias(PublicationKernelKeep.Choice.WHOLE)).hasSize(3)
        assertThat(keep.showing("inconnu").asksFirst).isFalse()
    }

    @Test
    fun `one media is kept without asking, no media offers nothing`() {
        val one = PublicationKernelKeep.of(post(listOf(media("a"))), viewer)!!
        assertThat(one.asksFirst).isFalse()
        assertThat(one.shownPosition).isEqualTo(1)
        assertThat(PublicationKernelKeep.of(post(emptyList()), viewer)).isNull()
        assertThat(PublicationKernelKeep.of(post(listOf(ApiPostMedia(id = "x", fileUrl = " "))), viewer)).isNull()
    }

    @Test
    fun `addresses are resolved by the host and durations stay in milliseconds`() {
        val kept = PublicationKernelKeep.of(post(listOf(ApiPostMedia(id = "x", fileUrl = "/f/x", duration = 1200))), viewer) { "https://gate$it" }!!.whole.single()
        assertThat(kept.url).isEqualTo("https://gate/f/x")
        assertThat(kept.durationMs).isEqualTo(1200L)
        assertThat(kept.name).isNull()
    }

    @Test
    fun `someone else's scene never gives its raw files, my own does`() {
        val scene = post(effects = StoryEffects())
        assertThat(PublicationKernelKeep.of(scene, viewer)).isNull()
        assertThat(PublicationKernelKeep.of(scene, null)).isNull()
        assertThat(PublicationKernelKeep.of(scene, "")).isNull()
        assertThat(PublicationKernelKeep.of(scene, author)!!.whole).hasSize(3)
        listOf("STORY", "status").forEach { assertThat(PublicationKernelKeep.of(post(type = it), viewer)).isNull() }
        assertThat(PublicationKernelKeep.of(post(by = null, effects = StoryEffects()), viewer)).isNull()
    }

    @Test
    fun `a bare repost of a scene belongs to the author of the work, never to the reposter`() {
        val bare = post(medias = emptyList(), by = viewer, repostOf = source())
        assertThat(PublicationKernelKeep.of(bare, viewer)).isNull()
        assertThat(PublicationKernelKeep.of(bare, author)!!.whole.map { it.id }).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `a repost carrying its own files next to the scene of another is closed to both`() {
        val mixed = post(by = viewer, effects = StoryEffects(), repostOf = source())
        assertThat(PublicationKernelKeep.of(mixed, viewer)).isNull()
        assertThat(PublicationKernelKeep.of(mixed, author)).isNull()
        assertThat(PublicationKernelKeep.of(post(effects = StoryEffects(), repostOf = source()), author)).isNotNull()
    }

    @Test
    fun `a withdrawn source, a copy of an ephemeral one, or a repost of a repost closes a scene`() {
        assertThat(PublicationKernelKeep.of(post(repostOfId = "r1"), viewer)).isNull()
        assertThat(PublicationKernelKeep.of(post(effects = StoryEffects(), copies = true), author)).isNull()
        assertThat(PublicationKernelKeep.of(post(emptyList(), repostOf = source(copies = true)), author)).isNull()
        assertThat(PublicationKernelKeep.of(post(emptyList(), repostOf = source(original = "o1")), author)).isNull()
    }

    @Test
    fun `a plain repost of a plain publication stays keepable`() {
        assertThat(PublicationKernelKeep.of(post(emptyList(), by = viewer, repostOf = source(effects = null)), viewer)!!.whole).hasSize(2)
    }

    /** Une copie d'une source éphémère n'est jamais prouvée simple : ce qu'elle recopie, seule sa source le disait. */
    @Test
    fun `a copy of an ephemeral source keeps nothing raw, even without a scene`() {
        for (reader in listOf(viewer, author)) {
            assertThat(PublicationKernelKeep.of(post(copies = true), reader)).isNull()
            assertThat(PublicationKernelKeep.of(post(emptyList(), by = viewer, repostOf = source(effects = null, copies = true)), reader)).isNull()
            assertThat(PublicationKernelKeep.of(source(effects = null, copies = true), reader)).isNull()
        }
    }

    @Test
    fun `a quoted publication follows the same law`() {
        assertThat(PublicationKernelKeep.of(source(effects = null), viewer)!!.whole).hasSize(2)
        assertThat(PublicationKernelKeep.of(source(), viewer)).isNull()
        assertThat(PublicationKernelKeep.of(source(), author)).isNotNull()
        assertThat(PublicationKernelKeep.of(source(original = "o1"), author)).isNull()
        assertThat(PublicationKernelKeep.of(source(copies = true), author)).isNull()
        assertThat(PublicationKernelKeep.of(source(type = "STORY", effects = null), viewer)).isNull()
    }

    @Test
    fun `only my own story gives its files, never a repost nor a copy`() {
        val story = StoryItem(id = "s1", media = listOf(FeedMedia(id = "m", type = FeedMediaType.VIDEO, url = "https://cdn.test/m", duration = 4), FeedMedia(id = "vide")))
        val kept = PublicationKernelKeep.of(story, isOwnStory = true)!!
        assertThat(kept.whole.single()).isEqualTo(PublicationKeepMedia(id = "m", url = "https://cdn.test/m", mimeType = "video/*", durationMs = 4000L))
        assertThat(PublicationKernelKeep.of(story, isOwnStory = false)).isNull()
        assertThat(PublicationKernelKeep.of(story.copy(repostOfId = "x"), isOwnStory = true)).isNull()
        assertThat(PublicationKernelKeep.of(story.copy(originalRepostOfId = "x"), isOwnStory = true)).isNull()
        assertThat(PublicationKernelKeep.of(story.copy(copiesAnotherOnesWork = true), isOwnStory = true)).isNull()
    }

    @Test
    fun `each media says whose files are shown, and since when`() {
        val at = "2026-12-20T10:00:00.000Z"
        val mine = post().copy(author = ApiAuthor(id = author, username = "awa", displayName = "Awa D."), createdAt = at)
        assertThat(PublicationKernelKeep.of(mine, viewer)!!.whole.map { it.provenance }.toSet()).containsExactly(KeepProvenance.of("Awa D.", at))

        val repost = post(emptyList(), repostOf = source(effects = null).copy(author = ApiAuthor(id = author, username = "source"), createdAt = at))
            .copy(createdAt = "2026-12-24T10:00:00.000Z")
        assertThat(PublicationKernelKeep.of(repost, viewer)!!.whole.first().provenance).isEqualTo(KeepProvenance.of("source", at))
        assertThat(PublicationKernelKeep.of(post(), viewer)!!.whole.first().provenance).isNull()
        assertThat(KeepProvenance.of(" ", at)!!.author).isNull()
        assertThat(KeepProvenance.of(StoryItem(id = "s", createdAt = at, repostAuthorName = "Lena"), "Awa")!!.author).isEqualTo("Lena")
    }
}
