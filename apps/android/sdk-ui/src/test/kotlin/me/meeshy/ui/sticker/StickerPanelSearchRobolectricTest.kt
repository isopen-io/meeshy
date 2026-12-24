package me.meeshy.ui.sticker

import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.sticker.MeeStickerCatalog
import me.meeshy.sdk.model.sticker.StickerPackItemSummary
import me.meeshy.sdk.model.sticker.StickerPackState
import me.meeshy.sdk.model.sticker.StickerPackSummary
import me.meeshy.sdk.model.sticker.StickerSheetChoice
import me.meeshy.sdk.model.sticker.StickerUsageEntry
import me.meeshy.sdk.sticker.InMemoryStickerUsageStorage
import me.meeshy.sdk.sticker.StickerUsageStore
import me.meeshy.ui.component.composer.ComposerPanelPageSearch
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La feuille de stickers cherchée par le champ du panneau d'ajout (#26246). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class StickerPanelSearchRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private var text by mutableStateOf("")
    private var everywhere by mutableStateOf(false)
    private val placed = mutableListOf<StickerSheetChoice>()

    private val search = ComposerPanelPageSearch(
        text = { text },
        isEverywhere = { everywhere },
        onWrite = { text = it },
        onEverywhere = { everywhere = it },
        nothing = { outcome, name -> Text("${outcome.name}:$name") },
    )

    private val mee = StickerPackSummary(slug = "mee", name = "Mee", installed = true, builtin = true)
    private val fruits = StickerPackSummary(
        slug = "fruits", name = "Fruits", installed = true, author = "Ada",
        items = listOf(
            StickerPackItemSummary(key = "pomme", title = "Pomme dorée", emoji = "🍎", kind = "static", fileUrl = "/p.png"),
            StickerPackItemSummary(key = "poire", title = "Poire", emoji = "🍐", kind = "static", fileUrl = "/o.png"),
        ),
    )

    private fun show(usage: StickerUsageStore = StickerUsageStore(InMemoryStickerUsageStorage()), reading: Boolean = false) {
        val capabilities = StickerCapabilities(
            emojiCategories = listOf(StickerEmojiCategory("SMILEYS", "Faces", listOf("😀", "🍎"))),
            installedPacks = listOf(mee, fruits),
            isReadingPacks = reading,
            hasMee = true,
            packContent = { slug -> MeeStickerCatalog.cast(slug)?.let { MeeStickerPackPage(it) } ?: StickerPackItemsPage(fruits, imageModel = { it }) },
            custom = { Text("CUSTOM") },
            shop = {
                StickerPackShopPage(
                    packs = listOf(StickerPackSummary(slug = "chats", name = "Chats", author = "Ada"), StickerPackSummary(slug = "fleurs", name = "Fleurs", author = "Bob")),
                    state = StickerPackState(), onToggle = {}, imageModel = { it },
                )
            },
        )
        compose.setContent {
            MeeshyTheme {
                StickerSheet(capabilities = capabilities, usage = usage, destination = { placed += it }, onDismiss = {}, embedded = true, search = search)
            }
        }
        compose.waitForIdle()
    }

    private fun tab(name: String) {
        compose.onNodeWithContentDescription(name).performScrollTo().performClick()
        compose.waitForIdle()
    }

    private fun write(words: String) {
        text = words
        compose.waitUntil(5_000) { compose.waitForIdle(); !shown("READING", substring = true) }
    }

    private fun shown(words: String, substring: Boolean = false) =
        compose.onAllNodes(hasText(words, substring = substring)).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `dans le panneau la feuille n'a ni champ ni onglet Recherche, et s'ouvre sur le premier pack`() {
        show()
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
        compose.onNodeWithContentDescription("Search").assertDoesNotExist()
        compose.onNodeWithContentDescription("Coucou").assertIsDisplayed()
    }

    @Test
    fun `le texte garde les stickers du pack choisi, sans accent ni casse, et un tap pose le bon`() {
        show()
        tab("Fruits")
        write("DOREE")
        compose.onNodeWithContentDescription("Poire").assertDoesNotExist()
        compose.onNodeWithContentDescription("Pomme dorée").assertIsDisplayed().performClick()
        assertThat(placed).containsExactly(StickerSheetChoice.PackItem("fruits", "pomme"))
    }

    @Test
    fun `trouvé dans un autre pack, il propose de chercher partout, et aucun onglet n'est alors choisi`() {
        show()
        tab("Fruits")
        write("coucou")
        compose.onNodeWithText("ELSEWHERE:Fruits").assertIsDisplayed()
        everywhere = true
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Coucou").assertIsDisplayed()
        compose.onNode(isSelected()).assertDoesNotExist()

        tab("Fruits")
        assertThat(everywhere).isFalse()
        compose.onNodeWithText("ELSEWHERE:Fruits").assertIsDisplayed()
    }

    @Test
    fun `rien nulle part se dit une fois les packs lus`() {
        show()
        tab("Fruits")
        write("zzqxw")
        compose.onNodeWithText("NOTHING:Fruits").assertIsDisplayed()
    }

    @Test
    fun `des packs qui se lisent encore ne concluent pas`() {
        show(reading = true)
        tab("Fruits")
        text = "zzqxw"
        compose.waitForIdle()
        compose.onNodeWithText("READING:Fruits").assertIsDisplayed()
    }

    @Test
    fun `les récents se cherchent, un film par son nom`() {
        val usage = StickerUsageStore(InMemoryStickerUsageStorage())
        usage.noteUse(StickerUsageEntry.mee("mee-coucou"))
        usage.noteUse(StickerUsageEntry.emoji("😀"))
        show(usage)
        write("coucou")
        compose.onNodeWithContentDescription("Coucou").assertIsDisplayed()
    }

    @Test
    fun `la Boutique filtre ses packs, par leur nom ou leur auteur`() {
        show()
        tab("Shop")
        write("bob")
        compose.onNodeWithText("Fleurs").assertIsDisplayed()
        assertThat(shown("Chats")).isFalse()
        write("zzqxw")
        compose.onNodeWithText("NOTHING:Shop").assertIsDisplayed()
    }

    @Test
    fun `Personnalisés n'a rien à chercher, le texte y propose le reste de l'onglet`() {
        show()
        tab("Custom")
        compose.onNodeWithText("CUSTOM").assertIsDisplayed()
        write("coucou")
        compose.onNodeWithText("ELSEWHERE:Custom").assertIsDisplayed()
    }
}
