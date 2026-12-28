package me.meeshy.ui.component.bubble

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.MessageEffectFlags
import org.junit.Test

/** #26446 — un message sans drapeau dont UNE pièce est protégée se voile comme s'il l'était lui-même. */
class BubblePieceProtectionDisplayTest {
    private val prefs = object : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = "fr"
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private fun photo(id: String) = ApiMessageAttachment(id = id, mimeType = "image/jpeg", fileUrl = "https://cdn.test/$id.jpg")

    private fun build(vararg pieces: ApiMessageAttachment, consumedByMe: Boolean? = null, seal: Boolean = false) = BubbleContentBuilder.build(
        ApiMessage(
            id = "m1", conversationId = "c1", senderId = "other", content = "", attachments = pieces.toList(),
            encryptionMode = "e2ee", isEncrypted = true, isViewOnce = false, isBlurred = false, effectFlags = 0, consumedByMe = consumedByMe,
        ),
        currentUserId = "me", preferences = prefs, sealUnopenedViewOnce = seal,
    )

    @Test
    fun `une piece floue voile la bulle, sans en faire une vue unique`() {
        listOf(photo("a").copy(isBlurred = true), photo("a").copy(effectFlags = MessageEffectFlags.BLURRED)).forEach { piece ->
            val content = build(piece)
            assertThat(content.isBlurred).isTrue()
            assertThat(content.isViewOnce).isFalse()
            assertThat(content.blurReveal?.isViewOnce).isFalse()
            assertThat(content.protection.requiresVeil).isTrue()
        }
    }

    @Test
    fun `une piece a vue unique voile la bulle, et son ouverture consomme`() {
        val content = build(photo("a").copy(isViewOnce = true), photo("b"))
        assertThat(content.isViewOnce).isTrue()
        assertThat(content.blurReveal?.isViewOnce).isTrue()
        assertThat(content.protection.isViewOnce).isTrue()
    }

    @Test
    fun `une piece a vue unique se scelle avant l'ouverture et brule apres`() {
        val once = photo("a").copy(isViewOnce = true)
        assertThat(build(once, seal = true).isViewOnceSealed).isTrue()
        assertThat(build(once, seal = true).images).isEmpty()
        assertThat(build(once, consumedByMe = true).isViewOnceOpenedByMe).isTrue()
    }

    @Test
    fun `une piece ordinaire ne voile rien`() {
        val content = build(photo("a"))
        assertThat(content.blurReveal).isNull()
        assertThat(content.isViewOnce).isFalse()
        assertThat(content.isBlurred).isFalse()
    }
}
