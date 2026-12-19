package me.meeshy.sdk.model.voicemail

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiNotification
import me.meeshy.sdk.model.BannerFraming
import me.meeshy.sdk.model.FocusFilterSnapshot
import me.meeshy.sdk.model.MeeshyNotificationCategory
import me.meeshy.sdk.model.MeeshyNotificationType
import me.meeshy.sdk.model.MinimalMessageSeed
import me.meeshy.sdk.model.NotificationBannerFraming
import me.meeshy.sdk.model.NotificationFilterCategory
import me.meeshy.sdk.model.NotificationGlyph
import me.meeshy.sdk.model.NotificationTypeToggle
import me.meeshy.sdk.model.UserNotificationPreferences
import me.meeshy.sdk.model.notificationTypeAccentHex
import me.meeshy.sdk.model.notificationTypeGlyph
import me.meeshy.sdk.model.push.PushChannelPlan
import me.meeshy.sdk.model.push.PushMessageRef
import me.meeshy.sdk.model.push.PushNotificationActions
import me.meeshy.sdk.model.push.PushPayload
import me.meeshy.sdk.model.push.PushPrefetchPolicy
import me.meeshy.sdk.model.push.PushPresentationText
import me.meeshy.sdk.model.push.PushTapDestination
import org.junit.Test

/**
 * #21239 — une messagerie laissée après un appel manqué (`voicemail`, #21180) est un MESSAGE : la cloche et le toast
 * la rangent parmi les messages avec l'icône de messagerie, son toucher ouvre la conversation sur le vocal, et la
 * bannière posée sous `voicemail` reçoit l'accusé de remise, la réponse en ligne et le pré-enregistrement d'un
 * `new_message`. Seul `voicemailEnabled` la gouverne.
 */
class VoicemailNotificationTest {

    private val conversationId = "507f1f77bcf86cd799439011"
    private val messageId = "507f1f77bcf86cd799439012"

    private fun voicemailPush() = PushPayload(
        notificationId = "507f1f77bcf86cd799439013",
        type = "voicemail",
        conversationId = conversationId,
        messageId = messageId,
        senderId = "507f1f77bcf86cd799439014",
        body = "Message après un appel manqué",
    )

    private fun voicemailRow(read: Boolean = false) = ApiNotification(
        id = "n-voicemail",
        type = "voicemail",
        state = me.meeshy.sdk.model.NotificationState(isRead = read),
    )

    @Test
    fun `the wire type voicemail is known, never read as system`() {
        assertThat(MeeshyNotificationType.fromWire("voicemail")).isEqualTo(MeeshyNotificationType.VOICEMAIL)
        assertThat(voicemailRow().notificationType).isEqualTo(MeeshyNotificationType.VOICEMAIL)
    }

    @Test
    fun `the bell ranges it among messages, not calls`() {
        assertThat(NotificationFilterCategory.MESSAGES.matches("voicemail")).isTrue()
        assertThat(NotificationFilterCategory.CALLS.matches("voicemail")).isFalse()
    }

    @Test
    fun `a read voicemail row is consumed like a read message`() {
        assertThat(NotificationFilterCategory.isConsumed(voicemailRow(read = true))).isTrue()
    }

    @Test
    fun `the row and the toast wear the message accent and the voicemail glyph`() {
        assertThat(notificationTypeAccentHex("voicemail")).isEqualTo(notificationTypeAccentHex("new_message"))
        assertThat(notificationTypeGlyph("voicemail")).isEqualTo(NotificationGlyph.VOICEMAIL)
    }

    @Test
    fun `the toast frames it as a conversation message`() {
        assertThat(NotificationBannerFraming.framing("voicemail")).isEqualTo(BannerFraming.CONVERSATION)
    }

    @Test
    fun `only voicemailEnabled governs it`() {
        val all = UserNotificationPreferences()
        assertThat(NotificationTypeToggle.isEnabled("voicemail", all)).isTrue()
        assertThat(NotificationTypeToggle.isEnabled("voicemail", all.copy(voicemailEnabled = false))).isFalse()
        assertThat(NotificationTypeToggle.isEnabled("voicemail", all.copy(newMessageEnabled = false, missedCallEnabled = false))).isTrue()
    }

    @Test
    fun `Do Not Disturb treats it as a message of its conversation`() {
        val priority = FocusFilterSnapshot.fromInterruptionFilter(FocusFilterSnapshot.INTERRUPTION_FILTER_PRIORITY)
        assertThat(priority.allows("voicemail", isDirectConversation = true)).isTrue()
        val none = FocusFilterSnapshot.fromInterruptionFilter(FocusFilterSnapshot.INTERRUPTION_FILTER_NONE)
        assertThat(none.allows("voicemail", isDirectConversation = true)).isFalse()
    }

    @Test
    fun `its banner lands on the message channel, the audio category when the push says audio`() {
        assertThat(MeeshyNotificationCategory.of(type = "voicemail")).isEqualTo(MeeshyNotificationCategory.MESSAGE)
        assertThat(MeeshyNotificationCategory.of(type = "voicemail", audio = true)).isEqualTo(MeeshyNotificationCategory.AUDIO)
        assertThat(PushChannelPlan.assign("voicemail")).isEqualTo(PushChannelPlan.assign("new_message"))
    }

    @Test
    fun `the tap opens the conversation on the voice message`() {
        assertThat(PushTapDestination.resolve(voicemailPush()))
            .isEqualTo(PushTapDestination.Conversation(conversationId, messageId))
    }

    @Test
    fun `its arrival prefetches the message and acknowledges delivery`() {
        val plan = PushPrefetchPolicy.plan(voicemailPush())
        val ref = PushMessageRef(conversationId, messageId)
        assertThat(PushPrefetchPolicy.announcesMessageArrival("voicemail")).isTrue()
        assertThat(plan.message).isEqualTo(ref)
        assertThat(plan.deliveryReceipt).isEqualTo(ref)
    }

    @Test
    fun `its banner offers reply and the message presentation`() {
        assertThat(PushNotificationActions.isMessage(voicemailPush())).isTrue()
        assertThat(PushPresentationText.concerns(voicemailPush())).isTrue()
    }

    @Test
    fun `its push seeds the message before the conversation opens`() {
        val seed = MinimalMessageSeed.fromPush(voicemailPush())
        assertThat(seed?.id).isEqualTo(messageId)
        assertThat(seed?.conversationId).isEqualTo(conversationId)
    }
}
