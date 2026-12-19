package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationLastMessage
import org.junit.Test

/** La rangée récente du tableau de bord sert ce que sert la liste : le Prisme du lecteur et la protection du contenu. */
class DashboardRecentPreviewTest {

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
        hidden = "Contenu masqué",
        viewOnce = "Vue unique",
    )

    private val now = 1_700_000_000_000L

    private fun conversation(message: ApiConversationLastMessage?, type: String = "direct") =
        ApiConversation(id = "c1", type = type, lastMessage = message)

    private fun message(content: String = "Hello", isViewOnce: Boolean = false) = ApiConversationLastMessage(
        id = "m1",
        content = content,
        senderId = "peer",
        senderName = "Alice",
        messageType = "text",
        isViewOnce = isViewOnce,
    )

    @Test
    fun `un message anglais traduit en francais se lit Bonjour au rang 1 du prisme fr puis en`() {
        val english = conversation(message()).copy(
            lastMessageTranslations = mapOf("fr" to "Bonjour"),
            lastMessageOriginalLanguage = "en",
        )

        assertThat(dashboardRecentPreview(english, "me", listOf("fr", "en"), labels, now)).isEqualTo("Bonjour")
    }

    @Test
    fun `un message a vue unique rend son placeholder et jamais son texte`() {
        val secret = conversation(message(content = "Le code est 1234", isViewOnce = true))

        assertThat(dashboardRecentPreview(secret, "me", listOf("fr"), labels, now)).isEqualTo("Vue unique")
    }

    @Test
    fun `un groupe dit qui a ecrit`() {
        val group = conversation(message(content = "Salut"), type = "group")

        assertThat(dashboardRecentPreview(group, "me", emptyList(), labels, now)).isEqualTo("Alice : Salut")
    }

    @Test
    fun `sans dernier message il n'y a pas de ligne`() {
        assertThat(dashboardRecentPreview(conversation(null), "me", emptyList(), labels, now)).isNull()
    }
}
