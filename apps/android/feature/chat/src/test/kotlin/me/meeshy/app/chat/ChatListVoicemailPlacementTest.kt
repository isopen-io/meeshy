package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import java.time.ZoneOffset
import me.meeshy.sdk.model.CallSummaryMetadata
import me.meeshy.ui.component.bubble.BubbleContent
import org.junit.Test

/**
 * **LA MESSAGERIE SE RANGE SOUS SON APPEL** (#21264, planche `docs/product/planche-origine-et-audios.html`) — le vocal
 * laissé après un appel manqué se lit juste sous le résumé de CET appel, même quand un autre message est arrivé entre
 * les deux ; sans résumé chargé, il reste à son heure. Même loi que le web (`voicemail-placement.ts`).
 */
class ChatListVoicemailPlacementTest {

    private val zone = ZoneOffset.UTC

    private fun message(id: String, at: String, followedCallId: String? = null) = BubbleContent(
        messageId = id,
        text = "",
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = null,
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = at,
        followedCallId = followedCallId,
    )

    private fun callNotice(id: String, at: String, callId: String) = message(id, at).copy(
        text = "Appel audio manqué",
        isSystem = true,
        quotedNoticeText = "Appel audio manqué · 10:00",
        callSummary = CallSummaryMetadata(
            callId = callId,
            initiatorId = "caller",
            callType = CallSummaryMetadata.MediaType.AUDIO,
            outcome = CallSummaryMetadata.Outcome.MISSED,
            durationSeconds = 0,
            bytesTotal = null,
            bytesEstimated = false,
            networkQuality = null,
        ),
    )

    private fun ids(items: List<ChatListItem>) = items.filterIsInstance<ChatListItem.Message>().map { it.bubble.messageId }

    @Test
    fun `un message arrive entre l'appel et la messagerie passe apres elle`() {
        val items = buildChatListItems(
            listOf(
                callNotice("call", "2026-12-01T10:00:00Z", "c-1"),
                message("other", "2026-12-01T10:00:20Z"),
                message("vm", "2026-12-01T10:01:30Z", followedCallId = "c-1"),
            ),
            zone,
        )

        assertThat(ids(items)).containsExactly("call", "vm", "other").inOrder()
    }

    @Test
    fun `la messagerie rangee dit sous quel appel elle se range`() {
        val items = buildChatListItems(
            listOf(callNotice("call", "2026-12-01T10:00:00Z", "c-1"), message("vm", "2026-12-01T10:01:30Z", followedCallId = "c-1")),
            zone,
        )

        val voicemail = items.filterIsInstance<ChatListItem.Message>().single { it.bubble.messageId == "vm" }
        val call = items.filterIsInstance<ChatListItem.Message>().single { it.bubble.messageId == "call" }
        assertThat(voicemail.leftAfterCall).isEqualTo("Appel audio manqué · 10:00")
        assertThat(call.leftAfterCall).isNull()
    }

    @Test
    fun `sans le resume de son appel, la messagerie reste a son heure et ne se dit rattachee a rien`() {
        val items = buildChatListItems(
            listOf(
                callNotice("call", "2026-12-01T09:00:00Z", "c-other"),
                message("other", "2026-12-01T10:00:20Z"),
                message("vm", "2026-12-01T10:01:30Z", followedCallId = "c-1"),
            ),
            zone,
        )

        assertThat(ids(items)).containsExactly("call", "other", "vm").inOrder()
        assertThat(items.filterIsInstance<ChatListItem.Message>().all { it.leftAfterCall == null }).isTrue()
    }

    @Test
    fun `plusieurs messageries du meme appel gardent leur ordre d'arrivee sous lui`() {
        val items = buildChatListItems(
            listOf(
                callNotice("call", "2026-12-01T10:00:00Z", "c-1"),
                message("other", "2026-12-01T10:00:20Z"),
                message("vm1", "2026-12-01T10:01:30Z", followedCallId = "c-1"),
                message("vm2", "2026-12-01T10:02:30Z", followedCallId = "c-1"),
            ),
            zone,
        )

        assertThat(ids(items)).containsExactly("call", "vm1", "vm2", "other").inOrder()
    }

    @Test
    fun `une messagerie laissee apres minuit suit son appel sans rouvrir de jour`() {
        val items = buildChatListItems(
            listOf(
                callNotice("call", "2026-11-30T23:55:00Z", "c-1"),
                message("other", "2026-11-30T23:58:00Z"),
                message("vm", "2026-12-01T00:04:00Z", followedCallId = "c-1"),
                message("next", "2026-12-01T08:00:00Z"),
            ),
            zone,
        )

        assertThat(items.map { if (it is ChatListItem.Message) it.bubble.messageId else "day" })
            .containsExactly("day", "call", "vm", "other", "day", "next").inOrder()
    }

    @Test
    fun `le separateur des non lus se pose encore au-dessus de la messagerie rangee`() {
        val items = buildChatListItems(
            listOf(
                callNotice("call", "2026-12-01T10:00:00Z", "c-1"),
                message("other", "2026-12-01T10:00:20Z"),
                message("vm", "2026-12-01T10:01:30Z", followedCallId = "c-1"),
            ),
            zone,
            firstUnreadId = "vm",
        )

        val vmIndex = items.indexOfFirst { it is ChatListItem.Message && it.bubble.messageId == "vm" }
        assertThat(items[vmIndex - 1]).isInstanceOf(ChatListItem.UnreadSeparator::class.java)
    }
}
