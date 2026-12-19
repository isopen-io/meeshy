package me.meeshy.app.settings

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.packs.PublisherShop
import me.meeshy.sdk.model.packs.PublisherShopPack
import me.meeshy.sdk.model.packs.PublisherShopsResponse
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PublisherShopComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private fun pack(slug: String, installed: Boolean, removable: Boolean = true, examples: Int = 3): PublisherShopPack = json.decodeFromString(
        PublisherShopPack.serializer(),
        """{"domain":"sticker","slug":"$slug","name":"${slug.replaceFirstChar { it.uppercase() }}","installed":$installed,"removable":$removable,
           "examples":[${(1..examples).joinToString(",") { """{"key":"k$it","image":"/api/v1/pack-assets/0123456789abcde$it.webp"}""" }}]}""",
    )

    private fun ui(vararg packs: PublisherShopPack) = PublisherShopsUiState(
        slug = "meeshy",
        shop = PublisherShop.STICKERS,
        shops = PublisherShopsResponse(
            publisher = me.meeshy.sdk.model.packs.PackPublisherRef("meeshy", "Meeshy", verified = true, official = true),
            shops = listOf(me.meeshy.sdk.model.packs.PublisherShopSection("stickers", packs.toList())),
        ),
    )

    private fun show(pack: PublisherShopPack, onToggle: () -> Unit = {}) {
        compose.setContent { MeeshyTheme { PublisherPackCard(pack, ui(pack), "en", onToggle = onToggle, onBuy = null) } }
        compose.waitForIdle()
    }

    @Test
    fun `a pack not yet here offers Download, and the touch asks for it`() {
        var asked = 0
        show(pack("amour", installed = false)) { asked += 1 }

        compose.onNodeWithText("Download").assertExists()
        compose.onNodeWithText("Delete").assertDoesNotExist()
        compose.onNodeWithContentDescription("Download Amour").performClick()
        assertThat(asked).isEqualTo(1)
    }

    @Test
    fun `a downloaded pack offers Delete`() {
        show(pack("amour", installed = true))

        compose.onNodeWithText("Delete").assertExists()
        compose.onNodeWithText("Download").assertDoesNotExist()
    }

    @Test
    fun `a pack that cannot leave offers neither`() {
        show(pack("socle", installed = true, removable = false))

        compose.onNodeWithText("Delete").assertDoesNotExist()
        compose.onNodeWithText("Download").assertDoesNotExist()
    }

    @Test
    fun `the creator page has one button per shop with creations, and none for the others`() {
        var opened: PublisherShop? = null
        compose.setContent {
            MeeshyTheme {
                listOf(PublisherShop.STICKERS, PublisherShop.ACHIEVEMENTS).forEach { shop ->
                    PublisherShopButton(shop) { opened = shop }
                }
            }
        }
        compose.waitForIdle()

        compose.onNodeWithText("Stickers").assertExists()
        compose.onNodeWithText("Achievements").performClick()
        compose.onNodeWithText("Decorations").assertDoesNotExist()
        assertThat(opened).isEqualTo(PublisherShop.ACHIEVEMENTS)
    }
}
