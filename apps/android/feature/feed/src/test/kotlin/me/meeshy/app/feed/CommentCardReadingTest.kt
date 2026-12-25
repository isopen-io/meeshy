package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiAttachmentTranscription
import me.meeshy.sdk.model.ApiAttachmentTranslation
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.TranscriptionSegment
import me.meeshy.sdk.model.card.PostCommentCardComposition
import me.meeshy.sdk.model.card.PostCommentCardLabels
import me.meeshy.sdk.model.card.PostCommentCardMediaKind
import me.meeshy.sdk.model.card.PostCommentCardPart
import me.meeshy.sdk.translation.AutomaticTranslationRule
import org.junit.Rule
import org.junit.Test

/**
 * #13922 — ce que le fil remet à la composition de la carte d'un commentaire (iOS `PostCommentCardSource.reading`) : le
 * texte que la rangée visée AFFICHE, le fil servi par le Prisme, le post tel qu'il est servi, son audience et ses médias.
 */
class CommentCardReadingTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule()

    private val labels = PostCommentCardLabels(thread = "Fil de commentaires", folded = { "+$it réponses" })
    private val reader = MeeshyUser(id = "me", username = "moi", displayName = "Moi", systemLanguage = "fr")

    private fun post(visibility: String? = "PUBLIC", media: List<ApiPostMedia>? = null) = ApiPost(
        id = "p1",
        type = "POST",
        visibility = visibility,
        content = "Sunset in Dakar",
        createdAt = "2026-10-31T10:00:00.000Z",
        author = ApiAuthor(id = "awa", username = "awa", displayName = "Awa"),
        media = media,
    )

    private fun comment(id: String, content: String, minute: Int, parent: String? = null, flags: Int? = null, french: String? = null) = ApiPostComment(
        id = id,
        content = content,
        originalLanguage = "en",
        parentId = parent,
        translations = french?.let { mapOf("fr" to ApiPostTranslationEntry(text = it)) },
        effectFlags = flags,
        createdAt = "2026-10-31T10:%02d:00.000Z".format(minute),
        author = ApiAuthor(id = id.uppercase(), username = id, displayName = id.replaceFirstChar { it.uppercase() }),
    )

    private val root = comment("bob", "Beautiful!", 1, french = "Magnifique !")
    private val reply = comment("cleo", "Where were you?", 2, parent = "bob", french = "Tu étais où ?")

    @Test
    fun `the support carries its served text, its audience and the media a card can name`() {
        val media = listOf(
            ApiPostMedia(id = "v", mimeType = "video/mp4", order = 1),
            ApiPostMedia(id = "doc", mimeType = "application/pdf", order = 2),
            ApiPostMedia(id = "i", mimeType = "image/jpeg", order = 0),
        )
        val support = CommentCardReading.support(post(visibility = "FRIENDS", media = media), servedText = "Coucher de soleil à Dakar", preferences = reader)

        assertThat(support.text).isEqualTo("Coucher de soleil à Dakar")
        assertThat(support.visibility).isEqualTo("FRIENDS")
        assertThat(support.media.map { it.id to it.kind }).containsExactly("i" to PostCommentCardMediaKind.IMAGE, "v" to PostCommentCardMediaKind.VIDEO).inOrder()
    }

    @Test
    fun `the targeted comment reads as its row shows it, the thread through the Prisme`() {
        val source = CommentCardReading.source(
            target = reply, shownText = "Where were you?", loaded = listOf(root, reply), pending = emptySet(),
            support = CommentCardReading.support(post(), "Coucher de soleil à Dakar", preferences = reader), viewer = reader, preferences = reader,
        )
        val card = PostCommentCardComposition.cardOf(source, labels)

        assertThat(card?.quoted).isEqualTo(PostCommentCardPart("Bob", "Magnifique !", "bob"))
        assertThat(card?.reply).isEqualTo(PostCommentCardPart("Cleo", "Where were you?", "cleo"))
        assertThat(source.thread.map { it.id }).containsExactly("bob")
        assertThat(source.viewer.displayName).isEqualTo("Moi")
    }

    @Test
    fun `a pending or protected comment never images, and a restricted post stays off the card`() {
        val support = CommentCardReading.support(post(visibility = "PRIVATE"), "Coucher de soleil", preferences = reader)
        val pending = CommentCardReading.source(root, null, listOf(root), pending = setOf("bob"), support = null, viewer = reader, preferences = reader)
        val viewOnce = comment("eve", "Secret", 3, flags = 4)
        val restricted = CommentCardReading.source(root, null, listOf(root), emptySet(), support, reader, reader)

        assertThat(PostCommentCardComposition.cardOf(pending, labels)).isNull()
        assertThat(PostCommentCardComposition.cardOf(CommentCardReading.source(viewOnce, null, listOf(viewOnce), emptySet(), null, reader, reader), labels)).isNull()
        assertThat(PostCommentCardComposition.cardOf(restricted, labels)?.quoted).isNull()
        assertThat(PostCommentCardComposition.withheldByAudience(restricted)).isTrue()
    }

    @Test
    fun `the support's media carry their file, their poster and their sides, as the gateway serves them`() {
        val media = listOf(
            ApiPostMedia(id = "i", mimeType = "image/jpeg", fileUrl = "/api/v1/attachments/file/i.jpg", width = 1080, height = 1350, order = 0),
            ApiPostMedia(
                id = "v", mimeType = "video/mp4", fileUrl = "https://cdn.test/v.mp4", thumbnailUrl = "https://cdn.test/v.jpg",
                width = 1920, height = 1080, order = 1,
            ),
        )
        val support = CommentCardReading.support(post(media = media), "Coucher de soleil", preferences = reader)

        assertThat(support.media.map { it.url }).containsExactly("/api/v1/attachments/file/i.jpg", "https://cdn.test/v.mp4").inOrder()
        assertThat(support.media.map { it.posterUrl }).containsExactly(null, "https://cdn.test/v.jpg").inOrder()
        assertThat(support.media.map { it.width to it.height }).containsExactly(1080 to 1350, 1920 to 1080).inOrder()
    }

    @Test
    fun `a comment's pieces carry their file, a blank one none`() {
        val withPhotos = comment("dan", "", 4).copy(
            media = listOf(
                ApiPostMedia(id = "far", mimeType = "image/jpeg", fileUrl = "https://cdn.test/far.jpg", order = 0),
                ApiPostMedia(id = "blank", mimeType = "image/jpeg", fileUrl = " ", order = 1),
            ),
        )
        val source = CommentCardReading.source(withPhotos, null, listOf(withPhotos), emptySet(), null, reader, reader)

        assertThat(source.target.media.map { it.id to it.url }).containsExactly("far" to "https://cdn.test/far.jpg", "blank" to null).inOrder()
    }

    @Test
    fun `a sound leaves with the track the reader hears and the words of that track`() {
        val voice = ApiPostMedia(
            id = "a", mimeType = "audio/m4a", fileUrl = "https://cdn.test/en.m4a", originalName = "note.m4a", duration = 12_000, order = 0,
            transcription = ApiAttachmentTranscription(text = "Hello", language = "en", segments = listOf(TranscriptionSegment("Hello", 0.0, 1.0))),
            translations = mapOf("fr" to ApiAttachmentTranslation(transcription = "Bonjour", url = "https://cdn.test/fr.m4a", durationMs = 14_000)),
        )
        fun heardBy(language: String) = CommentCardReading.support(
            post(media = listOf(voice)), "", preferences = MeeshyUser(id = "me", username = "moi", systemLanguage = language),
        ).media.single()

        val french = heardBy("fr")
        assertThat(french.url to french.transcript).isEqualTo("https://cdn.test/fr.m4a" to "Bonjour")
        assertThat(french.durationSeconds).isEqualTo(14.0)
        assertThat(french.cues).isEmpty()

        val english = heardBy("en")
        assertThat(english.url to english.transcript).isEqualTo("https://cdn.test/en.m4a" to "Hello")
        assertThat(english.durationSeconds).isEqualTo(12.0)
        assertThat(english.cues.single().end).isEqualTo(1.0)
        assertThat(english.name).isEqualTo("note.m4a")
    }

    @Test
    fun `a film says how long it lasts, in seconds`() {
        val film = ApiPostMedia(id = "v", mimeType = "video/mp4", fileUrl = "https://cdn.test/v.mp4", duration = 24_500)
        assertThat(CommentCardReading.support(post(media = listOf(film)), "", preferences = reader).media.single().durationSeconds).isEqualTo(24.5)
    }
}
