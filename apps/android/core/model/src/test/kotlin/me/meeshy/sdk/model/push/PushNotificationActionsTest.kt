package me.meeshy.sdk.model.push

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class PushNotificationActionsTest {

    private fun message(
        type: String = "new_message",
        conversationId: String? = "6501a1b2c3d4e5f607182930",
        notificationLocKey: String? = null,
        effectFlags: Int? = null,
        ephemeralDuration: Int? = null,
    ) = PushPayload(
        type = type,
        conversationId = conversationId,
        notificationLocKey = notificationLocKey,
        effectFlags = effectFlags,
        ephemeralDuration = ephemeralDuration,
    )

    @Test
    fun `un message de conversation offre repondre et marquer comme lu`() {
        listOf("new_message", "message_reply", "reply", "user_mentioned", "mention", "message_forwarded").forEach { type ->
            assertThat(PushNotificationActions.offer(message(type = type)))
                .isEqualTo(PushActionOffer(reply = true, markRead = true))
        }
    }

    @Test
    fun `un message protege n offre aucune action`() {
        assertThat(PushNotificationActions.offer(message(notificationLocKey = "encrypted"))).isEqualTo(PushActionOffer.NONE)
        assertThat(PushNotificationActions.offer(message(effectFlags = 0b001))).isEqualTo(PushActionOffer.NONE)
        assertThat(PushNotificationActions.offer(message(ephemeralDuration = 30))).isEqualTo(PushActionOffer.NONE)
    }

    @Test
    fun `sans conversation lisible aucune action`() {
        assertThat(PushNotificationActions.offer(message(conversationId = null))).isEqualTo(PushActionOffer.NONE)
        assertThat(PushNotificationActions.offer(message(conversationId = "../etc"))).isEqualTo(PushActionOffer.NONE)
    }

    @Test
    fun `un type social ou de compte n offre pas de reponse`() {
        assertThat(PushNotificationActions.offer(message(type = "post_comment"))).isEqualTo(PushActionOffer.NONE)
        assertThat(PushNotificationActions.offer(message(type = "login_new_device"))).isEqualTo(PushActionOffer.NONE)
    }

    @Test
    fun `l expediteur prend le nom d affichage puis le pseudo puis le titre`() {
        assertThat(PushNotificationActions.senderName(PushPayload(senderDisplayName = "Ana", senderUsername = "ana_b", title = "T"))).isEqualTo("Ana")
        assertThat(PushNotificationActions.senderName(PushPayload(senderUsername = "ana_b", title = "T"))).isEqualTo("ana_b")
        assertThat(PushNotificationActions.senderName(PushPayload(title = "T"))).isEqualTo("T")
        assertThat(PushNotificationActions.senderName(PushPayload())).isNull()
    }

    @Test
    fun `la date du message est celle du serveur sinon l instant de reception`() {
        assertThat(PushNotificationActions.timestampMillis(PushPayload(createdAt = "2026-10-27T10:00:00.000Z"), nowMillis = 5L))
            .isEqualTo(1_793_095_200_000L)
        assertThat(PushNotificationActions.timestampMillis(PushPayload(createdAt = "pas une date"), nowMillis = 5L)).isEqualTo(5L)
        assertThat(PushNotificationActions.timestampMillis(PushPayload(), nowMillis = 7L)).isEqualTo(7L)
    }

    private val postId = "6501a1b2c3d4e5f607182931"

    @Test
    fun `une conversation verrouillee par code n offre aucune action rapide`() {
        assertThat(PushNotificationActions.offer(message(), conversationLocked = true)).isEqualTo(PushActionOffer.NONE)
        assertThat(PushNotificationActions.offer(message(), conversationLocked = false).any).isTrue()
    }

    @Test
    fun `les six types commentables offrent commenter quand la charge porte un post`() {
        listOf("post_comment", "comment_reply", "story_new_comment", "story_thread_reply", "friend_story_comment", "friend_new_post").forEach { type ->
            assertThat(PushNotificationActions.offer(PushPayload(type = type, postId = postId)))
                .isEqualTo(PushActionOffer(reply = false, markRead = false, comment = true))
        }
    }

    @Test
    fun `une reaction un j aime ou une humeur n offrent pas commenter, ni un commentaire sans post`() {
        listOf("post_like", "story_reaction", "status_reaction", "new_story").forEach {
            assertThat(PushNotificationActions.offer(PushPayload(type = it, postId = postId))).isEqualTo(PushActionOffer.NONE)
        }
        assertThat(PushNotificationActions.offer(PushPayload(type = "post_comment"))).isEqualTo(PushActionOffer.NONE)
        assertThat(PushNotificationActions.offer(PushPayload(type = "post_comment", postId = "../x"))).isEqualTo(PushActionOffer.NONE)
    }

    @Test
    fun `un commentaire de fil repond a celui de la notification, une publication d ami commente a la racine`() {
        listOf("post_comment", "comment_reply", "story_new_comment", "story_thread_reply", "friend_story_comment").forEach {
            assertThat(PushNotificationActions.threadedParentCommentId(it, "c1")).isEqualTo("c1")
        }
        assertThat(PushNotificationActions.threadedParentCommentId("friend_new_post", "c1")).isNull()
        assertThat(PushNotificationActions.threadedParentCommentId("post_comment", null)).isNull()
        assertThat(PushNotificationActions.threadedParentCommentId("post_comment", " ")).isNull()
    }

    private val conversationId = "6501a1b2c3d4e5f607182930"

    private fun missed(
        type: String = "missed_call",
        conversationId: String? = this.conversationId,
        isVideo: Boolean? = false,
        conversationType: String? = "direct",
        conversationTitle: String? = null,
        senderDisplayName: String? = "Awa",
        senderUsername: String? = "awa_b",
    ) = PushPayload(
        type = type,
        conversationId = conversationId,
        isVideo = isVideo,
        conversationType = conversationType,
        conversationTitle = conversationTitle,
        senderDisplayName = senderDisplayName,
        senderUsername = senderUsername,
        senderId = "u1",
    )

    @Test
    fun `un appel manque offre rappeler avec le media et l appelant`() {
        listOf("missed_call", "CALL_MISSED", "call_declined").forEach { type ->
            assertThat(PushNotificationActions.offer(missed(type = type, isVideo = true)))
                .isEqualTo(
                    PushActionOffer(
                        reply = false,
                        markRead = false,
                        callBack = PushCallBack(conversationId = conversationId, isVideo = true, name = "Awa", isGroup = false),
                    ),
                )
        }
    }

    @Test
    fun `un media absent de la charge rappelle en audio, un nom absent passe au pseudo puis a rien`() {
        assertThat(PushNotificationActions.offer(missed(isVideo = null)).callBack?.isVideo).isFalse()
        assertThat(PushNotificationActions.offer(missed(senderDisplayName = null)).callBack?.name).isEqualTo("awa_b")
        assertThat(PushNotificationActions.offer(missed(senderDisplayName = null, senderUsername = null)).callBack?.name).isNull()
    }

    @Test
    fun `un appel manque de groupe rappelle la conversation sous son titre, comme iOS`() {
        val offer = PushNotificationActions.offer(missed(conversationType = "group", conversationTitle = "Les amis"))

        assertThat(offer.callBack)
            .isEqualTo(PushCallBack(conversationId = conversationId, isVideo = false, name = "Les amis", isGroup = true))
    }

    @Test
    fun `un appel manque sans conversation lisible n offre rien`() {
        assertThat(PushNotificationActions.offer(missed(conversationId = null))).isEqualTo(PushActionOffer.NONE)
        assertThat(PushNotificationActions.offer(missed(conversationId = "../etc"))).isEqualTo(PushActionOffer.NONE)
    }

    @Test
    fun `une conversation verrouillee par code n offre pas de rappel`() {
        assertThat(PushNotificationActions.offer(missed(), conversationLocked = true)).isEqualTo(PushActionOffer.NONE)
        assertThat(PushNotificationActions.offer(PushPayload(type = "post_comment", postId = "p1", conversationId = "c1"), conversationLocked = true))
            .isEqualTo(PushActionOffer.NONE)
    }

    @Test
    fun `seuls les appels sans reponse offrent le rappel`() {
        listOf("incoming_call", "call_ended", "call_recording_ready", "new_message").forEach {
            assertThat(PushNotificationActions.offer(missed(type = it)).callBack).isNull()
        }
    }
}
