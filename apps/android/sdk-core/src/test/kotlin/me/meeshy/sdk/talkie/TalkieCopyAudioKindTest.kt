package me.meeshy.sdk.talkie

import com.google.common.truth.Truth.assertThat
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.media.AudioCaptureProvenance
import me.meeshy.sdk.model.media.UploadProvenance
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.session.SessionRepository
import org.junit.Test

class TalkieCopyAudioKindTest {

    @Test
    fun `la copie vocale d'un talkie se declare capture et talkie, au televersement comme dans la bulle`() = runTest {
        val uploads = mockk<MediaUploadQueue>(relaxed = true)
        val messages = mockk<MessageRepository>(relaxed = true)
        val session = mockk<SessionRepository>()
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "zoe", systemLanguage = "fr"))
        val ports = LiveTalkieCopyPorts(mockk<ConversationRepository>(relaxed = true), messages, uploads, mockk<OutboxRepository>(relaxed = true), session)
        val file = java.io.File.createTempFile("talkie-copy", ".m4a").apply { writeBytes(byteArrayOf(1, 2, 3)) }

        assertThat(ports.enqueue(file, 9_000L, "c1", "cid_1", "talkie_2026-12-01_1405.m4a")).isTrue()

        val provenance = slot<UploadProvenance>()
        coVerify { uploads.enqueueAs(any(), any(), any(), "c1", any(), capture(provenance)) }
        assertThat(provenance.captured).isEqualTo(AudioCaptureProvenance.TALKIE)
        val attachments = slot<List<ApiMessageAttachment>>()
        coVerify {
            messages.sendOptimistic(
                conversationId = "c1", content = any(), originalLanguage = any(), sender = any(),
                messageType = any(), attachmentUploadCmids = any(), attachments = capture(attachments), clientMessageId = "cid_1",
            )
        }
        assertThat(attachments.captured.single().audioKind).isEqualTo("talkie")
        assertThat(attachments.captured.single().origin).isEqualTo("captured")
    }
}
