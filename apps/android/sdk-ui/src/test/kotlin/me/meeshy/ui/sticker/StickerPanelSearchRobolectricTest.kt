package me.meeshy.ui.sticker

import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import com.google.common.truth.Truth.assertThat
import java.time.Instant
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
            posesPacks = true,
            packImage = { it },
            construction = StickerConstruction(library = null, openedAt = Instant.parse("2026-10-30T12:05:00Z"), instants = true),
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

    private fun shop() {
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("More stickers"))
        compose.onNodeWithText("More stickers").performClick()
        compose.waitForIdle()
    }

    private fun write(words: String) {
        text = words
        compose.waitUntil(5_000) { compose.waitForIdle(); !shown("READING", substring = true) }
    }

    private fun shown(words: String, substring: Boolean = false) =
        compose.onAllNodes(hasText(words, substring = substring)).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `dans le panneau la vue n'a pas de champ à elle, et s'ouvre sur les stickers normaux`() {
        show()
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
        compose.onNodeWithContentDescription("Normal").assertIsSelected()
        compose.onNodeWithContentDescription("Coucou").assertIsDisplayed()
    }

    @Test
    fun `le texte garde les stickers de la puce, sans accent ni casse, et un tap pose le bon`() {
        show()
        write("DOREE")
        compose.onNodeWithContentDescription("Poire").assertDoesNotExist()
        compose.onNodeWithContentDescription("Pomme dorée").assertIsDisplayed().performClick()
        assertThat(placed).containsExactly(StickerSheetChoice.PackItem("fruits", "pomme"))
    }

    @Test
    fun `trouvé sous une autre puce, il propose de chercher partout, et aucune puce n'est alors choisie`() {
        show()
        tab("Instant")
        write("coucou")
        compose.onNodeWithText("ELSEWHERE:Instant").assertIsDisplayed()
        everywhere = true
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Coucou").assertIsDisplayed()
        compose.onNode(isSelected()).assertDoesNotExist()

        tab("Instant")
        assertThat(everywhere).isFalse()
        compose.onNodeWithText("ELSEWHERE:Instant").assertIsDisplayed()
    }

    @Test
    fun `rien nulle part se dit une fois les packs lus`() {
        show()
        write("zzqxw")
        compose.onNodeWithText("NOTHING:Normal").assertIsDisplayed()
    }

    @Test
    fun `des packs qui se lisent encore ne concluent pas`() {
        show(reading = true)
        text = "zzqxw"
        compose.waitForIdle()
        compose.onNodeWithText("READING:Normal").assertIsDisplayed()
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
        shop()
        write("bob")
        compose.onNodeWithText("Fleurs").assertIsDisplayed()
        assertThat(shown("Chats")).isFalse()
        write("zzqxw")
        compose.onNodeWithText("NOTHING:Shop").assertIsDisplayed()
    }

    @Test
    fun `les Instants se cherchent sous leur puce, par leur nom`() {
        show()
        tab("Instant")
        write("bonjour")
        compose.onNodeWithContentDescription("Bonjour").assertIsDisplayed()
    }
}
