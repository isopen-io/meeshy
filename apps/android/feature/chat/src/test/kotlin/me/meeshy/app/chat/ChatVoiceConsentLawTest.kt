package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.emptyFlow
import me.meeshy.sdk.model.MessageTranscriptionFiche
import me.meeshy.sdk.model.MessageTranscriptionFiche.Request
import me.meeshy.sdk.model.composer.PendingAttachment
import me.meeshy.sdk.model.composer.PendingAttachmentType
import me.meeshy.sdk.model.composer.PendingAttachmentsState
import me.meeshy.ui.component.bubble.BubbleAudio
import org.junit.Test

/** Ce que le fil produit pour la note de consentement vocal et le popup d'envoi (#16420). */
class ChatVoiceConsentLawTest {

    private val now = "2026-11-05T10:00:00Z"

    @Test
    fun `mon propre vocal porte le consentement manquant`() {
        val mine = voiceMessage("m1", now, voice("a1"), isOutgoing = true)

        assertThat(mine.withVoiceConsent(missing = true).voiceConsentMissing).isTrue()
    }

    @Test
    fun `le vocal d'un autre ne porte jamais la note`() {
        val theirs = voiceMessage("m1", now, voice("a1"), isOutgoing = false)

        assertThat(theirs.withVoiceConsent(missing = true)).isSameInstanceAs(theirs)
    }

    @Test
    fun `un message sans audio reste la meme bulle`() {
        val text = voiceMessage("m1", now, isOutgoing = true)

        assertThat(text.withVoiceConsent(missing = true)).isSameInstanceAs(text)
    }

    @Test
    fun `le consentement donne retire la note de mon vocal`() {
        val flagged = voiceMessage("m1", now, voice("a1"), isOutgoing = true).withVoiceConsent(missing = true)

        assertThat(flagged.withVoiceConsent(missing = false).voiceConsentMissing).isFalse()
    }

    @Test
    fun `une bulle deja a jour n'est pas recopiee`() {
        val mine = voiceMessage("m1", now, voice("a1"), isOutgoing = true)

        assertThat(mine.withVoiceConsent(missing = false)).isSameInstanceAs(mine)
    }

    @Test
    fun `un fil chiffre de bout en bout n'offre aucune transcription du serveur`() {
        val requests = object : ChatTranscriptionRequests {
            override fun stateOf(messageId: String, audio: BubbleAudio) = emptyFlow<Request>()
            override fun request(messageId: String, audio: BubbleAudio) = Unit
        }

        assertThat(requests.offeredIn(isEndToEnd = true)).isNull()
        assertThat(requests.offeredIn(isEndToEnd = false)).isSameInstanceAs(requests)
    }

    @Test
    fun `la fiche d'un fil chiffre de bout en bout ne demande rien au serveur`() {
        val empty = MessageTranscriptionFiche.State.Empty(media = emptyList(), transcribable = "a1", request = Request.IDLE)

        assertThat(empty.offeredIn(isEndToEnd = true)).isEqualTo(empty.copy(transcribable = null))
        assertThat(empty.offeredIn(isEndToEnd = false)).isEqualTo(empty)
    }

    private fun pending(type: PendingAttachmentType) = PendingAttachment(id = type.name, type = type, fileName = null)

    @Test
    fun `le plateau porte un audio des qu'une piece est un vocal`() {
        assertThat(PendingAttachmentsState(listOf(pending(PendingAttachmentType.IMAGE), pending(PendingAttachmentType.AUDIO))).hasAudio).isTrue()
        assertThat(PendingAttachmentsState(listOf(pending(PendingAttachmentType.IMAGE))).hasAudio).isFalse()
        assertThat(PendingAttachmentsState().hasAudio).isFalse()
    }
}
