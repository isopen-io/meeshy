package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.LocalSendState
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.ApiTextTranslation
import org.junit.Test

class ConversationPreviewMessagesTest {

    private val labels = LastMessagePreviewLabels(
        photo = "📷 Photo",
        video = "🎬 Vidéo",
        voice = "🎵 Message vocal",
        file = "📎 Fichier",
        location = "📍 Localisation",
        none = "Aucun message",
        you = "Vous",
        senderFormat = "%1\$s : %2\$s",
        draftPrefix = "Brouillon : ",
        expired = "Message expiré",
        hidden = "Message masqué",
        viewOnce = "Vue unique",
    )

    private fun local(
        id: String = "m1",
        content: String = "Salut !",
        senderId: String? = "other",
        senderName: String? = "Alice",
        messageType: String = "text",
        translations: List<ApiTextTranslation> = emptyList(),
        sendState: LocalSendState = LocalSendState.SYNCED,
    ) = LocalMessage(
        message = ApiMessage(
            id = id,
            conversationId = "c1",
            senderId = senderId,
            content = content,
            messageType = messageType,
            sender = senderName?.let { ApiMessageSender(displayName = it) },
            translations = translations,
        ),
        sendState = sendState,
    )

    private fun prefs(system: String? = null) = object : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = system
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    @Test
    fun `an empty list of messages yields an empty list of lines`() {
        assertThat(previewLines(emptyList(), currentUserId = "me", showSender = false, prefs = null, labels = labels))
            .isEmpty()
    }

    @Test
    fun `each message becomes one formatted line, in the same order`() {
        val lines = previewLines(
            listOf(local(id = "m1", content = "Salut"), local(id = "m2", content = "Ça va ?")),
            currentUserId = "me",
            showSender = false,
            prefs = null,
            labels = labels,
        )

        assertThat(lines).containsExactly("Salut", "Ça va ?").inOrder()
    }

    @Test
    fun `showSender true prefixes the sender name, mirroring the row preview`() {
        val lines = previewLines(
            listOf(local(senderId = "other", senderName = "Alice", content = "Salut")),
            currentUserId = "me",
            showSender = true,
            prefs = null,
            labels = labels,
        )

        assertThat(lines).containsExactly("Alice : Salut")
    }

    @Test
    fun `my own message is prefixed with the you label`() {
        val lines = previewLines(
            listOf(local(senderId = "me", senderName = "Me", content = "Salut")),
            currentUserId = "me",
            showSender = true,
            prefs = null,
            labels = labels,
        )

        assertThat(lines).containsExactly("Vous : Salut")
    }

    @Test
    fun `a media message with no caption falls back to its type label`() {
        val lines = previewLines(
            listOf(local(content = "", messageType = "audio")),
            currentUserId = "me",
            showSender = false,
            prefs = null,
            labels = labels,
        )

        assertThat(lines).containsExactly("🎵 Message vocal")
    }

    @Test
    fun `the Prisme preferred translation wins over the original content`() {
        val lines = previewLines(
            listOf(
                local(
                    content = "Hello",
                    translations = listOf(ApiTextTranslation(targetLanguage = "fr", translatedContent = "Bonjour")),
                ),
            ),
            currentUserId = "me",
            showSender = false,
            prefs = prefs(system = "fr"),
            labels = labels,
        )

        assertThat(lines).containsExactly("Bonjour")
    }

    @Test
    fun `no matching translation shows the original content, never a mismatched one`() {
        val lines = previewLines(
            listOf(
                local(
                    content = "Hello",
                    translations = listOf(ApiTextTranslation(targetLanguage = "es", translatedContent = "Hola")),
                ),
            ),
            currentUserId = "me",
            showSender = false,
            prefs = prefs(system = "fr"),
            labels = labels,
        )

        assertThat(lines).containsExactly("Hello")
    }

    @Test
    fun `a null preferences argument resolves as no in-app preference configured`() {
        val lines = previewLines(
            listOf(
                local(
                    content = "Hello",
                    translations = listOf(ApiTextTranslation(targetLanguage = "fr", translatedContent = "Bonjour")),
                ),
            ),
            currentUserId = "me",
            showSender = false,
            prefs = null,
            labels = labels,
        )

        // No system/regional/custom language configured and no device locale supplied →
        // the strict descent has no rank to walk: the original is shown. The "fr"
        // fallback of preferredContentLanguages serves COMPOSITION defaults only.
        assertThat(lines).containsExactly("Hello")
    }

    private fun protected(isViewOnce: Boolean? = null, isBlurred: Boolean? = null, expiresAt: String? = null) =
        LocalMessage(
            message = ApiMessage(
                id = "secret",
                conversationId = "c1",
                senderId = "other",
                content = "le code est 4321",
                sender = ApiMessageSender(displayName = "Alice"),
                isViewOnce = isViewOnce,
                isBlurred = isBlurred,
                expiresAt = expiresAt,
            ),
        )

    private fun linesOf(message: LocalMessage) = previewLines(
        listOf(message),
        currentUserId = "me",
        showSender = false,
        prefs = null,
        labels = labels,
        nowMillis = 1_800_000_000_000,
    )

    @Test
    fun `a view-once message never shows its text in the preview card`() {
        assertThat(linesOf(protected(isViewOnce = true))).containsExactly("Vue unique")
    }

    @Test
    fun `a blurred message never shows its text in the preview card`() {
        assertThat(linesOf(protected(isBlurred = true))).containsExactly("Message masqué")
    }

    @Test
    fun `an expired message never shows its text in the preview card`() {
        assertThat(linesOf(protected(expiresAt = "2020-01-01T00:00:00Z"))).containsExactly("Message expiré")
    }

    @Test
    fun `an end-to-end message this device cannot open says it is encrypted, never the literal (#13110)`() {
        val sealed = LocalMessage(
            message = ApiMessage(
                id = "m1",
                conversationId = "c1",
                senderId = "other",
                content = "[Encrypted]",
                isEncrypted = true,
                encryptionMode = "e2ee",
            ),
            sendState = LocalSendState.SYNCED,
        )

        val lines = previewLines(
            listOf(sealed),
            currentUserId = "me",
            showSender = false,
            prefs = null,
            labels = labels.copy(encrypted = "Message chiffré"),
        )

        assertThat(lines).containsExactly("Message chiffré")
    }

    private fun system(id: String, metadata: String) = local(id = id, content = "texte du serveur", senderName = "Awa", messageType = "system")
        .let { line ->
            line.copy(message = line.message.copy(messageSource = "system", metadata = Json.parseToJsonElement(metadata).jsonObject))
        }

    @Test
    fun `une trace reste dans le fil, un reglage dit sa phrase sans nom devant (26335)`() {
        val lines = previewLines(
            listOf(
                local(id = "m1", content = "Salut"),
                system("t1", """{"kind":"conversation-trace","actor":{"participantId":"p1","displayName":"Awa","isAnonymous":false},"action":"peek"}"""),
                system("n1", """{"kind":"message-lifetime","actor":{"participantId":"p1","displayName":"Awa","isAnonymous":false},"seconds":null}"""),
            ),
            currentUserId = "me",
            showSender = true,
            prefs = prefs("fr"),
            labels = labels,
        )

        assertThat(lines).hasSize(2)
        assertThat(lines.first()).isEqualTo("Alice : Salut")
        assertThat(lines.last()).startsWith("Awa ")
        assertThat(lines.last()).doesNotContain("texte du serveur")
    }
}
