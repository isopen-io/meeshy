package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversationLastMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.sdk.model.media.MediaKindLabel.Kind
import me.meeshy.sdk.model.media.MediaKindStrings
import org.junit.Test

class LastMessagePreviewAudioKindTest {
    private val strings = object : MediaKindStrings {
        override fun name(kind: Kind) = "n:$kind"
        override fun summary(kind: Kind) = if (kind == Kind.AUDIO) "🎙️ Message vocal" else "s:$kind"
        override val voiceMessage = "Message vocal"
        override fun voiceRecording(formattedDuration: String) = formattedDuration
        override fun audioSummary(presentation: AudioPresentation, fileName: String?) = when (presentation) {
            AudioPresentation.VOICE -> "🎙️ Message vocal"
            AudioPresentation.FILE -> "🎵 ${fileName ?: "Fichier audio"}"
            AudioPresentation.TALKIE -> "📻 Talkie"
            AudioPresentation.VOICEMAIL -> "☎ Message après un appel manqué"
        }
    }

    private val labels = LastMessagePreviewLabels(
        photo = "", video = "", voice = "", file = "", location = "", none = "-",
        you = "Vous", senderFormat = "%1\$s : %2\$s", draftPrefix = "D ",
    ).withMediaKinds(strings)

    private fun audio(kind: String?, name: String? = "talkie_2026-12-01_1405.m4a") = ApiConversationLastMessage(
        id = "m1",
        content = "",
        senderId = "zoe",
        senderName = "Zoé",
        messageType = "audio",
        attachments = listOf(ApiMessageAttachment(id = "a1", mimeType = "audio/mp4", originalName = name, audioKind = kind)),
    )

    private fun line(message: ApiConversationLastMessage, showSender: Boolean = false) =
        lastMessagePreview(message, currentUserId = "me", showSender = showSender, labels = labels)

    @Test
    fun `la ligne dit talkie, messagerie ou le nom du fichier quand la nature est declaree`() {
        assertThat(line(audio("talkie"))).isEqualTo("📻 Talkie")
        assertThat(line(audio("voicemail"))).isEqualTo("☎ Message après un appel manqué")
        assertThat(line(audio("file", name = "Réunion budget 2027.m4a"))).isEqualTo("🎵 Réunion budget 2027.m4a")
        assertThat(line(audio("talkie"), showSender = true)).isEqualTo("Zoé : 📻 Talkie")
    }

    @Test
    fun `un vocal ou un audio sans nature reste un message vocal`() {
        assertThat(line(audio("voice"))).isEqualTo("🎙️ Message vocal")
        assertThat(line(audio(null))).isEqualTo("🎙️ Message vocal")
        assertThat(line(audio("from-the-future"))).isEqualTo("🎙️ Message vocal")
        assertThat(line(audio(null).copy(attachments = null))).isEqualTo("🎙️ Message vocal")
    }

    @Test
    fun `des libelles sans table de natures gardent le message vocal`() {
        val bare = LastMessagePreviewLabels(
            photo = "", video = "", voice = "🎙️ Message vocal", file = "", location = "", none = "-",
            you = "Vous", senderFormat = "%1\$s : %2\$s", draftPrefix = "D ",
        )
        assertThat(lastMessagePreview(audio("talkie"), "me", showSender = false, labels = bare)).isEqualTo("🎙️ Message vocal")
    }
}
