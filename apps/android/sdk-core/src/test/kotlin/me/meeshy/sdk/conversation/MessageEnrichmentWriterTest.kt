package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiTextTranslation
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Characterisation of what the Prisme adds to a cached message, as it behaved inside the
 * monolithic repository: socket-pushed derived server truth merged into the
 * row, idempotently, with no outbox.
 */
@RunWith(RobolectricTestRunner::class)
class MessageEnrichmentWriterTest {

    private fun writer(harness: MessageCollaboratorHarness) =
        MessageEnrichmentWriter(harness.updater)

    private fun message(id: String = "m1") =
        ApiMessage(
            id = id,
            conversationId = "c1",
            content = "hello",
            originalLanguage = "en",
            createdAt = "2026-06-01T10:00:00Z",
        )

    private fun audioMessage(id: String = "m1") =
        message(id).copy(attachments = listOf(ApiMessageAttachment(id = "a1", mimeType = "audio/m4a")))

    @Test
    fun `a pushed translation lands in the cached message without an outbox row`() = runHarnessTest { harness ->
        harness.seedSynced(message())

        writer(harness).applyTranslation("m1", "fr", "Bonjour")

        assertThat(harness.cachedMessage("m1").translations.single { it.targetLanguage == "fr" }.translatedContent)
            .isEqualTo("Bonjour")
        assertThat(harness.outbox.deliverable("message:c1")).isEmpty()
    }

    @Test
    fun `a pushed translation replaces the one already held for the same language`() = runHarnessTest { harness ->
        harness.seedSynced(
            message().copy(translations = listOf(ApiTextTranslation(targetLanguage = "fr", translatedContent = "Salut"))),
        )

        writer(harness).applyTranslation("m1", "fr", "Bonjour")

        assertThat(harness.cachedMessage("m1").translations.map { it.translatedContent }).containsExactly("Bonjour")
    }

    @Test
    fun `a pushed translation is inert on an unknown message or a blank text`() = runHarnessTest { harness ->
        harness.seedSynced(message())
        val writer = writer(harness)

        writer.applyTranslation("ghost", "fr", "Bonjour")
        writer.applyTranslation("m1", "fr", "   ")

        assertThat(harness.database.messageDao().find("ghost")).isNull()
        assertThat(harness.cachedMessage("m1").translations).isEmpty()
    }

    @Test
    fun `a pushed transcription lands on the audio attachment`() = runHarnessTest { harness ->
        harness.seedSynced(audioMessage())

        writer(harness).applyTranscription("m1", "a1", "Hello there", "en", 0.9, 4200L)

        val transcription = harness.cachedMessage("m1").attachments.single().transcription
        assertThat(transcription?.text).isEqualTo("Hello there")
        assertThat(transcription?.language).isEqualTo("en")
    }

    @Test
    fun `a pushed transcription without an attachment id falls back to the single audio attachment`() =
        runHarnessTest { harness ->
            harness.seedSynced(audioMessage())

            writer(harness).applyTranscription("m1", null, "Voice note", null, null, null)

            assertThat(harness.cachedMessage("m1").attachments.single().transcription?.text).isEqualTo("Voice note")
        }

    @Test
    fun `a pushed transcription is inert on an unknown message or a blank text`() = runHarnessTest { harness ->
        harness.seedSynced(audioMessage())
        val writer = writer(harness)

        writer.applyTranscription("ghost", "a1", "Hello", "en", null, null)
        writer.applyTranscription("m1", "a1", "   ", "en", null, null)

        assertThat(harness.database.messageDao().find("ghost")).isNull()
        assertThat(harness.cachedMessage("m1").attachments.single().transcription).isNull()
    }

    @Test
    fun `a pushed voice translation lands on the audio attachment`() = runHarnessTest { harness ->
        harness.seedSynced(audioMessage())

        writer(harness).applyAudioTranslation(
            messageId = "m1",
            attachmentId = "a1",
            language = "fr",
            url = "https://cdn/fr.m4a",
            transcription = "bonjour",
            durationMs = 1100L,
            format = "m4a",
            cloned = true,
            quality = 0.8,
            voiceModelId = "vm1",
            ttsModel = "chatterbox",
        )

        val translation = harness.cachedMessage("m1").attachments.single().translations!!.getValue("fr")
        assertThat(translation.url).isEqualTo("https://cdn/fr.m4a")
        assertThat(translation.transcription).isEqualTo("bonjour")
        assertThat(translation.cloned).isTrue()
        assertThat(harness.outbox.deliverable("message:c1")).isEmpty()
    }
}
