package me.meeshy.ui.sticker

import androidx.compose.material3.Text
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.google.common.truth.Truth.assertThat
import java.time.Instant
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.scene.SceneContentCard
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkFacts
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.sdk.model.scene.SceneTypedLink
import me.meeshy.sdk.model.sticker.StickerSheetChoice
import me.meeshy.sdk.sticker.InMemoryStickerUsageStorage
import me.meeshy.sdk.sticker.StickerUsageStore
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26804, #26805, #26806 — au-dessus d'une scène, la feuille gagne Lien, Mention et Publication ; ailleurs, rien ne change. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
class StickerScenePagesRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private val postId = "66f0c0ffee0000000000beef"
    private val placed = mutableListOf<StickerSheetChoice>()

    private fun show(onScene: Boolean = true, facts: suspend (SceneTypedLink) -> SceneLinkFacts = { SceneLinkFacts.None }) {
        val capabilities = StickerCapabilities(
            emojiCategories = listOf(StickerEmojiCategory("SMILEYS", "Faces", listOf("😀"))),
            hasMee = true,
            construction = StickerConstruction(library = null, openedAt = Instant.parse("2026-10-30T12:05:00Z"), instants = true),
            scene = if (onScene) StickerSceneShelf(facts) { Text("People") } else null,
        )
        compose.setContent {
            MeeshyTheme {
                StickerSheet(capabilities = capabilities, usage = StickerUsageStore(InMemoryStickerUsageStorage()), destination = { placed += it }, onDismiss = {})
            }
        }
    }

    private fun tab(name: String) {
        compose.onNodeWithContentDescription(name).performScrollTo().performClick()
        compose.waitForIdle()
    }

    private fun type(address: String) {
        compose.onNode(hasSetTextAction() and hasContentDescription("Link address")).performTextReplacement(address)
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
    }

    private fun form(name: String) = hasContentDescription(name, substring = true)

    private fun reach(name: String) {
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(form(name))
    }

    @Test
    fun `a message has neither link, nor mention, nor publication`() {
        show(onScene = false)
        listOf("Link", "Mention", "Post").forEach { compose.onNodeWithContentDescription(it).assertDoesNotExist() }
    }

    @Test
    fun `the six forms wait for an address, then pose it with its title`() {
        show(facts = { SceneLinkFacts(title = "Le menu") })
        tab("Link")
        reach("Link pill")
        compose.onNode(form("Link pill")).assertIsNotEnabled()

        type("exemple.fr/menu")
        reach("Link pill")
        compose.onNode(form("Link pill")).assertIsEnabled().performClick()

        val choice = placed.single() as StickerSheetChoice.Template
        assertThat(choice.templateId).isEqualTo(SceneLinkStyle.PILL)
        assertThat(choice.slots).containsExactly(
            SceneLink.URL_SLOT, "https://exemple.fr/menu", SceneLink.HOST_SLOT, "exemple.fr", SceneLink.TITLE_SLOT, "Le menu",
        )
    }

    @Test
    fun `what is no web address is refused in words`() {
        show()
        tab("Link")
        type("javascript:alert(1)")

        compose.onNodeWithText("Only web addresses (https) can be placed on the scene").assertIsDisplayed()
    }

    @Test
    fun `the mention page is the people picker of the host`() {
        show()
        tab("Mention")

        compose.onNodeWithText("People").assertIsDisplayed()
    }

    @Test
    fun `a pasted publication poses its card, a followed link once it is resolved`() {
        show(facts = { SceneLinkFacts(publication = SceneContentRef(postId, PostType.REEL)) })
        tab("Post")
        type("https://meeshy.me/l/abc123")

        compose.onNode(hasContentDescription("Reel") and hasClickAction()).performClick()

        val choice = placed.single() as StickerSheetChoice.Template
        assertThat(SceneContentCard.of(choice.templateId, choice.slots)).isEqualTo(SceneContentRef(postId, PostType.REEL))
    }

    @Test
    fun `an address that opens no publication is refused`() {
        show()
        tab("Post")
        type("https://exemple.fr")

        compose.onNodeWithText("This address doesn't open a Meeshy post").assertIsDisplayed()
    }

    @Test
    fun `an address typed as an instant offers the forms of a link, a sentence keeps its own`() {
        show()
        tab("Instant")
        compose.onNode(hasSetTextAction() and hasContentDescription("Decoration text")).performTextInput("exemple.fr")
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()

        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("It's a link: choose its look"))
        reach("Outlined link")
        compose.onNode(form("Outlined link")).performClick()

        assertThat((placed.single() as StickerSheetChoice.Template).slots).containsEntry(SceneLink.URL_SLOT, "https://exemple.fr")
    }
}
