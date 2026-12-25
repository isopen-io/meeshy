package me.meeshy.ui.component.bubble

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageReplyPreview
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.ApiTextTranslation
import me.meeshy.sdk.model.MessageEffectFlags
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Test

private data class ReaderPrefs(
    override val systemLanguage: String?,
    override val regionalLanguage: String? = null,
    override val customDestinationLanguage: String? = null,
) : LanguageResolver.ContentLanguagePreferences

private val photo = ApiMessageAttachment(
    id = "p1",
    mimeType = "image/jpeg",
    fileUrl = "https://cdn.example/full.jpg",
    thumbnailUrl = "https://cdn.example/thumb.jpg",
)

private val clip = ApiMessageAttachment(
    id = "v1",
    mimeType = "video/mp4",
    fileUrl = "https://cdn.example/clip.mp4",
    thumbnailUrl = "https://cdn.example/poster.jpg",
    isViewOnce = false,
    isBlurred = false,
)

private fun replyingTo(quoted: ApiMessageReplyPreview, prefs: ReaderPrefs = ReaderPrefs("fr")) =
    BubbleContentBuilder.build(
        ApiMessage(id = "m1", conversationId = "c1", senderId = "me", content = "ok", replyTo = quoted),
        currentUserId = "me",
        preferences = prefs,
    )

private fun json(raw: String): JsonObject = Json.parseToJsonElement(raw).jsonObject

private const val MISSED_CALL =
    """{"kind":"call","callId":"c-1","initiatorId":"ama","callType":"audio","outcome":"missed","durationSeconds":0,"bytesTotal":null,"bytesEstimated":false,"networkQuality":null}"""

class BubbleQuotedReplyTest {

    @Test
    fun `a quoted missed call speaks the reader language and his point of view, never the french fallback`() {
        val content = replyingTo(
            ApiMessageReplyPreview(id = "q", content = "Appel manqué", notice = json(MISSED_CALL)),
            ReaderPrefs("en"),
        )

        assertThat(content.replyToText).isEqualTo("Missed call")
    }

    @Test
    fun `a quoted notice served by an older gateway keeps its content`() {
        val content = replyingTo(ApiMessageReplyPreview(id = "q", content = "Appel manqué"), ReaderPrefs("en"))

        assertThat(content.replyToText).isEqualTo("Appel manqué")
    }

    @Test
    fun `a quotable notice bubble carries its quote in the reader language, an ordinary message none`() {
        val notice = BubbleContentBuilder.build(
            ApiMessage(
                id = "n1", conversationId = "c1", senderId = "ama", content = "Appel manqué",
                messageSource = "system", messageType = "system", metadata = json(MISSED_CALL),
            ),
            currentUserId = "me",
            preferences = ReaderPrefs("de"),
        )
        val ordinary = replyingTo(ApiMessageReplyPreview(id = "q", content = "hi"))

        assertThat(notice.quotedNoticeText).isEqualTo("Verpasster Anruf")
        assertThat(ordinary.quotedNoticeText).isNull()
    }

    @Test
    fun `a quoted view-once photo shows only the protection placeholder and no thumbnail`() {
        val content = replyingTo(
            ApiMessageReplyPreview(id = "q", content = "secret", isViewOnce = true, attachments = listOf(photo)),
        )

        assertThat(content.replyToText).isEqualTo("👁️ 🖼️")
        assertThat(content.replyToThumbnailUrl).isNull()
        assertThat(content.replyToMediaKind).isEqualTo(ReplyMediaKind.None)
    }

    @Test
    fun `a quoted blurred text declared only by the effect bitfield is masked`() {
        val content = replyingTo(
            ApiMessageReplyPreview(id = "q", content = "secret", effectFlags = MessageEffectFlags.BLURRED),
        )

        assertThat(content.replyToText).isEqualTo("🌫️ 💬")
    }

    @Test
    fun `a quoted encrypted voice note says it is locked audio`() {
        val content = replyingTo(
            ApiMessageReplyPreview(
                id = "q",
                content = "cipher",
                isEncrypted = true,
                attachments = listOf(ApiMessageAttachment(id = "a", mimeType = "audio/m4a")),
            ),
        )

        assertThat(content.replyToText).isEqualTo("🔒 🎵")
    }

    @Test
    fun `a quoted ephemeral message stays readable in the thread`() {
        val content = replyingTo(
            ApiMessageReplyPreview(id = "q", content = "bientôt parti", expiresAt = "2099-01-01T00:00:00Z"),
        )

        assertThat(content.replyToText).isEqualTo("bientôt parti")
    }

    @Test
    fun `the quoted text is served in the reader language by the prism`() {
        val content = replyingTo(
            ApiMessageReplyPreview(
                id = "q",
                content = "Hello",
                originalLanguage = "en",
                translations = listOf(ApiTextTranslation(targetLanguage = "fr", translatedContent = "Bonjour")),
            ),
        )

        assertThat(content.replyToText).isEqualTo("Bonjour")
    }

    @Test
    fun `a lower rank translation is served when the primary language has none`() {
        val content = replyingTo(
            ApiMessageReplyPreview(
                id = "q",
                content = "Hola",
                originalLanguage = "es",
                translations = listOf(ApiTextTranslation(targetLanguage = "en", translatedContent = "Hello")),
            ),
            prefs = ReaderPrefs(systemLanguage = "fr", regionalLanguage = "en"),
        )

        assertThat(content.replyToText).isEqualTo("Hello")
    }

    @Test
    fun `an encrypted translation is never served as the quoted text`() {
        val content = replyingTo(
            ApiMessageReplyPreview(
                id = "q",
                content = "Hello",
                originalLanguage = "en",
                translations = listOf(
                    ApiTextTranslation(targetLanguage = "fr", translatedContent = "x9f3==", isEncrypted = true),
                ),
            ),
        )

        assertThat(content.replyToText).isEqualTo("Hello")
    }

    @Test
    fun `a quoted message in the reader language stays original even with a foreign translation`() {
        val content = replyingTo(
            ApiMessageReplyPreview(
                id = "q",
                content = "Salut",
                originalLanguage = "fr",
                translations = listOf(ApiTextTranslation(targetLanguage = "en", translatedContent = "Hi")),
            ),
        )

        assertThat(content.replyToText).isEqualTo("Salut")
    }

    @Test
    fun `the quoted author falls back to the sender display name then username`() {
        val withDisplay = replyingTo(
            ApiMessageReplyPreview(id = "q", content = "x", sender = ApiMessageSender(displayName = "Zoé", username = "zoe")),
        )
        val withUsername = replyingTo(
            ApiMessageReplyPreview(id = "q", content = "x", sender = ApiMessageSender(username = "zoe")),
        )

        assertThat(withDisplay.replyToSenderName).isEqualTo("Zoé")
        assertThat(withUsername.replyToSenderName).isEqualTo("zoe")
    }

    @Test
    fun `an unprotected quoted photo keeps its thumbnail`() {
        val content = replyingTo(ApiMessageReplyPreview(id = "q", content = "", attachments = listOf(photo)))

        assertThat(content.replyToMediaKind).isEqualTo(ReplyMediaKind.Image)
        assertThat(content.replyToThumbnailUrl).isEqualTo("https://cdn.example/thumb.jpg")
    }

    @Test
    fun `a quoted video shows its poster, never its file`() {
        val content = replyingTo(ApiMessageReplyPreview(id = "q", content = "", attachments = listOf(clip)))

        assertThat(content.replyToMediaKind).isEqualTo(ReplyMediaKind.Video)
        assertThat(content.replyToThumbnailUrl).isEqualTo("https://cdn.example/poster.jpg")
    }

    @Test
    fun `a quoted video without a poster is still a video, with no thumbnail`() {
        val content = replyingTo(
            ApiMessageReplyPreview(id = "q", content = "", attachments = listOf(clip.copy(thumbnailUrl = null))),
        )

        assertThat(content.replyToMediaKind).isEqualTo(ReplyMediaKind.Video)
        assertThat(content.replyToThumbnailUrl).isNull()
    }

    @Test
    fun `a quoted protected message carrying a video shows neither kind nor poster`() {
        val content = replyingTo(
            ApiMessageReplyPreview(id = "q", content = "secret", isViewOnce = true, attachments = listOf(clip)),
        )

        assertThat(content.replyToMediaKind).isEqualTo(ReplyMediaKind.None)
        assertThat(content.replyToThumbnailUrl).isNull()
    }

    @Test
    fun `a quoted video whose piece is protected, or says nothing, serves no poster`() {
        val masked = replyingTo(
            ApiMessageReplyPreview(id = "q", content = "", attachments = listOf(clip.copy(isBlurred = true))),
        )
        val silent = replyingTo(
            ApiMessageReplyPreview(id = "q", content = "", attachments = listOf(clip.copy(isViewOnce = null, isBlurred = null))),
        )

        assertThat(masked.replyToThumbnailUrl).isNull()
        assertThat(silent.replyToThumbnailUrl).isNull()
    }

    @Test
    fun `without a named piece the quote prefers a photo, then a video, then the first piece`() {
        val file = ApiMessageAttachment(id = "f1", mimeType = "application/pdf", fileUrl = "https://cdn.example/a.pdf")
        val photoFirst = replyingTo(ApiMessageReplyPreview(id = "q", content = "", attachments = listOf(file, clip, photo)))
        val videoNext = replyingTo(ApiMessageReplyPreview(id = "q", content = "", attachments = listOf(file, clip)))

        assertThat(photoFirst.replyToMediaKind).isEqualTo(ReplyMediaKind.Image)
        assertThat(videoNext.replyToMediaKind).isEqualTo(ReplyMediaKind.Video)
    }

    @Test
    fun `une reponse dont le cite n'est plus la garde son texte, sans citation (26334)`() {
        val alone = BubbleContentBuilder.build(
            ApiMessage(id = "m1", conversationId = "c1", senderId = "awa", content = "d'accord", replyToId = "q"),
            currentUserId = "me",
            preferences = ReaderPrefs("fr"),
        )

        assertThat(alone.text).isEqualTo("d'accord")
        assertThat(alone.isDeleted).isFalse()
        assertThat(alone.replyToId).isNull()
        assertThat(alone.replyToText).isNull()
        assertThat(alone.replyToDeleted).isFalse()
    }

    @Test
    fun `la citation d'un message arrive au bout de sa duree s'en va, celle d'un message supprime le dit (26334)`() {
        val ended = replyingTo(
            ApiMessageReplyPreview(
                id = "q",
                senderId = "me",
                deletedAt = "2026-12-24T10:00:00.000Z",
                expiresAt = "2026-12-24T10:00:00.000Z",
            ),
        )
        val deleted = replyingTo(ApiMessageReplyPreview(id = "q", senderId = "me", deletedAt = "2026-12-24T10:00:00.000Z"))

        assertThat(ended.replyToId).isNull()
        assertThat(ended.replyToText).isNull()
        assertThat(ended.replyToDeleted).isFalse()
        assertThat(ended.replyToIsMe).isFalse()
        assertThat(deleted.replyToId).isEqualTo("q")
        assertThat(deleted.replyToDeleted).isTrue()
    }
}
