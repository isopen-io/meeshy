package me.meeshy.app.chat.suggestedreplies

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import me.meeshy.sdk.model.CallSummaryMetadata
import me.meeshy.sdk.model.MessageSourceKind
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyItemKind
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyNature
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyRole
import me.meeshy.ui.component.bubble.BubbleAudio
import me.meeshy.ui.component.bubble.BubbleBlurRevealSpec
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleImage
import me.meeshy.ui.component.bubble.BubbleLocation
import org.junit.Test

/**
 * L'adaptateur du fil (#22909) : la loi lit le texte SERVI par la projection qui alimente la bulle — la traduction montrée,
 * la transcription servie — jamais un original que le lecteur ne voit pas, et l'état réel du protégé.
 */
class SuggestedRepliesThreadTest {

    private fun bubble(
        id: String = "m1",
        text: String = "Tu viens ce soir ?",
        isOutgoing: Boolean = false,
        originalText: String? = null,
        build: BubbleContent.() -> BubbleContent = { this },
    ) = BubbleContent(
        messageId = id,
        text = text,
        isOutgoing = isOutgoing,
        isTranslated = originalText != null,
        originalText = originalText,
        senderName = "Alice",
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = null,
        senderId = "u1",
        originalLanguage = "en",
    ).build()

    @Test
    fun `a received message is read in the version the bubble serves, with its language`() {
        val item = SuggestedRepliesThread.item(
            bubble(text = "Tu viens ce soir ?", originalText = "Are you coming tonight?") { copy(displayedLanguage = "fr") },
            viewerUsername = "me",
        )

        assertThat(item.role).isEqualTo(SuggestedReplyRole.Other)
        assertThat(item.text).isEqualTo("Tu viens ce soir ?")
        assertThat(item.language).isEqualTo("fr")
        assertThat(item.speaker).isEqualTo("u1")
        assertThat(item.nature).isEqualTo(SuggestedReplyNature.Ordinary)
    }

    @Test
    fun `an untranslated message keeps its own language`() {
        assertThat(SuggestedRepliesThread.item(bubble(text = "Coming tonight?"), viewerUsername = null).language).isEqualTo("en")
    }

    @Test
    fun `my messages, notices and platform messages take their role`() {
        assertThat(SuggestedRepliesThread.item(bubble(isOutgoing = true), null).role).isEqualTo(SuggestedReplyRole.Me)
        assertThat(SuggestedRepliesThread.item(bubble { copy(isSystem = true) }, null).role).isEqualTo(SuggestedReplyRole.System)
        assertThat(SuggestedRepliesThread.item(bubble { copy(sourceKind = MessageSourceKind.Ads) }, null).role).isEqualTo(SuggestedReplyRole.System)
    }

    @Test
    fun `a missed incoming call is a turn of the caller, a missed outgoing call is mine`() {
        val missed = CallSummaryMetadata(
            callId = "c1",
            initiatorId = "u1",
            callType = CallSummaryMetadata.MediaType.AUDIO,
            outcome = CallSummaryMetadata.Outcome.MISSED,
            durationSeconds = 0,
            bytesTotal = null,
            bytesEstimated = false,
            networkQuality = null,
        )
        val incoming = SuggestedRepliesThread.item(bubble(text = "") { copy(isSystem = true, callSummary = missed) }, null)
        assertThat(incoming.role).isEqualTo(SuggestedReplyRole.Other)
        assertThat(incoming.kind).isEqualTo(SuggestedReplyItemKind.MissedCall)

        val outgoing = SuggestedRepliesThread.item(bubble(text = "") { copy(isSystem = true, callSummary = missed, callIsOutgoing = true) }, null)
        assertThat(outgoing.role).isEqualTo(SuggestedReplyRole.Me)
    }

    @Test
    fun `a voice message is read through its served transcription and duration`() {
        val voice = BubbleAudio(
            attachmentId = "a1",
            durationSeconds = 12,
            transcriptionText = "On se voit demain",
            transcriptionLanguage = "fr",
        )
        val item = SuggestedRepliesThread.item(bubble(text = "") { copy(audios = listOf(voice)) }, null)

        assertThat(item.kind).isEqualTo(SuggestedReplyItemKind.Voice)
        assertThat(item.text).isEqualTo("On se voit demain")
        assertThat(item.language).isEqualTo("fr")
        assertThat(item.durationSeconds).isEqualTo(12.0)

        val file = BubbleAudio(attachmentId = "a2", presentation = AudioPresentation.FILE)
        assertThat(SuggestedRepliesThread.item(bubble(text = "") { copy(audios = listOf(file)) }, null).kind).isEqualTo(SuggestedReplyItemKind.File)
    }

    @Test
    fun `a photo or a place takes its kind, its caption stays its text`() {
        val photo = SuggestedRepliesThread.item(bubble(text = "Regarde") { copy(images = listOf(BubbleImage(attachmentId = "i1", url = "https://x/i.jpg"))) }, null)
        assertThat(photo.kind).isEqualTo(SuggestedReplyItemKind.Image)
        assertThat(photo.text).isEqualTo("Regarde")

        val place = SuggestedRepliesThread.item(bubble(text = "") { copy(locations = listOf(BubbleLocation(attachmentId = "l1"))) }, null)
        assertThat(place.kind).isEqualTo(SuggestedReplyItemKind.Location)
    }

    @Test
    fun `the protected nature comes from the bubble, and a view-once is not counted as blurred`() {
        val viewOnce = SuggestedRepliesThread.item(bubble { copy(isViewOnce = true, blurReveal = BubbleBlurRevealSpec(isViewOnce = true)) }, null)
        assertThat(viewOnce.nature).isEqualTo(SuggestedReplyNature.ViewOnce)
        assertThat(viewOnce.blurred).isFalse()

        assertThat(SuggestedRepliesThread.item(bubble { copy(isAfterRead = true) }, null).nature).isEqualTo(SuggestedReplyNature.AfterReadFlame)
        val flame = SuggestedRepliesThread.item(bubble { copy(expiresAtIso = "2027-01-15T10:00:00Z") }, null)
        assertThat(flame.nature).isEqualTo(SuggestedReplyNature.TimedFlame)
        assertThat(flame.expiresAt).isEqualTo(Instant.parse("2027-01-15T10:00:00Z").toEpochMilli())

        assertThat(SuggestedRepliesThread.item(bubble { copy(isBlurred = true) }, null).blurred).isTrue()
        assertThat(SuggestedRepliesThread.item(bubble { copy(blurReveal = BubbleBlurRevealSpec(isViewOnce = false)) }, null).blurred).isTrue()
        assertThat(SuggestedRepliesThread.item(bubble { copy(isEndToEndSealed = true) }, null).endToEnd).isTrue()
        assertThat(SuggestedRepliesThread.item(bubble { copy(isEndToEndOpened = true) }, null).endToEnd).isTrue()
        assertThat(SuggestedRepliesThread.item(bubble { copy(isDeleted = true) }, null).deleted).isTrue()
    }

    @Test
    fun `an unreadable expiry is read as already expired`() {
        assertThat(SuggestedRepliesThread.item(bubble { copy(expiresAtIso = "demain") }, null).expiresAt).isEqualTo(0L)
    }

    @Test
    fun `a reply to me or a mention of my pseudo addresses me`() {
        assertThat(SuggestedRepliesThread.item(bubble { copy(replyToIsMe = true) }, "me").addressesMe).isTrue()
        assertThat(SuggestedRepliesThread.item(bubble { copy(servedMentionNames = mapOf("Bob" to "Bob B.")) }, "bob").addressesMe).isTrue()
        assertThat(SuggestedRepliesThread.item(bubble { copy(servedMentionNames = mapOf("carol" to "Carol")) }, "bob").addressesMe).isFalse()
        assertThat(SuggestedRepliesThread.item(bubble(), null).addressesMe).isFalse()
    }

    @Test
    fun `only the messages opened on this device count as decrypted`() {
        val bubbles = listOf(bubble("a") { copy(isEndToEndOpened = true) }, bubble("b") { copy(isEndToEndSealed = true) }, bubble("c"))

        assertThat(SuggestedRepliesThread.decrypted(bubbles)).containsExactly("a")
    }

    @Test
    fun `the thread keeps the newest bubbles, oldest first`() {
        val bubbles = (1..100).map { bubble("m$it") }

        val items = SuggestedRepliesThread.items(bubbles, null)

        assertThat(items).hasSize(SuggestedRepliesThread.TAIL)
        assertThat(items.last().id).isEqualTo("m100")
        assertThat(items.first().id).isEqualTo("m${100 - SuggestedRepliesThread.TAIL + 1}")
    }
}
