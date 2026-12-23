package me.meeshy.sdk.model.appearance

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import org.junit.Test

class AppearanceTilePlanTest {

    private val catalog = AppearanceCatalog.decode(AppearanceFixtures.embeddedCatalogText())

    private fun patterns(): List<AppearanceDesign> = catalog.wallpaperPacks.flatMap { it.designs }.filter { it.tile != null }

    private fun pattern(): AppearanceDesign =
        Json { ignoreUnknownKeys = true }.decodeFromString(AppearanceDesign.serializer(), AppearanceFixtures.patternJson("motif").toString())

    @Test
    fun `every tile stroke of the catalog is a faint whisper between 0,06 and 0,32`() {
        val strokes = patterns().flatMap { it.tile!!.paths }
        assertThat(strokes).isNotEmpty()
        strokes.forEach {
            assertThat(it.opacity).isAtLeast(0.06)
            assertThat(it.opacity).isAtMost(0.32)
        }
    }

    @Test
    fun `tile pixel size is unit size times scale times density, at least one pixel`() {
        val tile = pattern().tile!!
        assertThat(AppearanceTilePlan.pixelSize(tile, 1.0)).isEqualTo(48 to 48)
        assertThat(AppearanceTilePlan.pixelSize(tile, 2.5)).isEqualTo(120 to 120)
        assertThat(AppearanceTilePlan.pixelSize(tile, 0.0001)).isEqualTo(1 to 1)
    }

    @Test
    fun `a tile renders at the screen density up to 2x, never above`() {
        assertThat(AppearanceTilePlan.renderDensity(1.0)).isEqualTo(1.0)
        assertThat(AppearanceTilePlan.renderDensity(1.5)).isEqualTo(1.5)
        assertThat(AppearanceTilePlan.renderDensity(2.0)).isEqualTo(2.0)
        assertThat(AppearanceTilePlan.renderDensity(2.625)).isEqualTo(2.0)
        assertThat(AppearanceTilePlan.renderDensity(3.5)).isEqualTo(2.0)
    }

    @Test
    fun `a capped tile is scaled up when drawn, so it covers the same screen size`() {
        assertThat(AppearanceTilePlan.drawScale(1.5)).isEqualTo(1.0)
        assertThat(AppearanceTilePlan.drawScale(2.0)).isEqualTo(1.0)
        assertThat(AppearanceTilePlan.drawScale(3.0)).isEqualTo(1.5)
        val tile = pattern().tile!!
        val (rendered, _) = AppearanceTilePlan.pixelSize(tile, AppearanceTilePlan.renderDensity(3.0))
        val (screen, _) = AppearanceTilePlan.pixelSize(tile, 3.0)
        assertThat(rendered * AppearanceTilePlan.drawScale(3.0)).isEqualTo(screen.toDouble())
    }

    @Test
    fun `an xxxhdpi screen holds a 2x bitmap of a signature tile, not a 4x one`() {
        val prisme = catalog.wallpaper("essentiels", "signature-prisme") as WallpaperDesign.Designed
        val tile = prisme.design.tile!!
        val (width, height) = AppearanceTilePlan.pixelSize(tile, AppearanceTilePlan.renderDensity(4.0))
        assertThat(width).isEqualTo(kotlin.math.ceil(tile.width * tile.scale * 2).toInt())
        assertThat(height).isEqualTo(kotlin.math.ceil(tile.height * tile.scale * 2).toInt())
    }

    @Test
    fun `only an upright tile drifts, its period is its height times its scale`() {
        val tile = pattern().tile!!
        assertThat(AppearanceTilePlan.drifts(tile)).isTrue()
        assertThat(AppearanceTilePlan.drifts(tile.copy(rotation = 12.0))).isFalse()
        assertThat(AppearanceTilePlan.driftPeriod(tile.copy(height = 260.0, scale = 2.0))).isEqualTo(520.0)
    }

    @Test
    fun `the drift follows a quarter of the scroll, upwards, and wraps every period`() {
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 0.0, periodPx = 100.0)).isEqualTo(0.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 40.0, periodPx = 100.0)).isEqualTo(-10.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 396.0, periodPx = 100.0)).isEqualTo(-99.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 400.0, periodPx = 100.0)).isEqualTo(0.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 440.0, periodPx = 100.0)).isEqualTo(-10.0)
    }

    @Test
    fun `scrolling back the other way stays inside one period, never uncovering the edge`() {
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = -40.0, periodPx = 100.0)).isEqualTo(-90.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = -400.0, periodPx = 100.0)).isEqualTo(0.0)
        listOf(-1e7, -123.4, 0.5, 987.6, 1e9).forEach {
            val offset = AppearanceTilePlan.driftOffset(it, 520.0)
            assertThat(offset).isAtMost(0.0)
            assertThat(offset).isGreaterThan(-520.0)
        }
    }

    @Test
    fun `a degenerate period or scroll holds the layer still`() {
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 40.0, periodPx = 0.0)).isEqualTo(0.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = Double.NaN, periodPx = 100.0)).isEqualTo(0.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = Double.POSITIVE_INFINITY, periodPx = 100.0)).isEqualTo(0.0)
    }

    // --- La profondeur (#25918) ------------------------------------------

    private fun layered(vararg layers: Pair<Double, Double>): AppearanceDesign {
        val tile = pattern().tile!!
        return pattern().copy(
            depth = AppearanceDepth(
                layers = layers.map { (drift, rotation) ->
                    AppearanceDepthLayer(width = 30.0, height = 40.0, scale = 2.0, rotation = rotation, paths = tile.paths, drift = drift)
                },
            ),
        )
    }

    @Test
    fun `depth layers paint from the slowest to the fastest, whatever the written order`() {
        val design = layered(0.15 to 0.0, 0.05 to 0.0)

        assertThat(AppearanceTilePlan.depthLayers(design).map { it.drift }).containsExactly(0.05, 0.15).inOrder()
        assertThat(AppearanceTilePlan.depthLayers(pattern())).isEmpty()
    }

    @Test
    fun `the drift ratio is a factor — the tile keeps its quarter, a deeper layer goes slower`() {
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 40.0, periodPx = 100.0)).isEqualTo(-10.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 40.0, periodPx = 100.0, ratio = AppearanceTilePlan.DRIFT_RATIO)).isEqualTo(-10.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 100.0, periodPx = 100.0, ratio = 0.1)).isEqualTo(-10.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 1100.0, periodPx = 100.0, ratio = 0.1)).isEqualTo(-10.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = -100.0, periodPx = 100.0, ratio = 0.1)).isEqualTo(-90.0)
    }

    @Test
    fun `a still or degenerate ratio holds the layer still`() {
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 400.0, periodPx = 100.0, ratio = 0.0)).isEqualTo(0.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 400.0, periodPx = 100.0, ratio = -0.2)).isEqualTo(0.0)
        assertThat(AppearanceTilePlan.driftOffset(scrollPx = 400.0, periodPx = 100.0, ratio = Double.NaN)).isEqualTo(0.0)
    }

    @Test
    fun `a depth layer drifts only upright and with a drift, its period is its height times its scale`() {
        val upright = AppearanceTilePlan.depthLayers(layered(0.1 to 0.0)).single()
        val still = AppearanceTilePlan.depthLayers(layered(0.0 to 0.0)).single()
        val rotated = AppearanceTilePlan.depthLayers(layered(0.1 to 12.0)).single()

        assertThat(AppearanceTilePlan.drifts(upright)).isTrue()
        assertThat(AppearanceTilePlan.drifts(still)).isFalse()
        assertThat(AppearanceTilePlan.drifts(rotated)).isFalse()
        assertThat(AppearanceTilePlan.driftPeriod(upright.tile)).isEqualTo(80.0)
        assertThat(AppearanceTilePlan.spread(rotated.tile)).isEqualTo(AppearanceTilePlan.ROTATION_SPREAD)
    }

    @Test
    fun `each depth layer has its own cache key, apart from the tile and from its sibling`() {
        val design = layered(0.05 to 0.0, 0.15 to 0.0)
        val tile = AppearanceTilePlan.key(design, AppearanceScheme.LIGHT, "#6366F1", 2.0)
        val far = AppearanceTilePlan.layerKey(design, 0, AppearanceScheme.LIGHT, "#6366F1", 2.0)
        val near = AppearanceTilePlan.layerKey(design, 1, AppearanceScheme.LIGHT, "#6366F1", 2.0)

        assertThat(setOf(tile, far, near)).hasSize(3)
        assertThat(AppearanceTilePlan.layerKey(design, 0, AppearanceScheme.LIGHT, "#6366F1", 2.0)).isEqualTo(far)
        assertThat(AppearanceTilePlan.layerKey(design, 0, AppearanceScheme.DARK, "#6366F1", 2.0)).isNotEqualTo(far)
    }

    @Test
    fun `adding depth to a design changes its tile key, so a pack update repaints`() {
        assertThat(AppearanceTilePlan.key(layered(0.1 to 0.0), AppearanceScheme.LIGHT, "#6366F1", 2.0))
            .isNotEqualTo(AppearanceTilePlan.key(pattern(), AppearanceScheme.LIGHT, "#6366F1", 2.0))
    }

    @Test
    fun `a rotated layer is enlarged one and a half times, an upright one is not`() {
        val tile = pattern().tile!!
        assertThat(AppearanceTilePlan.spread(tile)).isEqualTo(1.0)
        assertThat(AppearanceTilePlan.spread(tile.copy(rotation = 12.0))).isEqualTo(1.5)
    }

    @Test
    fun `the key tells design, scheme, accent and density apart`() {
        val design = pattern()
        val base = AppearanceTilePlan.key(design, AppearanceScheme.LIGHT, "#6366F1", 2.0)
        assertThat(AppearanceTilePlan.key(design, AppearanceScheme.LIGHT, "#6366F1", 2.0)).isEqualTo(base)
        assertThat(AppearanceTilePlan.key(design, AppearanceScheme.DARK, "#6366F1", 2.0)).isNotEqualTo(base)
        assertThat(AppearanceTilePlan.key(design, AppearanceScheme.LIGHT, "#FF0000", 2.0)).isNotEqualTo(base)
        assertThat(AppearanceTilePlan.key(design, AppearanceScheme.LIGHT, "#6366F1", 3.0)).isNotEqualTo(base)
    }

    @Test
    fun `the key follows the content of a design that a pack changed under the same key`() {
        val design = pattern()
        val edited = design.copy(tile = design.tile!!.copy(scale = 2.0))
        assertThat(AppearanceTilePlan.key(edited, AppearanceScheme.LIGHT, "#6366F1", 1.0))
            .isNotEqualTo(AppearanceTilePlan.key(design, AppearanceScheme.LIGHT, "#6366F1", 1.0))
    }

    @Test
    fun `an invalid accent shares the indigo key`() {
        val design = pattern()
        assertThat(AppearanceTilePlan.key(design, AppearanceScheme.LIGHT, "nope", 1.0))
            .isEqualTo(AppearanceTilePlan.key(design, AppearanceScheme.LIGHT, "#6366f1", 1.0))
    }

    @Test
    fun `the cache is bounded to thirty two entries and evicts the least recently used`() {
        val cache = BoundedLruCache<String, Int>(AppearanceTilePlan.CACHE_CAPACITY)
        repeat(32) { cache.getOrPut("k$it") { it } }
        cache["k0"]
        cache.getOrPut("k32") { 32 }
        assertThat(cache.size).isEqualTo(32)
        assertThat(cache["k0"]).isEqualTo(0)
        assertThat(cache["k1"]).isNull()
    }

    @Test
    fun `a tile renders once per key and a failed render is not cached`() {
        val cache = BoundedLruCache<String, Int>(4)
        var renders = 0
        repeat(3) { cache.getOrPut("a") { ++renders } }
        assertThat(renders).isEqualTo(1)
        assertThat(cache.getOrPut("b") { null }).isNull()
        assertThat(cache.size).isEqualTo(1)
    }
}
