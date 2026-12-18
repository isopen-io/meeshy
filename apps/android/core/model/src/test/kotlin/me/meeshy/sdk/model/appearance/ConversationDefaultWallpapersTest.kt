package me.meeshy.sdk.model.appearance

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.appearance.AppearanceFixtures.catalog
import me.meeshy.sdk.model.appearance.AppearanceFixtures.pack
import me.meeshy.sdk.model.appearance.AppearanceFixtures.patternJson
import me.meeshy.sdk.model.appearance.AppearanceFixtures.with
import org.junit.Test

/**
 * #24350 — le fond signature de chaque type de conversation, lu du catalogue embarqué (`conversationDefaults`), miroir de
 * `defaultWallpaperFor` (`packages/shared/types/conversation-appearance.ts`) : un type inconnu se lit comme un `direct`.
 */
class ConversationDefaultWallpapersTest {

    private val embedded = AppearanceCatalog.decode(AppearanceFixtures.embeddedCatalogText())

    private fun defaultKey(type: String?): String? = embedded.conversationDefaultWallpaper(type)?.key

    @Test
    fun `each conversation type of the embedded catalog paints its own signature`() {
        assertThat(defaultKey("direct")).isEqualTo("signature-prisme")
        assertThat(defaultKey("group")).isEqualTo("signature-bulles")
        assertThat(defaultKey("public")).isEqualTo("signature-constellation")
        assertThat(defaultKey("global")).isEqualTo("signature-routes")
        assertThat(defaultKey("broadcast")).isEqualTo("signature-diffusion")
    }

    @Test
    fun `an unknown or missing type reads as a direct conversation`() {
        assertThat(defaultKey("community")).isEqualTo("signature-prisme")
        assertThat(defaultKey("un-type-plus-recent")).isEqualTo("signature-prisme")
        assertThat(defaultKey(null)).isEqualTo("signature-prisme")
    }

    @Test
    fun `the type is read whatever its case`() {
        assertThat(defaultKey("GROUP")).isEqualTo("signature-bulles")
    }

    @Test
    fun `every default design lives in the essentials pack, installed by default and never removable`() {
        val essentials = embedded.wallpaperPacks.single { it.slug == "essentiels" }
        assertThat(essentials.installedByDefault).isTrue()
        assertThat(essentials.removable).isFalse()
        listOf("direct", "group", "public", "global", "broadcast").forEach { type ->
            assertThat(essentials.designs).contains(embedded.conversationDefaultWallpaper(type))
        }
    }

    @Test
    fun `a catalog without conversation defaults still decodes and serves no default`() {
        val decoded = AppearanceCatalog.decode(catalog().toString())

        assertThat(decoded.wallpaperPacks).isNotEmpty()
        assertThat(decoded.conversationDefaultWallpaper("direct")).isNull()
        assertThat(AppearanceCatalog.EMPTY.conversationDefaultWallpaper("group")).isNull()
    }

    @Test
    fun `an unreadable conversation defaults block costs only itself`() {
        val root = catalog().with("conversationDefaults" to AppearanceFixtures.text("nimporte"))

        val decoded = AppearanceCatalog.decode(root.toString())

        assertThat(decoded.wallpaperPacks).isNotEmpty()
        assertThat(decoded.conversationDefaultWallpaper("direct")).isNull()
    }

    @Test
    fun `a default naming a design the pack does not hold serves nothing for that type`() {
        val root = catalog(wallpapers = listOf(pack("essentiels", "designs", patternJson("prisme")))).with(
            "conversationDefaults" to defaults("""{"direct":"prisme","group":"absent"}"""),
        )

        val decoded = AppearanceCatalog.decode(root.toString())

        assertThat(decoded.conversationDefaultWallpaper("direct")?.key).isEqualTo("prisme")
        assertThat(decoded.conversationDefaultWallpaper("group")).isNull()
    }

    @Test
    fun `a non textual entry of byType is dropped alone`() {
        val root = catalog(wallpapers = listOf(pack("essentiels", "designs", patternJson("prisme"), patternJson("bulles")))).with(
            "conversationDefaults" to defaults("""{"direct":"prisme","group":42,"broadcast":"bulles"}"""),
        )

        val decoded = AppearanceCatalog.decode(root.toString())

        assertThat(decoded.conversationDefaultWallpaper("broadcast")?.key).isEqualTo("bulles")
        assertThat(decoded.conversationDefaultWallpaper("group")?.key).isEqualTo("prisme")
    }

    @Test
    fun `the defaults survive the served contracts`() {
        val served = embedded.withServed(
            ServedAppearanceContracts(packs = mapOf(AppearancePackDomain.WALLPAPER to listOf(ServedAppearancePack("servi", "servi.json")))),
        )
        assertThat(served.conversationDefaultWallpaper("group")?.key).isEqualTo("signature-bulles")
    }

    private fun defaults(byType: String): JsonObject = AppearanceFixtures.parse("""{"pack":"essentiels","byType":$byType}""")
}
