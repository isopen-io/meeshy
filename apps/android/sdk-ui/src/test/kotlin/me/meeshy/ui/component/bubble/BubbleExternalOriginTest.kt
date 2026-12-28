package me.meeshy.ui.component.bubble

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Le contenu externe porte l'icône « ⇲ » seule, dite « Contenu externe » (#21177, planche « Origine et audios ») ; le
 * direct et l'absence d'origine restent nus. Le témoin passe par la bulle entière pour qu'un câblage perdu rougisse.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BubbleExternalOriginTest {

    @get:Rule
    val compose = createComposeRule()

    private val french = object : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = "fr"
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private fun message(origin: String? = null, attachmentOrigin: String? = null, deletedAt: String? = null) = ApiMessage(
        id = "m1",
        conversationId = "c1",
        senderId = "other",
        content = "Les horaires de la ligne 4",
        originalLanguage = "fr",
        createdAt = "2026-12-01T09:41:00Z",
        deletedAt = deletedAt,
        origin = origin,
        attachments = attachmentOrigin?.let {
            listOf(ApiMessageAttachment(id = "a1", fileName = "plan.pdf", mimeType = "application/pdf", origin = it))
        }.orEmpty(),
    )

    private fun built(message: ApiMessage) = BubbleContentBuilder.build(message, currentUserId = "me", preferences = french)

    private fun show(message: ApiMessage) {
        compose.setContent { MeeshyTheme { MessageBubble(content = built(message)) } }
        compose.waitForIdle()
    }

    private fun marks() = compose.onAllNodes(hasContentDescription("External content"), useUnmergedTree = true)

    @Test
    fun `un texte colle porte la marque externe`() {
        show(message(origin = "pasted"))
        marks().assertCountEquals(1)
    }

    @Test
    fun `une piece importee marque la bulle, meme sous un texte frappe`() {
        show(message(origin = "typed", attachmentOrigin = "imported"))
        marks().assertCountEquals(1)
    }

    @Test
    fun `le direct reste nu, et une bulle sans origine aussi`() {
        show(message(origin = "typed"))
        marks().assertCountEquals(0)
    }

    @Test
    fun `un texte ne d'une reponse suggeree reste nu (D14)`() {
        show(message(origin = "suggested"))
        marks().assertCountEquals(0)
        assertThat(built(message(origin = "suggested")).isExternalOrigin).isFalse()
        assertThat(BubbleFooterBuilder.build(built(message(origin = "suggested"))).isExternal).isFalse()
    }

    @Test
    fun `sans origine connue aucun marqueur n'est construit`() {
        assertThat(built(message()).isExternalOrigin).isFalse()
        assertThat(built(message(origin = "captured")).isExternalOrigin).isFalse()
        assertThat(built(message(origin = "forwarded")).isExternalOrigin).isTrue()
    }

    @Test
    fun `un message supprime ne dit plus d'ou il venait`() {
        assertThat(built(message(origin = "pasted", deletedAt = "2026-12-01T10:00:00Z")).isExternalOrigin).isFalse()
    }

    @Test
    fun `le pied de bulle recoit la marque`() {
        assertThat(BubbleFooterBuilder.build(built(message(origin = "imported"))).isExternal).isTrue()
        assertThat(BubbleFooterBuilder.build(built(message(origin = "typed"))).isExternal).isFalse()
    }
}
