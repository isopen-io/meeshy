package me.meeshy.app.stories

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.model.sticker.StickerPackState
import me.meeshy.sdk.sticker.StickerLibraryStore
import me.meeshy.sdk.sticker.StickerPackStore
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Ouvrir le panneau lit l'étagère seule ; la Boutique ne se lit que quand elle se montre (#26655). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp")
class StoryStickerShelfReadsTest {

    @get:Rule
    val compose = createComposeRule()

    private val packs = mockk<StickerPackStore>(relaxed = true) {
        every { packs } returns MutableStateFlow(emptyList())
        every { catalogue } returns MutableStateFlow(emptyList())
        every { state } returns MutableStateFlow(StickerPackState())
    }
    private val library = mockk<StickerLibraryStore>(relaxed = true) {
        every { items } returns MutableStateFlow(emptyList())
    }
    private val images = mockk<StoryStickerImages>(relaxed = true) {
        every { clipboardHoldsImage() } returns false
        every { watchClipboard(any()) } returns {}
    }
    private val kit = StoryStickerKit(
        mockk<StoryStickerSheetEntryPoint> {
            every { stickerPackStore() } returns packs
            every { stickerLibraryStore() } returns library
        },
        images,
    )

    @Test
    fun `le panneau lit l'etagere, la boutique son catalogue`() {
        var shopOpen by mutableStateOf(false)
        compose.setContent {
            val capabilities = rememberStoryStickerCapabilities(kit, imageModel = { null })
            if (shopOpen) capabilities.shop?.invoke()
        }
        compose.waitForIdle()

        coVerify(exactly = 1) { packs.refresh() }
        coVerify(exactly = 0) { packs.loadCatalogue() }

        shopOpen = true
        compose.waitForIdle()

        coVerify(exactly = 1) { packs.refresh() }
        coVerify(exactly = 1) { packs.loadCatalogue() }
    }
}
