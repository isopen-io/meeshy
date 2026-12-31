package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiAttachmentTranscription
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageReplyPreview
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.ui.component.bubble.BubbleContentBuilder
import org.junit.Test

/**
 * #6122 — le bandeau de réponse et la citation posée disent la même chose d'une pièce : rien d'un message éphémère, même
 * quand son décompte n'a pas démarré et qu'aucune date n'est servie. Le texte écrit d'un éphémère reste cité.
 */
class ComposerReplyBannerEphemeralTest {

    private object French : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String = "fr"
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private val voice = ApiMessageAttachment(
        id = "v1", mimeType = "audio/mp4", fileUrl = "https://cdn.example/v1.m4a", isViewOnce = false, isBlurred = false,
        transcription = ApiAttachmentTranscription(transcribedText = "La réunion se déplace", language = "fr"),
    )
    private val document = ApiMessageAttachment(
        id = "f1", mimeType = "application/pdf", originalName = "Devis.pdf", fileUrl = "https://cdn.example/f1",
        isViewOnce = false, isBlurred = false,
    )

    private fun quoted(
        piece: ApiMessageAttachment,
        content: String = "",
        flags: Long? = null,
        duration: Int? = null,
        expiresAt: String? = null,
    ) = ApiMessage(
        id = "q", conversationId = "c1", senderId = "awa", content = content, attachments = listOf(piece),
        effectFlags = flags?.toInt(), ephemeralDuration = duration, expiresAt = expiresAt,
    )

    /** Ce que dit le bandeau avant l'envoi. */
    private fun bannerOf(message: ApiMessage): String? =
        ComposerReplyBanner.of(BubbleContentBuilder.build(message, currentUserId = "me", preferences = French)).preview?.ifEmpty { null }

    /** Ce que dit la citation, une fois la réponse partie : le même message, tel que la passerelle le sert en cité. */
    private fun quoteOf(message: ApiMessage): String? = BubbleContentBuilder.build(
        ApiMessage(
            id = "m1", conversationId = "c1", senderId = "me", content = "ok",
            replyTo = ApiMessageReplyPreview(
                id = message.id, content = message.content.orEmpty(), attachments = message.attachments,
                effectFlags = message.effectFlags?.toLong(), ephemeralDuration = message.ephemeralDuration, expiresAt = message.expiresAt,
            ),
        ),
        currentUserId = "me", preferences = French,
    ).replyToText?.ifEmpty { null }

    private fun assertBothSay(expected: String?, message: ApiMessage) {
        assertThat(bannerOf(message)).isEqualTo(expected)
        assertThat(quoteOf(message)).isEqualTo(expected)
    }

    @Test
    fun `le seul bit ephemere, sans date, ferme la piece`() {
        assertBothSay(null, quoted(voice, flags = MessageEffectFlags.EPHEMERAL))
        assertBothSay(null, quoted(document, flags = MessageEffectFlags.EPHEMERAL))
    }

    @Test
    fun `le seul bit apres lecture, sans date, ferme la piece`() {
        assertBothSay(null, quoted(voice, flags = MessageEffectFlags.EPHEMERAL_AFTER_READ))
        assertBothSay(null, quoted(document, flags = MessageEffectFlags.EPHEMERAL_AFTER_READ))
    }

    @Test
    fun `une duree sans date, ou une date sans duree, ferme la piece`() {
        assertBothSay(null, quoted(voice, duration = 30))
        assertBothSay(null, quoted(document, duration = 30))
        assertBothSay(null, quoted(voice, expiresAt = "2099-01-01T00:00:00Z"))
        assertBothSay(null, quoted(document, expiresAt = "2099-01-01T00:00:00Z"))
    }

    @Test
    fun `des bits ephemeres sur la seule piece la ferment`() {
        assertBothSay(null, quoted(voice.copy(effectFlags = MessageEffectFlags.EPHEMERAL)))
        assertBothSay(null, quoted(document.copy(effectFlags = MessageEffectFlags.EPHEMERAL_AFTER_READ)))
    }

    @Test
    fun `le texte ecrit d'un ephemere reste cite`() =
        assertBothSay("Écoute la fin", quoted(voice, content = "Écoute la fin", flags = MessageEffectFlags.EPHEMERAL, duration = 30))

    @Test
    fun `un message ordinaire dit toujours sa transcription et son nom`() {
        assertBothSay("La réunion se déplace", quoted(voice, flags = 0L))
        assertBothSay("Devis.pdf", quoted(document, flags = 0L))
    }
}
