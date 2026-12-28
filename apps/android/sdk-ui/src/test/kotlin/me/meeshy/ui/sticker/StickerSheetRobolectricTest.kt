package me.meeshy.ui.sticker

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.sticker.StickerPackItemSummary
import me.meeshy.sdk.model.sticker.StickerPackSummary
import me.meeshy.sdk.model.sticker.StickerSheetChoice
import me.meeshy.sdk.model.sticker.StickerUsageEntry
import me.meeshy.sdk.sticker.InMemoryStickerUsageStorage
import me.meeshy.sdk.sticker.StickerUsageStore
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class StickerSheetRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private val categories = listOf(
        StickerEmojiCategory("SMILEYS", "Faces", listOf("😀", "😂")),
        StickerEmojiCategory("ANIMALS", "Animals", listOf("🐱")),
    )

    private fun oneItem(title: String) = listOf(StickerPackItemSummary(key = "a", title = title, kind = "static"))

    private fun capabilities(withPacks: Boolean = false, hasMee: Boolean = false) = StickerCapabilities(
        emojiCategories = categories,
        emojiSearch = { query -> if (query.contains("cat")) listOf("🐱") else emptyList() },
        installedPacks = if (withPacks) {
            listOf(
                StickerPackSummary(slug = "ecole", name = "École", installed = true, items = oneItem("Cartable")),
                StickerPackSummary(slug = "fruits", name = "Fruits", installed = true, items = oneItem("Pomme")),
            )
        } else {
            null
        },
        posesPacks = withPacks,
        hasMee = hasMee,
    )

    private fun show(
        capabilities: StickerCapabilities = capabilities(),
        usage: StickerUsageStore = StickerUsageStore(InMemoryStickerUsageStorage()),
        placed: MutableList<StickerSheetChoice> = mutableListOf(),
        dismissed: () -> Unit = {},
        embedded: Boolean = false,
    ) {
        compose.setContent {
            MeeshyTheme {
                StickerSheet(
                    capabilities = capabilities,
                    usage = usage,
                    destination = { placed += it },
                    onDismiss = dismissed,
                    embedded = embedded,
                )
            }
        }
    }

    @Test
    fun `#24440 posée dans un panneau, la feuille ne redit ni son nom ni sa fermeture, et laisse les emoji à leur onglet`() {
        show(capabilities(hasMee = true), embedded = true)
        compose.onNodeWithContentDescription("Close").assertDoesNotExist()
        compose.onNodeWithText("Stickers").assertDoesNotExist()
        compose.onNodeWithContentDescription("Smileys").assertDoesNotExist()
        compose.onNodeWithContentDescription("Coucou").assertIsDisplayed()
    }

    @Test
    fun `#23116 Favoris et Récents n'existent qu'avec un contenu`() {
        val usage = StickerUsageStore(InMemoryStickerUsageStorage())
        show(capabilities(hasMee = true), usage = usage)
        compose.onNodeWithContentDescription("Favorites").assertDoesNotExist()
        compose.onNodeWithContentDescription("Recent").assertDoesNotExist()
        usage.toggleFavorite(StickerUsageEntry.emoji("😀"))
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Favorites").assertIsDisplayed()
        compose.onNodeWithContentDescription("Normal").assertIsSelected()
    }

    @Test
    fun `la recherche ignore casse et accents et trouve par le nom du pack`() {
        show(capabilities(withPacks = true))
        compose.onNode(hasSetTextAction()).performTextInput("ECOLE")
        compose.onNodeWithContentDescription("Cartable").assertIsDisplayed()
        compose.onNodeWithContentDescription("Pomme").assertDoesNotExist()
    }

    @Test
    fun `une recherche sans resultat affiche l'etat vide`() {
        show()
        compose.onNode(hasSetTextAction()).performTextInput("zzzz")
        compose.onNodeWithText("No sticker matches this search").assertIsDisplayed()
    }

    @Test
    fun `la recherche par mots-cles d'emoji reste servie`() {
        show()
        compose.onNode(hasSetTextAction()).performTextInput("cat")
        compose.onNodeWithContentDescription("Sticker 🐱").assertIsDisplayed()
    }

    @Test
    fun `taper un emoji le pose, le retient dans les recents et ferme la feuille`() {
        val placed = mutableListOf<StickerSheetChoice>()
        val usage = StickerUsageStore(InMemoryStickerUsageStorage())
        var dismissed = false
        show(usage = usage, placed = placed, dismissed = { dismissed = true })
        compose.onNodeWithContentDescription("Sticker 😂").performClick()
        assertThat(placed).containsExactly(StickerSheetChoice.Emoji("😂"))
        assertThat(usage.recents.value).containsExactly(StickerUsageEntry.emoji("😂"))
        assertThat(dismissed).isTrue()
    }

    @Test
    fun `l'appui long propose d'epingler puis de retirer des favoris`() {
        val usage = StickerUsageStore(InMemoryStickerUsageStorage())
        show(usage = usage)
        compose.onNodeWithContentDescription("Sticker 😀").performTouchInput { longClick() }
        compose.onNodeWithText("Pin to favorites").performClick()
        assertThat(usage.favorites.value).containsExactly(StickerUsageEntry.emoji("😀"))
        compose.onNodeWithContentDescription("Sticker 😀").performTouchInput { longClick() }
        compose.onNodeWithText("Remove from favorites").assertIsDisplayed()
    }

    @Test
    fun `une seule puce ne fait pas une rangée, et sans boutique rien ne la propose`() {
        show()
        assertThat(compose.onAllNodesWithText("More stickers").fetchSemanticsNodes()).isEmpty()
        compose.onNodeWithContentDescription("Instant").assertDoesNotExist()
        compose.onNodeWithContentDescription("Smileys").assertDoesNotExist()
        compose.onNodeWithContentDescription("Sticker 😀").assertIsDisplayed()
    }
}
