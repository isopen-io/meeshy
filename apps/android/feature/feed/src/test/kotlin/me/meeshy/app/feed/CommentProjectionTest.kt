package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.CommentLikeState
import me.meeshy.sdk.translation.AutomaticTranslationRule
import org.junit.Rule
import org.junit.Test

/**
 * Projects a raw [ApiPostComment] into the immutable [CommentPresentation] the Compose
 * layer renders — author display name, avatar URL resolution, Prisme-resolved content,
 * reply awareness, and the optimistic-pending flag. Prisme parity with the feed post.
 */
class CommentProjectionTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule(java.util.Locale.JAPANESE)

    private data class Prefs(
        override val systemLanguage: String? = null,
        override val regionalLanguage: String? = null,
        override val customDestinationLanguage: String? = null,
    ) : LanguageResolver.ContentLanguagePreferences

    private fun comment(
        id: String = "c1",
        content: String = "Bonjour",
        parentId: String? = null,
        author: ApiAuthor? = ApiAuthor(id = "u1", username = "alice", displayName = "Alice"),
        translations: Map<String, ApiPostTranslationEntry>? = null,
        likeCount: Int? = null,
        replyCount: Int? = null,
        createdAt: String? = "2026-07-17T10:00:00Z",
    ) = ApiPostComment(
        id = id,
        content = content,
        originalLanguage = "fr",
        parentId = parentId,
        author = author,
        translations = translations,
        likeCount = likeCount,
        replyCount = replyCount,
        createdAt = createdAt,
    )

    @Test
    fun build_prefersDisplayNameThenUsername() {
        assertThat(CommentProjection.build(comment(), Prefs(), null).authorName).isEqualTo("Alice")
        val noDisplay = comment(author = ApiAuthor(id = "u1", username = "alice", displayName = null))
        assertThat(CommentProjection.build(noDisplay, Prefs(), null).authorName).isEqualTo("alice")
    }

    @Test
    fun build_blankAuthorNameBecomesNull() {
        val anon = comment(author = ApiAuthor(id = "u1", username = "  ", displayName = "  "))
        assertThat(CommentProjection.build(anon, Prefs(), null).authorName).isNull()
        val noAuthor = comment(author = null)
        assertThat(CommentProjection.build(noAuthor, Prefs(), null).authorName).isNull()
    }

    @Test
    fun build_resolvesRelativeAvatarAgainstBase() {
        val c = comment(author = ApiAuthor(id = "u1", username = "a", avatar = "/uploads/a.png"))
        val p = CommentProjection.build(c, Prefs(), "https://gate.meeshy.me")
        assertThat(p.authorAvatarUrl).isEqualTo("https://gate.meeshy.me/uploads/a.png")
    }

    @Test
    fun build_keepsAbsoluteAvatarAndNullsBlank() {
        val abs = comment(author = ApiAuthor(id = "u1", username = "a", avatar = "https://cdn/x.png"))
        assertThat(CommentProjection.build(abs, Prefs(), "https://gate").authorAvatarUrl)
            .isEqualTo("https://cdn/x.png")
        val blank = comment(author = ApiAuthor(id = "u1", username = "a", avatar = "  "))
        assertThat(CommentProjection.build(blank, Prefs(), "https://gate").authorAvatarUrl).isNull()
    }

    @Test
    fun build_appliesPrismeTranslation() {
        val c = comment(translations = mapOf("en" to ApiPostTranslationEntry(text = "Hello")))
        val p = CommentProjection.build(c, Prefs(systemLanguage = "en"), null)
        assertThat(p.content).isEqualTo("Hello")
        assertThat(p.isTranslated).isTrue()
    }

    @Test
    fun build_showsOriginalWhenNoPreferredTranslation() {
        val c = comment(translations = mapOf("en" to ApiPostTranslationEntry(text = "Hello")))
        val p = CommentProjection.build(c, Prefs(systemLanguage = "de"), null)
        assertThat(p.content).isEqualTo("Bonjour")
        assertThat(p.isTranslated).isFalse()
    }

    @Test
    fun build_marksReplyWhenParentPresent() {
        assertThat(CommentProjection.build(comment(parentId = "p1"), Prefs(), null).isReply).isTrue()
        assertThat(CommentProjection.build(comment(parentId = "p1"), Prefs(), null).parentId).isEqualTo("p1")
        assertThat(CommentProjection.build(comment(parentId = "  "), Prefs(), null).isReply).isFalse()
        assertThat(CommentProjection.build(comment(parentId = null), Prefs(), null).isReply).isFalse()
    }

    @Test
    fun build_coercesNullCountsToZero() {
        val p = CommentProjection.build(comment(likeCount = null, replyCount = null), Prefs(), null)
        assertThat(p.likeCount).isEqualTo(0)
        assertThat(p.replyCount).isEqualTo(0)
        val counted = CommentProjection.build(comment(likeCount = 3, replyCount = 5), Prefs(), null)
        assertThat(counted.likeCount).isEqualTo(3)
        assertThat(counted.replyCount).isEqualTo(5)
    }

    @Test
    fun build_carriesPendingFlagAndCreatedAt() {
        val pending = CommentProjection.build(comment(), Prefs(), null, isPending = true)
        assertThat(pending.isPending).isTrue()
        assertThat(pending.createdAtIso).isEqualTo("2026-07-17T10:00:00Z")
        assertThat(CommentProjection.build(comment(), Prefs(), null).isPending).isFalse()
    }

    @Test
    fun build_defaultsToNotLikedWithBaseCount() {
        val p = CommentProjection.build(comment(likeCount = 4), Prefs(), null)
        assertThat(p.isLiked).isFalse()
        assertThat(p.likeCount).isEqualTo(4)
    }

    @Test
    fun build_reflectsOptimisticLikeStateAndCount() {
        val liked = CommentLikeState().beginToggle("c1")!!
        val p = CommentProjection.build(comment(id = "c1", likeCount = 2), Prefs(), null, likeState = liked)
        assertThat(p.isLiked).isTrue()
        assertThat(p.likeCount).isEqualTo(3)
    }

    @Test
    fun build_reflectsOptimisticUnlikeCount() {
        val unliked = CommentLikeState()
            .seeded(listOf(ApiPostComment(id = "c1", currentUserReactions = listOf("❤️"))), "❤️")
            .beginToggle("c1")!!
        val p = CommentProjection.build(comment(id = "c1", likeCount = 5), Prefs(), null, likeState = unliked)
        assertThat(p.isLiked).isFalse()
        assertThat(p.likeCount).isEqualTo(4)
    }

    private val enEs = mapOf(
        "en" to ApiPostTranslationEntry(text = "Hello"),
        "es" to ApiPostTranslationEntry(text = "Hola"),
    )

    @Test
    fun build_emptyLanguageStripWhenNotTranslatedForViewer() {
        // No translation targets the viewer's language → Prisme rule 1: original, nothing to explore.
        val c = comment(translations = mapOf("en" to ApiPostTranslationEntry(text = "Hello")))
        assertThat(CommentProjection.build(c, Prefs(systemLanguage = "de"), null).languageStrip).isEmpty()
        // A comment with no translations at all also has no strip.
        assertThat(CommentProjection.build(comment(), Prefs(systemLanguage = "en"), null).languageStrip).isEmpty()
    }

    @Test
    fun build_languageStripMarksActivePreferredWhenTranslated() {
        val c = comment(translations = enEs)
        val strip = CommentProjection.build(c, Prefs(systemLanguage = "en"), null).languageStrip
        assertThat(strip.map { it.code }).contains("fr") // the original is always anchored
        val active = strip.single { it.isActive }
        assertThat(active.code).isEqualTo("en")
        assertThat(strip.single { it.isOriginal }.code).isEqualTo("fr")
    }

    @Test
    fun build_activeLanguageOverrideSwitchesDisplayedContentAndChip() {
        val c = comment(translations = enEs)
        // A viewer configured for en (primary) + es (regional) can explore either; the default is
        // the primary (Hello), and overriding to es — a chip the strip surfaces — shows "Hola".
        val prefs = Prefs(systemLanguage = "en", regionalLanguage = "es")
        assertThat(CommentProjection.build(c, prefs, null).content).isEqualTo("Hello")
        val p = CommentProjection.build(c, prefs, null, activeLanguageCode = "es")
        assertThat(p.content).isEqualTo("Hola")
        assertThat(p.languageStrip.single { it.isActive }.code).isEqualTo("es")
    }

    @Test
    fun build_activeOriginalOverrideShowsOriginalContent() {
        val c = comment(translations = enEs)
        val p = CommentProjection.build(c, Prefs(systemLanguage = "en"), null, activeLanguageCode = "fr")
        assertThat(p.content).isEqualTo("Bonjour")
        assertThat(p.languageStrip.single { it.isActive }.code).isEqualTo("fr")
        // isTranslated reflects the viewer's preference, not the manual override.
        assertThat(p.isTranslated).isTrue()
    }

    @Test
    fun build_unknownOrContentlessOverrideFallsBackToDefault() {
        val c = comment(translations = enEs)
        // "de" has no content on this comment → the override is ignored, default (en) stands.
        val p = CommentProjection.build(c, Prefs(systemLanguage = "en"), null, activeLanguageCode = "de")
        assertThat(p.content).isEqualTo("Hello")
        assertThat(p.languageStrip.single { it.isActive }.code).isEqualTo("en")
    }

    @Test
    fun build_isOwnWhenAuthorMatchesCurrentUser() {
        val c = comment(author = ApiAuthor(id = "u1", username = "alice"))
        assertThat(CommentProjection.build(c, Prefs(), null, currentUserId = "u1").isOwn).isTrue()
    }

    @Test
    fun build_isNotOwnWhenAuthorDiffersOrMissing() {
        val c = comment(author = ApiAuthor(id = "u1", username = "alice"))
        assertThat(CommentProjection.build(c, Prefs(), null, currentUserId = "u2").isOwn).isFalse()
        assertThat(CommentProjection.build(c, Prefs(), null, currentUserId = null).isOwn).isFalse()
        val noAuthor = comment(author = null)
        assertThat(CommentProjection.build(noAuthor, Prefs(), null, currentUserId = "u1").isOwn).isFalse()
    }

    @Test
    fun build_configuredLanguageWithoutContentSurfacesAsATranslatableChip() {
        // Comment is fr, translated to en only; a bilingual (en/es) reader sees es as a
        // request-on-demand chip so the flag strip can trigger the on-demand translation arm.
        val enOnly = comment(translations = mapOf("en" to ApiPostTranslationEntry(text = "Hello")))
        val prefs = Prefs(systemLanguage = "en", regionalLanguage = "es")

        val strip = CommentProjection.build(enOnly, prefs, null).languageStrip

        val es = strip.first { it.code == "es" }
        assertThat(es.isTranslatable).isTrue()
        assertThat(es.isActive).isFalse()
        assertThat(es.isOriginal).isFalse()
    }

    @Test
    fun `the media joined to a comment project in order, a video keeping only its preview still`() {
        val withMedia = comment().copy(
            media = listOf(
                me.meeshy.sdk.model.ApiPostMedia(id = "v", mimeType = "video/mp4", fileUrl = "/u/v.mp4", order = 1),
                me.meeshy.sdk.model.ApiPostMedia(id = "p", mimeType = "image/jpeg", fileUrl = "/u/p.jpg", order = 0),
            ),
        )
        val media = CommentProjection.build(withMedia, Prefs(systemLanguage = "fr"), "https://gate.meeshy.me").media
        assertThat(media.map { it.id }).containsExactly("p", "v").inOrder()
        assertThat(media.first().thumbnailUrl).endsWith("/u/p.jpg")
        assertThat(media.last().isVideo).isTrue()
        assertThat(media.last().thumbnailUrl).isNull()
    }

    @Test
    fun `a voice comment projects as audio, with its file and length and no still`() {
        val withMedia = comment().copy(
            media = listOf(me.meeshy.sdk.model.ApiPostMedia(id = "a", mimeType = "audio/mp4", fileUrl = "/u/a.m4a", duration = 12_000)),
        )
        val piece = CommentProjection.build(withMedia, Prefs(systemLanguage = "fr"), "https://gate.meeshy.me").media.single()
        assertThat(piece.isAudio).isTrue()
        assertThat(piece.isVideo).isFalse()
        assertThat(piece.thumbnailUrl).isNull()
        assertThat(piece.url).endsWith("/u/a.m4a")
        assertThat(piece.durationMillis).isEqualTo(12_000)
    }

    @Test
    fun `the media of a comment carry their full file, size and length for the full screen`() {
        val withMedia = comment().copy(
            media = listOf(
                me.meeshy.sdk.model.ApiPostMedia(
                    id = "v", mimeType = "video/mp4", fileUrl = "/u/v.mp4", thumbnailUrl = "/u/v.jpg",
                    width = 720, height = 1280, duration = 12_500,
                ),
            ),
        )
        val piece = CommentProjection.build(withMedia, Prefs(systemLanguage = "fr"), "https://gate.meeshy.me").media.single()
        assertThat(piece.url).endsWith("/u/v.mp4")
        assertThat(piece.url).startsWith("https://")
        assertThat(piece.width).isEqualTo(720)
        assertThat(piece.height).isEqualTo(1280)
        assertThat(piece.durationMillis).isEqualTo(12_500)
    }

    @Test
    fun `a comment without text renders no body, one with text does`() {
        val voice = comment().copy(
            content = "",
            media = listOf(me.meeshy.sdk.model.ApiPostMedia(id = "a", mimeType = "audio/mp4", fileUrl = "/u/a.m4a")),
        )
        assertThat(CommentProjection.build(voice, Prefs(systemLanguage = "fr"), "https://gate.meeshy.me").hasBody).isFalse()
        assertThat(CommentProjection.build(comment(), Prefs(systemLanguage = "fr"), "https://gate.meeshy.me").hasBody).isTrue()
    }

    @Test
    fun `a blurred comment with a permanent effect is projected veiled and dressed, its other bits dropped (#14385)`() {
        val flags = (me.meeshy.sdk.model.MessageEffectFlags.BLURRED or me.meeshy.sdk.model.MessageEffectFlags.SPARKLE or me.meeshy.sdk.model.MessageEffectFlags.CONFETTI).toInt()
        val row = CommentProjection.build(comment().copy(effectFlags = flags), Prefs(), null)

        assertThat(row.isBlurred).isTrue()
        assertThat(row.effects.flags).isEqualTo(me.meeshy.sdk.model.MessageEffectFlags.BLURRED or me.meeshy.sdk.model.MessageEffectFlags.SPARKLE)
        assertThat(CommentProjection.build(comment(), Prefs(), null).isBlurred).isFalse()
    }

    @Test
    fun `a joined file is projected as a file with its name and size, never as a thumbnail (#14386)`() {
        val pdf = me.meeshy.sdk.model.ApiPostMedia(id = "f1", originalName = "devis.pdf", mimeType = "application/pdf", fileSize = 2048, fileUrl = "/u/devis.pdf")
        val row = CommentProjection.build(comment().copy(media = listOf(pdf)), Prefs(), "https://gate.meeshy.me")

        val piece = row.media.single()
        assertThat(piece.isFile).isTrue()
        assertThat(piece.fileName).isEqualTo("devis.pdf")
        assertThat(piece.fileSize).isEqualTo(2048)
        assertThat(piece.thumbnailUrl).isNull()
        assertThat(piece.url).isNotNull()
    }

    @Test
    fun `a photo served without a type stays a photo (#14386)`() {
        val photo = me.meeshy.sdk.model.ApiPostMedia(id = "p1", fileUrl = "/u/p.jpg")
        val piece = CommentProjection.build(comment().copy(media = listOf(photo)), Prefs(), "https://gate.meeshy.me").media.single()

        assertThat(piece.isFile).isFalse()
        assertThat(piece.thumbnailUrl).isNotNull()
    }

    @Test
    fun `a joined place is projected as its map card, named or by coordinates (#14387)`() {
        val named = me.meeshy.sdk.model.SharedPlace(latitude = 48.85, longitude = 2.35, name = "Café de Flore", address = "172 bd Saint-Germain")
        val place = CommentProjection.build(comment().copy(location = named), Prefs(), null).place

        assertThat(place).isEqualTo(FeedLocationPresentation(label = "Café de Flore", latitude = 48.85, longitude = 2.35))
        val pin = me.meeshy.sdk.model.SharedPlace(latitude = 1.0, longitude = 2.0)
        assertThat(CommentProjection.build(comment().copy(location = pin), Prefs(), null).place?.label).isNull()
        assertThat(CommentProjection.build(comment(), Prefs(), null).place).isNull()
    }
}
