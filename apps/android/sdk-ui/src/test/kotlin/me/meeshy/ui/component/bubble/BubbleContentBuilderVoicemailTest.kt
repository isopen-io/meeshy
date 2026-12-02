package me.meeshy.ui.component.bubble

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import org.junit.Test

/** La bulle d'une messagerie d'appel manqué sait quel appel elle suit (#21264), et rien d'autre ne le prétend. */
class BubbleContentBuilderVoicemailTest {

    private val prefs = object : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = "fr"
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private fun piece(audioKind: String?, callId: String?) = ApiMessageAttachment(
        id = "a1",
        mimeType = "audio/mp4",
        fileUrl = "https://cdn.meeshy.me/a1.m4a",
        audioKind = audioKind,
        voicemailCallId = callId,
    )

    private fun built(vararg pieces: ApiMessageAttachment, deletedAt: String? = null) = BubbleContentBuilder.build(
        ApiMessage(
            id = "m1",
            conversationId = "c1",
            senderId = "other",
            content = "",
            originalLanguage = "fr",
            deletedAt = deletedAt,
            attachments = pieces.toList(),
        ),
        currentUserId = "me",
        preferences = prefs,
    )

    @Test
    fun `une messagerie admise dit l'appel qu'elle suit`() {
        assertThat(built(piece("voicemail", "call-1")).followedCallId).isEqualTo("call-1")
    }

    @Test
    fun `un vocal ordinaire ne suit aucun appel, meme s'il porte un identifiant`() {
        assertThat(built(piece("voice", "call-1")).followedCallId).isNull()
    }

    @Test
    fun `une messagerie sans appel servi ne suit rien`() {
        assertThat(built(piece("voicemail", null)).followedCallId).isNull()
        assertThat(built(piece("voicemail", "  ")).followedCallId).isNull()
    }

    @Test
    fun `une messagerie supprimee reste a son heure`() {
        assertThat(built(piece("voicemail", "call-1"), deletedAt = "2026-12-01T10:05:00Z").followedCallId).isNull()
    }
}
