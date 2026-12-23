package me.meeshy.sdk.model.appearance

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import me.meeshy.sdk.model.appearance.AppearanceFixtures.array
import me.meeshy.sdk.model.appearance.AppearanceFixtures.catalog
import me.meeshy.sdk.model.appearance.AppearanceFixtures.gradientJson
import me.meeshy.sdk.model.appearance.AppearanceFixtures.number
import me.meeshy.sdk.model.appearance.AppearanceFixtures.pack
import me.meeshy.sdk.model.appearance.AppearanceFixtures.parse
import me.meeshy.sdk.model.appearance.AppearanceFixtures.patternJson
import me.meeshy.sdk.model.appearance.AppearanceFixtures.with
import org.junit.Test

/**
 * La PROFONDEUR d'un fond (#25915, #25918) — miroir de `packages/shared/__tests__/appearance-depth.test.ts` : un dégradé de
 * fond (`backdrop`) et jusqu'à deux couches sous la forme, chacune avec sa dérive. Le bloc est FACULTATIF et ADDITIF : un
 * bloc illisible coûte la profondeur, jamais le fond ; une couche illisible ne coûte qu'elle-même.
 */
class AppearanceDepthTest {

    private fun stroke(opacity: Double = 0.08, d: String = "M0 0L10 10"): JsonObject =
        parse("""{"d":"$d","role":"ink","opacity":$opacity,"width":1}""")

    private fun layer(drift: Double, opacity: Double = 0.08, width: Int = 40, rotation: Int = 0): JsonObject =
        parse("""{"width":$width,"height":40,"scale":2,"rotation":$rotation,"drift":$drift,"paths":[]}""")
            .with("paths" to array(stroke(opacity)))

    private val backdrop: JsonObject = parse(
        """{"angle":160,"stops":[{"role":"base","at":0},{"role":"soft","at":1}],
          "blobs":[{"x":0.2,"y":0.1,"r":0.6,"role":"accent","opacity":0.1}]}""",
    )

    private fun depth(vararg layers: JsonElement, withBackdrop: Boolean = true): JsonObject = buildJsonObject {
        if (withBackdrop) put("backdrop", backdrop)
        put("layers", JsonArray(layers.toList()))
    }

    private fun decode(design: JsonObject): AppearanceDesign? =
        AppearanceCatalog.decode(catalog(wallpapers = listOf(pack("essentiels", "designs", design))).toString())
            .wallpaperPacks.firstOrNull()?.designs?.firstOrNull()

    private fun decodeBanner(design: JsonObject): AppearanceDesign? =
        AppearanceCatalog.decode(catalog(banners = listOf(pack("bannieres", "designs", design))).toString())
            .bannerPacks.firstOrNull()?.designs?.firstOrNull()

    // --- Le décodage ------------------------------------------------------

    @Test
    fun `a design without depth stays readable — the block is optional`() {
        val design = decode(patternJson())

        assertThat(design).isNotNull()
        assertThat(design!!.depth).isNull()
    }

    @Test
    fun `a design carries a backdrop and up to two layers, each with its own drift`() {
        val design = decode(patternJson().with("depth" to depth(layer(0.08), layer(0.15))))!!

        assertThat(design.depth!!.layers.map { it.drift }).containsExactly(0.08, 0.15).inOrder()
        assertThat(design.depth!!.backdrop!!.angle).isEqualTo(160.0)
        assertThat(design.depth!!.backdrop!!.blobs).hasSize(1)
    }

    @Test
    fun `an unreadable depth block costs only the depth, the design keeps its tile`() {
        val plain = decode(patternJson())!!

        listOf<JsonElement>(number(3), array(), parse("""{"layers":"non"}""")).forEach { broken ->
            val design = decode(patternJson().with("depth" to broken))

            assertThat(design).isNotNull()
            assertThat(design!!.depth).isNull()
            assertThat(design.tile).isEqualTo(plain.tile)
        }
    }

    @Test
    fun `an unreadable backdrop costs only itself, the layers stay`() {
        val broken = depth(layer(0.1)).with("backdrop" to parse("""{"angle":160,"stops":[{"role":"base","at":0}]}"""))

        val design = decode(patternJson().with("depth" to broken))!!

        assertThat(design.depth!!.backdrop).isNull()
        assertThat(design.depth!!.layers.map { it.drift }).containsExactly(0.1)
    }

    @Test
    fun `a layer out of the contract costs only itself — drift outside 0 to 0,5, no path, unreadable path`() {
        val noPath = layer(0.2).with("paths" to array())
        val badPath = layer(0.2).with("paths" to array(stroke(d = "<script>")))
        listOf(layer(0.6), layer(-0.1), noPath, badPath, layer(0.1, rotation = 60)).forEach { broken ->
            val design = decode(patternJson().with("depth" to depth(broken, layer(0.12))))!!

            assertThat(design.depth!!.layers.map { it.drift }).containsExactly(0.12)
        }
    }

    @Test
    fun `the drift bounds are inclusive — a still layer and the fastest one both read`() {
        val design = decode(patternJson().with("depth" to depth(layer(0.0), layer(0.5))))!!

        assertThat(design.depth!!.layers.map { it.drift }).containsExactly(0.0, 0.5).inOrder()
    }

    @Test
    fun `a third layer is an abuse — the whole depth is refused, never the design`() {
        val design = decode(patternJson().with("depth" to depth(layer(0.05), layer(0.1), layer(0.15))))

        assertThat(design).isNotNull()
        assertThat(design!!.depth).isNull()
    }

    @Test
    fun `depth layers have their own path budget, distinct from the tile one`() {
        val long = "M0 0" + "L1 1".repeat(990)
        fun filled(count: Int) = layer(0.1).with("paths" to JsonArray(List(count) { stroke(d = long) }))

        assertThat(decode(patternJson().with("depth" to depth(filled(6))))!!.depth!!.layers).hasSize(1)
        assertThat(7 * long.length).isGreaterThan(AppearanceDepth.MAX_PATH_LENGTH)
        assertThat(decode(patternJson().with("depth" to depth(filled(4), filled(3))))!!.depth).isNull()
    }

    @Test
    fun `a layer too inked for a wallpaper is dropped alone there, and stays readable on a banner`() {
        val inked = patternJson().with("depth" to depth(layer(0.1, opacity = 0.2), layer(0.2)))

        assertThat(decode(inked)!!.depth!!.layers.map { it.drift }).containsExactly(0.2)
        assertThat(decodeBanner(inked)!!.depth!!.layers.map { it.drift }).containsExactly(0.1, 0.2).inOrder()
    }

    @Test
    fun `a layer above the banner ink is dropped on every surface`() {
        val inked = patternJson().with("depth" to depth(layer(0.1, opacity = 0.4), layer(0.2)))

        assertThat(decode(inked)!!.depth!!.layers.map { it.drift }).containsExactly(0.2)
        assertThat(decodeBanner(inked)!!.depth!!.layers.map { it.drift }).containsExactly(0.2)
    }

    @Test
    fun `a backdrop never lies under a design that IS a gradient — ignored, its layers kept`() {
        val design = decode(gradientJson().with("depth" to depth(layer(0.1))))!!

        assertThat(design.style).isEqualTo(AppearanceDesignStyle.GRADIENT)
        assertThat(design.gradient).isNotNull()
        assertThat(design.depth!!.backdrop).isNull()
        assertThat(design.backdrop).isNull()
        assertThat(design.depth!!.layers).hasSize(1)
    }

    @Test
    fun `under a pattern the backdrop replaces the flat base`() {
        val design = decode(patternJson().with("depth" to depth(layer(0.1))))!!

        assertThat(design.backdrop).isEqualTo(design.depth!!.backdrop)
        assertThat(decode(patternJson())!!.backdrop).isNull()
    }

    @Test
    fun `fields unknown inside the depth are tolerated — a newer gateway costs nothing`() {
        val newer = depth(layer(0.1).with("blend" to AppearanceFixtures.text("screen"))).with("parallax" to number(2))

        val design = decode(patternJson().with("depth" to newer))!!

        assertThat(design.depth!!.layers).hasSize(1)
    }

    @Test
    fun `a reader that ignores the depth reads the same tile`() {
        assertThat(decode(patternJson().with("depth" to depth(layer(0.1))))!!.tile).isEqualTo(decode(patternJson())!!.tile)
    }

    // --- Les contrats servis ----------------------------------------------

    @Test
    fun `a served wallpaper contract obeys the wallpaper ink, a served banner contract the banner one`() {
        val design = patternJson().with("depth" to depth(layer(0.1, opacity = 0.2), layer(0.2)))
        fun served(domain: String) = buildJsonObject {
            put("domain", domain)
            put("designs", array(design))
        }.toString()

        val wallpaper = ServedAppearanceContract.parse(served("wallpaper")) as ServedAppearanceContract.Designs
        val banner = ServedAppearanceContract.parse(served("banner")) as ServedAppearanceContract.Designs

        assertThat(wallpaper.designs.single().depth!!.layers.map { it.drift }).containsExactly(0.2)
        assertThat(banner.designs.single().depth!!.layers).hasSize(2)
    }

    // --- Le vrai fichier embarqué : vrai aujourd'hui comme quand chaque fond porte sa profondeur ----

    private val embeddedRoot: JsonObject = parse(AppearanceFixtures.embeddedCatalogText())
    private val embedded: AppearanceCatalog = AppearanceCatalog.decode(AppearanceFixtures.embeddedCatalogText())

    private fun declaredLayers(section: String): List<Int> = (embeddedRoot[section] as JsonArray).flatMap { pack ->
        ((pack as JsonObject)["designs"] as JsonArray).map { design ->
            (((design as JsonObject)["depth"] as? JsonObject)?.get("layers") as? JsonArray)?.size ?: 0
        }
    }

    @Test
    fun `no depth layer of the embedded file is silently lost`() {
        assertThat(embedded.wallpaperPacks.flatMap { it.designs }.map { it.depth?.layers?.size ?: 0 })
            .isEqualTo(declaredLayers("wallpapers"))
        assertThat(embedded.bannerPacks.flatMap { it.designs }.map { it.depth?.layers?.size ?: 0 })
            .isEqualTo(declaredLayers("banners"))
    }

    @Test
    fun `every backdrop the embedded file declares is read`() {
        fun declared(section: String) = (embeddedRoot[section] as JsonArray).flatMap { pack ->
            ((pack as JsonObject)["designs"] as JsonArray).map { (((it as JsonObject)["depth"] as? JsonObject)?.get("backdrop")) != null }
        }

        assertThat(embedded.wallpaperPacks.flatMap { it.designs }.map { it.depth?.backdrop != null }).isEqualTo(declared("wallpapers"))
        assertThat(embedded.bannerPacks.flatMap { it.designs }.map { it.depth?.backdrop != null }).isEqualTo(declared("banners"))
    }

    @Test
    fun `every depth layer of the embedded wallpapers is a faint whisper between 0,06 and 0,12, drifting within 0 to 0,5`() {
        val layers = embedded.wallpaperPacks.flatMap { it.designs }.flatMap { it.depth?.layers.orEmpty() }

        layers.forEach { layer ->
            assertThat(layer.drift).isAtLeast(0.0)
            assertThat(layer.drift).isAtMost(AppearanceDepth.MAX_DRIFT)
            layer.paths.forEach {
                assertThat(it.opacity).isAtLeast(0.06)
                assertThat(it.opacity).isAtMost(AppearanceDesignSurface.WALLPAPER.maxPatternOpacity)
            }
        }
    }

    @Test
    fun `no embedded gradient carries a backdrop`() {
        val gradients = (embedded.wallpaperPacks + embedded.bannerPacks).flatMap { it.designs }
            .filter { it.style == AppearanceDesignStyle.GRADIENT }

        assertThat(gradients.mapNotNull { it.depth?.backdrop }).isEmpty()
    }
}
