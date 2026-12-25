package me.meeshy.ui.sticker

import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.integrations.KlipySearching
import me.meeshy.sdk.integrations.ProviderMediaResolving
import me.meeshy.sdk.model.integrations.KlipyKind
import me.meeshy.sdk.model.integrations.KlipyMedia
import me.meeshy.sdk.model.integrations.KlipyPage
import me.meeshy.sdk.model.integrations.KlipyRendition
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import me.meeshy.sdk.sticker.InMemoryStickerUsageStorage
import me.meeshy.sdk.sticker.StickerUsageStore
import me.meeshy.ui.component.composer.ComposerPanelPageSearch
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La puce GIF de la feuille de stickers (#22993). Aucun appel ne quitte le test. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class StickerGifPageRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private var text by mutableStateOf("")
    private val prompts = mutableListOf<String?>()
    private val sent = mutableListOf<ProviderMediaRef>()
    private val shared = mutableListOf<String>()

    private val search = ComposerPanelPageSearch(
        text = { text },
        isEverywhere = { false },
        onWrite = { text = it },
        onEverywhere = {},
        nothing = { outcome, name -> Text("${outcome.name}:$name") },
        onPrompt = { prompts += it },
    )

    private val klipy = object : KlipySearching {
        private fun media(slug: String) = KlipyRendition("https://static.klipy.com/$slug.webp", 200, 100).let { KlipyMedia(slug, KlipyKind.GIFS, slug, it, it) }
        override suspend fun trending(kind: KlipyKind, page: Int) = KlipyPage(listOf(media("bravo")), page, hasNext = false)
        override suspend fun search(kind: KlipyKind, query: String, page: Int) = KlipyPage(listOf(media("trouve-$query")), page, hasNext = false)
        override suspend fun items(kind: KlipyKind, slugs: List<String>): List<KlipyMedia> = emptyList()
        override suspend fun share(kind: KlipyKind, slug: String, query: String?) {
            shared += "$slug|$query"
        }
    }

    private val noPicture = object : ProviderMediaResolving {
        override fun stored(media: ProviderMediaRef): ByteArray? = null
        override suspend fun resolve(media: ProviderMediaRef): ByteArray? = null
    }

    private fun show(gif: StickerGifShelf?) {
        val capabilities = StickerCapabilities(emojiCategories = emptyList(), hasMee = true, gif = gif)
        compose.setContent {
            MeeshyTheme {
                StickerSheet(
                    capabilities, StickerUsageStore(InMemoryStickerUsageStorage()), destination = {}, onDismiss = {}, embedded = true, search = search,
                )
            }
        }
        compose.waitForIdle()
    }

    private fun waitFor(name: String) = compose.waitUntil(5_000) {
        compose.onAllNodes(hasContentDescription(name)).fetchSemanticsNodes().isNotEmpty()
    }

    @Test
    fun `sans cle servie ou sans envoi, la puce GIF n'existe pas`() {
        show(null)
        compose.onNodeWithContentDescription("GIF").assertDoesNotExist()
        assertThat(prompts.filterNotNull()).isEmpty()
    }

    @Test
    fun `la puce GIF montre les tendances, impose l'invite de KLIPY, et un choix s'envoie puis se signale`() {
        show(StickerGifShelf(klipy, noPicture) { sent += it; true })
        compose.onNodeWithContentDescription("GIF").performScrollTo().performClick()
        waitFor("bravo")
        assertThat(prompts.last()).isEqualTo("Search KLIPY")
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("Powered by KLIPY"))
        compose.onNodeWithText("Powered by KLIPY").assertIsDisplayed()

        text = "chat"
        waitFor("trouve-chat")
        compose.onNodeWithContentDescription("trouve-chat").performClick()
        compose.waitForIdle()
        assertThat(sent.map { it.slug }).containsExactly("trouve-chat")
        assertThat(shared).containsExactly("trouve-chat|chat")
    }

    @Test
    fun `quitter la puce GIF rend au champ l'invite de l'onglet`() {
        show(StickerGifShelf(klipy, noPicture) { true })
        compose.onNodeWithContentDescription("GIF").performScrollTo().performClick()
        waitFor("bravo")
        compose.onNodeWithContentDescription("Normal").performScrollTo().performClick()
        compose.waitForIdle()
        assertThat(prompts.last()).isNull()
    }
}
