package me.meeshy.sdk.model.appearance

import com.google.common.truth.Truth.assertThat
import java.security.MessageDigest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import me.meeshy.sdk.model.appearance.AppearanceFixtures.with
import org.junit.Test

/** Un fond posé pour TOUS peut venir d'un pack que le lecteur n'a pas (#26356) : il se peint, il ne se propose jamais. */
class LentWallpaperPackTest {

    private val embeddedText = AppearanceFixtures.embeddedCatalogText()
    private val catalog = AppearanceCatalog.decode(embeddedText)

    private fun contractText(key: String): String {
        val designs = ((AppearanceFixtures.parse(embeddedText)["wallpapers"] as JsonArray).first() as JsonObject)["designs"] as JsonArray
        return buildJsonObject {
            put("domain", "wallpaper")
            put("designs", JsonArray(listOf((designs.first() as JsonObject).with("key" to JsonPrimitive(key)))))
        }.toString()
    }

    private fun address(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }.take(16) + ".json"

    private fun contracts(slug: String, key: String, lent: Boolean): ServedAppearanceContracts {
        val text = contractText(key)
        val pack = ServedAppearancePack(slug, address(text))
        val byAddress = mapOf(pack.src to checkNotNull(ServedAppearanceContract.parse(text)))
        return when {
            lent -> ServedAppearanceContracts(byAddress, lentWallpapers = listOf(pack))
            else -> ServedAppearanceContracts(byAddress, packs = mapOf(AppearancePackDomain.WALLPAPER to listOf(pack)))
        }
    }

    private val lent = catalog.withServed(contracts("fonds-neige", "flocons", lent = true))

    @Test
    fun `le fond de tous se peint depuis un pack prete`() {
        val shared = ConversationBackground.Design("fonds-neige", "flocons")

        assertThat(catalog.wallpaper("fonds-neige", "flocons")).isEqualTo(WallpaperDesign.Signature)
        val painted = ConversationBackgroundResolution.resolve(null, isDark = false, catalog = lent, shared = shared)

        assertThat((painted as ConversationBackgroundResolution.Designed).design.key).isEqualTo("flocons")
    }

    @Test
    fun `un pack prete ne se propose jamais au selecteur`() {
        assertThat(lent.wallpaperPacks.map { it.slug }).isEqualTo(catalog.wallpaperPacks.map { it.slug })
        assertThat(WallpaperPackOptions.packs(listOf(InstalledPackSummary("fonds-neige", installed = true, owned = true)), lent)).isEmpty()
        assertThat(lent.defaultWallpapers).isEqualTo(catalog.defaultWallpapers)
    }

    @Test
    fun `un pack prete ne remplace ni un pack embarque ni un pack installe du meme nom`() {
        val embedded = catalog.wallpaperPacks.first()
        val impostor = catalog.withServed(contracts(embedded.slug, "flocons", lent = true))
        val both = catalog.withServed(contracts("fonds-neige", "aurore", lent = false)).withServed(contracts("fonds-neige", "flocons", lent = true))

        assertThat(impostor.wallpaper(embedded.slug, "flocons")).isEqualTo(WallpaperDesign.Signature)
        assertThat(impostor.wallpaper(embedded.slug, embedded.designs.first().key)).isEqualTo(catalog.wallpaper(embedded.slug, embedded.designs.first().key))
        assertThat(both.wallpaper("fonds-neige", "aurore")).isInstanceOf(WallpaperDesign.Designed::class.java)
        assertThat(both.wallpaper("fonds-neige", "flocons")).isEqualTo(WallpaperDesign.Signature)
    }

    @Test
    fun `le pack a emprunter est celui du fond de tous, quand il se peint et que l appareil ne le connait pas`() {
        val shared = ConversationBackground.Design("fonds-neige", "flocons")

        assertThat(ConversationBackgroundResolution.packToLend(ConversationAppearance.DEFAULT, shared, catalog)).isEqualTo("fonds-neige")
        assertThat(ConversationBackgroundResolution.packToLend(null, shared, catalog)).isEqualTo("fonds-neige")
        assertThat(ConversationBackgroundResolution.packToLend(ConversationAppearance.DEFAULT, shared, lent)).isNull()
    }

    @Test
    fun `rien ne s emprunte pour un fond choisi pour moi, embarque, ou qui n est pas un modele`() {
        val shared = ConversationBackground.Design("fonds-neige", "flocons")
        val embedded = catalog.wallpaperPacks.first()
        val mine = ConversationAppearance.DEFAULT.withSolid("lagon")
        val removed = ConversationAppearance.DEFAULT.withDesign("fonds-retires", "flocons")

        assertThat(ConversationBackgroundResolution.packToLend(mine, shared, catalog)).isNull()
        assertThat(ConversationBackgroundResolution.packToLend(removed, null, catalog)).isNull()
        assertThat(ConversationBackgroundResolution.packToLend(removed, shared, catalog)).isNull()
        assertThat(ConversationBackgroundResolution.packToLend(ConversationAppearance.DEFAULT, null, catalog)).isNull()
        assertThat(ConversationBackgroundResolution.packToLend(ConversationAppearance.DEFAULT, ConversationBackground.Solid("lagon"), catalog)).isNull()
        assertThat(
            ConversationBackgroundResolution.packToLend(
                ConversationAppearance.DEFAULT,
                ConversationBackground.Design(embedded.slug, embedded.designs.first().key),
                catalog,
            ),
        ).isNull()
    }

    @Test
    fun `un seul pack prete suffit a completer le catalogue`() {
        assertThat(contracts("fonds-neige", "flocons", lent = true).copy(byAddress = emptyMap()).isEmpty).isFalse()
        assertThat(ServedAppearanceContracts.EMPTY.isEmpty).isTrue()
    }
}
