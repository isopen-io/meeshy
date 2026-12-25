package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.appearance.ConversationBackground
import me.meeshy.sdk.model.appearance.SharedConversationBackground
import me.meeshy.sdk.model.conversationlist.ConversationLivePatch
import me.meeshy.sdk.model.preview.LastMessageSystemEvent
import me.meeshy.sdk.model.preview.PreviewFieldUpdate
import me.meeshy.sdk.model.preview.PreviewParam
import me.meeshy.sdk.model.sync.ConversationDeltaRules
import me.meeshy.sdk.model.sync.SyncConversationRow
import org.junit.Test

/** Les deux réglages COMMUNS voyagent avec la conversation : la durée de vie (#26334) et le fond de tous (#26356). */
class ConversationCommonFieldsTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
        coerceInputValues = true
    }

    private val photo = ConversationBackground.Photo("68d1b2c3a4e5f6a7b8c9d0e4", 0.3, 8)
    private val background = """{"v":1,"background":{"kind":"photo","attachmentId":"68d1b2c3a4e5f6a7b8c9d0e4","veil":0.3,"blur":8}}"""

    private fun conversation(fields: String = "") = json.decodeFromString<ApiConversation>("""{"id":"c1","type":"group"$fields}""")
    private fun event(fields: String) = json.decodeFromString<ConversationUpdatedSocketEvent>("""{"conversationId":"c1"$fields}""")
    private fun row(fields: String) = json.decodeFromString<SyncConversationRow>("""{"id":"c1","type":"group"$fields}""")
    private val ruled = conversation(""","messageLifetimeSeconds":3600,"sharedBackground":$background""")

    @Test
    fun `les deux reglages se lisent et traversent le cache`() {
        val cached = json.decodeFromString<ApiConversation>(json.encodeToString(ruled))
        assertThat(cached.messageLifetimeSeconds).isEqualTo(3_600)
        assertThat(SharedConversationBackground.read(cached.sharedBackground)).isEqualTo(photo)
    }

    @Test
    fun `une conversation d avant n en porte aucun`() {
        assertThat(conversation().messageLifetimeSeconds).isNull()
        assertThat(conversation().sharedBackground).isNull()
        assertThat(conversation(""","messageLifetimeSeconds":null,"sharedBackground":null""")).isEqualTo(conversation())
    }

    @Test
    fun `un reglage change se plie dans la conversation, un reglage retire en sort`() {
        fun folded(from: ApiConversation, fields: String) = ConversationLivePatch.applyUpdated(from, event(fields), "moi", "Vous")

        assertThat(folded(conversation(), ""","messageLifetimeSeconds":3600,"sharedBackground":$background""")).isEqualTo(ruled)
        assertThat(folded(ruled, ""","messageLifetimeSeconds":null,"sharedBackground":null""")).isEqualTo(conversation())
        assertThat(folded(ruled, ""","slowModeSeconds":30""")).isEqualTo(ruled.copy(slowModeSeconds = 30))
        assertThat(folded(ruled, "")).isNull()
    }

    @Test
    fun `un fond de tous illisible se retire sans jeter le reste de la trame`() {
        val read = event(""","title":"Nouveau","sharedBackground":"illisible"""")
        assertThat(read.title).isEqualTo("Nouveau")
        assertThat(read.sharedBackground).isEqualTo(PreviewFieldUpdate.Replaced(null))
    }

    @Test
    fun `la relecture par sync suit la passerelle, et garde ce qu elle tait`() {
        assertThat(ConversationDeltaRules.fuse(conversation(), row(""","messageLifetimeSeconds":3600,"sharedBackground":$background""")).messageLifetimeSeconds)
            .isEqualTo(3_600)
        val silent = ConversationDeltaRules.fuse(ruled, row(""))
        assertThat(silent.messageLifetimeSeconds).isEqualTo(3_600)
        assertThat(SharedConversationBackground.read(silent.sharedBackground)).isEqualTo(photo)
        val removed = ConversationDeltaRules.fuse(ruled, row(""","messageLifetimeSeconds":null,"sharedBackground":null"""))
        assertThat(removed.messageLifetimeSeconds).isNull()
        assertThat(removed.sharedBackground).isNull()
    }

    @Test
    fun `la ligne de liste dit un reglage dans la langue du lecteur`() {
        val notice = conversation().copy(
            lastMessage = ApiConversationLastMessage(
                id = "m1",
                content = "Awa a changé le fond",
                messageType = "system",
                systemEvent = LastMessageSystemEvent(
                    "system.conversation-background",
                    mapOf("actor" to PreviewParam.Text("Awa"), "state" to PreviewParam.Text("set")),
                ),
            ),
        )
        assertThat(notice.resolvedLastMessagePreview(listOf("en", "fr"))).isEqualTo("Awa changed the background")
        assertThat(notice.resolvedLastMessagePreview(emptyList())).isEqualTo("Awa a changé le fond")
    }
}
