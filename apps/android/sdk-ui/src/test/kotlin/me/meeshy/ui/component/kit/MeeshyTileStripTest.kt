package me.meeshy.ui.component.kit

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.float
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.ui.theme.MeeshyControlSize
import org.junit.Test

/**
 * K19 — la bande de vignettes : ses lois, sa recette, sa géométrie et son suivi du défilement, lus sur les vecteurs
 * partagés (`docs/product/kit/K19-MeeshyTileStrip.vectors.json`, écrits par le lot iOS). Miroir de `MeeshyTileStripTests`
 * (iOS). Le rendu, les gestes et l'accessibilité vivent dans `MeeshyTileStripBehaviorTest`.
 */
class MeeshyTileStripTest {

    private fun vectors(): JsonObject {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "docs/product/kit/K19-MeeshyTileStrip.vectors.json") }
            .first { it.exists() }
        return Json.parseToJsonElement(file.readText()).jsonObject
    }

    private fun JsonObject.rowsOf(key: String): List<JsonObject> = getValue(key).jsonArray.map { it.jsonObject }

    private fun JsonObject.obj(key: String): JsonObject = getValue(key).jsonObject

    private fun JsonObject.int(key: String): Int = getValue(key).jsonPrimitive.int

    private fun JsonObject.intOrNull(key: String): Int? = getValue(key).takeUnless { it is JsonNull }?.jsonPrimitive?.int

    private fun JsonObject.float(key: String): Float = getValue(key).jsonPrimitive.float

    private fun JsonObject.double(key: String): Double = getValue(key).jsonPrimitive.double

    private fun JsonObject.bool(key: String): Boolean = getValue(key).jsonPrimitive.boolean

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    private fun JsonObject.textOrNull(key: String): String? = getValue(key).takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun geometryOf(row: JsonObject, count: Int = row.int("count")): MeeshyTileStripGeometry = MeeshyTileStripGeometry(
        tileWidth = row.float("tileWidth"),
        tileHeight = row["tileHeight"]?.jsonPrimitive?.float ?: MeeshyTileMetrics.DEFAULT_HEIGHT.value,
        spacing = row.float("spacing"),
        inset = row.float("inset"),
        count = count,
    )

    // region Les valeurs propres

    @Test
    fun `les valeurs propres de la recette sont celles des vecteurs`() {
        val v = vectors()

        assertThat(MeeshyTileRecipe.DISABLED_OPACITY).isEqualTo(v.float("disabledOpacity"))
        assertThat(MeeshyTileRecipe.PRESSED_OPACITY).isEqualTo(v.float("pressedOpacity"))
        assertThat(MeeshyTileRecipe.PLACEHOLDER_VEIL).isEqualTo(v.float("placeholderVeil"))
        assertThat(MeeshyTileRecipe.NEIGHBOUR_SCALE).isEqualTo(v.float("neighbourScale"))
        assertThat(MeeshyTileRecipe.NEIGHBOUR_OPACITY).isEqualTo(v.float("neighbourOpacity"))
        assertThat(MeeshyTileRecipe.RING_FADE_MILLIS).isEqualTo(v.int("ringFadeMs"))
        assertThat(MeeshyTileRecipe.EDGE_FADE_MILLIS).isEqualTo(v.int("edgeFadeMs"))
        assertThat(MeeshyTileRecipe.REVEAL_MILLIS).isEqualTo(v.int("revealMs"))
        assertThat(MeeshyTileRecipe.REST_MILLIS).isEqualTo(v.int("restMs"))
        assertThat(MeeshyTileRecipe.EDGE_FADE_DP).isEqualTo(v.float("edgeFade"))
        assertThat(MeeshyScrollEdges.TOLERANCE).isEqualTo(v.float("edgeTolerance"))
    }

    @Test
    fun `la cible tactile est celle d'Android et les mesures de la vignette celles de la planche`() {
        val v = vectors()
        val tile = v.obj("tile")

        assertThat(MeeshyControlSize.minTouchTarget.value).isEqualTo(v.obj("tapTarget").float("android"))
        assertThat(MeeshyTileMetrics.DEFAULT_WIDTH.value).isEqualTo(tile.float("width"))
        assertThat(MeeshyTileMetrics.DEFAULT_HEIGHT.value).isEqualTo(tile.float("height"))
        assertThat(MeeshyTileMetrics.RADIUS.value).isEqualTo(tile.float("radius"))
        assertThat(MeeshyTileMetrics.FILL_RADIUS.value).isEqualTo(tile.float("fillRadius"))
        assertThat(MeeshyTileMetrics.SPACING.value).isEqualTo(tile.float("spacing"))
        assertThat(MeeshyTileMetrics.ROW_SPACING.value).isEqualTo(tile.float("rowSpacing"))
        assertThat(MeeshyTileMetrics.NAME_GAP.value).isEqualTo(tile.float("nameGap"))
        assertThat(MeeshyTileMetrics.NAME_MAX_LINES).isEqualTo(tile.int("nameLines"))
        assertThat(MeeshyTileMetrics.RING_GAP.value).isEqualTo(tile.float("ringGap"))
        assertThat(MeeshyTileMetrics.RING_LINE.value).isEqualTo(tile.float("ringLine"))
        assertThat(MeeshyTileMetrics.RESERVE.value).isEqualTo(tile.float("reserve"))
        assertThat(MeeshyTileMetrics.DEFAULT_COLUMNS).isEqualTo(v.int("gridColumns"))
    }

    // endregion

    // region Les lois de la bande

    @Test
    fun `la vignette au centre suit chaque defilement des vecteurs`() {
        vectors().rowsOf("centered").forEach { row ->
            val index = MeeshyTileStripRule.centeredIndex(row.float("scrolled"), row.float("pitch"), row.int("count"))

            assertThat(index).isEqualTo(row.intOrNull("index"))
        }
    }

    @Test
    fun `un pas est borne aux extremites et part de la premiere sans courante`() {
        vectors().rowsOf("stepping").forEach { row ->
            val ids = (0 until row.int("count")).toList()

            val next = MeeshyTileStripRule.stepping(row.intOrNull("selection"), ids, row.int("step"))

            assertThat(next).isEqualTo(row.intOrNull("next"))
        }
    }

    @Test
    fun `un toucher ne repond que sur une autre vignette active`() {
        vectors().rowsOf("responds").forEach { row ->
            val responds = MeeshyTileStripRule.responds(
                tapped = row.text("tapped"),
                selection = row.textOrNull("selection"),
                isEnabled = row.bool("enabled"),
            )

            assertThat(responds).isEqualTo(row.bool("responds"))
        }
    }

    @Test
    fun `les noms se lisent selon la disposition, jamais deux fois le meme`() {
        vectors().rowsOf("names").forEach { row ->
            val layout = when (row.text("layout")) {
                "strip" -> MeeshyTileStripLayout.Strip
                "grid" -> MeeshyTileStripLayout.Grid()
                else -> MeeshyTileStripLayout.Carousel()
            }
            val names = when (row.text("names")) {
                "each" -> MeeshyTileNames.Each
                "current" -> MeeshyTileNames.Current
                else -> MeeshyTileNames.None
            }

            assertWithMessage("${row.text("layout")} ${row.text("names")} sur la vignette")
                .that(MeeshyTileStripRule.namesOnEachTile(names, layout)).isEqualTo(row.bool("onTile"))
            assertWithMessage("${row.text("layout")} ${row.text("names")} sous la bande")
                .that(MeeshyTileStripRule.nameUnderStrip(names, layout)).isEqualTo(row.bool("underStrip"))
        }
    }

    @Test
    fun `en solo seule la courante reste, et sans courante rien`() {
        val tiles = listOf("a", "b", "c").map { MeeshyTile(id = it, title = it) }

        assertThat(MeeshyTileStripRule.shown(tiles, "b", isSolo = false)).isEqualTo(tiles)
        assertThat(MeeshyTileStripRule.shown(tiles, "b", isSolo = true).map { it.id }).containsExactly("b")
        assertThat(MeeshyTileStripRule.shown(tiles, null, isSolo = true)).isEmpty()
        assertThat(MeeshyTileStripRule.shown(tiles, "z", isSolo = true)).isEmpty()
    }

    // endregion

    // region Les bords

    @Test
    fun `l'estompe suit la loi des bords, jamais quand tout tient`() {
        vectors().rowsOf("edges").forEach { row ->
            val edges = MeeshyScrollEdges.of(row.float("content"), row.float("viewport"), row.float("offset"))

            assertThat(edges).isEqualTo(MeeshyScrollEdges(start = row.bool("start"), end = row.bool("end")))
        }
    }

    // endregion

    // region La recette

    @Test
    fun `la recette de chaque etat, surface et style est celle des vecteurs`() {
        val rows = vectors().rowsOf("recipe")
        assertThat(rows).hasSize(32)
        rows.forEach { row ->
            val recipe = MeeshyTileRecipe.resolve(
                surface = if (row.text("surface") == "theme") MeeshyTileSurface.Theme else MeeshyTileSurface.OnMedia,
                selectionStyle = if (row.text("style") == "fill") MeeshyTileSelectionStyle.Fill else MeeshyTileSelectionStyle.Ring,
                isSelected = row.bool("selected"),
                isPressed = row.bool("pressed"),
                isHovered = row.bool("hovered"),
                isEnabled = row.bool("enabled"),
            )

            assertThat(recipe.tone).isEqualTo(if (row.text("tone") == "themeInk") MeeshyTileTone.ThemeInk else MeeshyTileTone.OnMedia)
            assertThat(recipe.ringOpacity).isEqualTo(row.float("ringOpacity"))
            assertThat(recipe.fillOpacity).isEqualTo(row.float("fillOpacity"))
            assertThat(recipe.opacity).isEqualTo(row.float("opacity"))
            assertThat(recipe.fillInk).isEqualTo(
                when (row.textOrNull("fillInk")) {
                    "indigo950" -> MeeshyTileInk.Indigo950
                    "themeInverse" -> MeeshyTileInk.ThemeInverse
                    else -> null
                },
            )
            assertThat(recipe.isActionEnabled).isEqualTo(row.bool("enabled"))
        }
    }

    @Test
    fun `une vignette desactivee ne repond ni ne joue rien`() {
        val off = MeeshyTileRecipe.resolve(MeeshyTileSurface.OnMedia, MeeshyTileSelectionStyle.Ring, isSelected = false, isEnabled = false)
        val on = MeeshyTileRecipe.resolve(MeeshyTileSurface.OnMedia, MeeshyTileSelectionStyle.Ring, isSelected = false)

        assertThat(off.respondsToTouch).isFalse()
        assertThat(off.playsHaptic).isFalse()
        assertThat(on.respondsToTouch).isTrue()
        assertThat(on.playsHaptic).isTrue()
    }

    // endregion

    // region Le suivi du defilement

    @Test
    fun `le defilement ne choisit que ce que le doigt traverse, chaque scenario des vecteurs`() {
        vectors().rowsOf("follow").forEach { scenario ->
            val follow = MeeshyTileStripFollow()
            scenario.getValue("steps").jsonArray.map { it.jsonObject }.forEachIndexed { number, step ->
                val label = "${scenario.text("name")} / étape ${number + 1} (${step.text("op")})"
                when (step.text("op")) {
                    "begin" -> follow.begin(step.intOrNull("chosen"))
                    "centered" -> assertWithMessage(label)
                        .that(follow.centered(step.int("index"), step.intOrNull("chosen"), step.bool("selects")))
                        .isEqualTo(step.intOrNull("returns"))
                    "chose" -> assertWithMessage(label).that(follow.chose(step.int("index"))).isEqualTo(step.intOrNull("returns"))
                    "settled" -> {
                        val expected = step.getValue("returns").jsonObject
                        val rest = follow.settled(step.intOrNull("chosen"), step.bool("selects"))
                        assertWithMessage(label).that(rest).isEqualTo(
                            when (expected.text("rest")) {
                                "choose" -> MeeshyTileStripFollow.Rest.Choose(expected.int("index"))
                                "rejoin" -> MeeshyTileStripFollow.Rest.Rejoin(expected.int("index"))
                                else -> MeeshyTileStripFollow.Rest.Nothing
                            },
                        )
                    }
                    else -> error("opération inconnue : ${step.text("op")}")
                }
            }
        }
    }

    // endregion

    // region La geometrie

    @Test
    fun `la plage visible ne compte pas une vignette qui touche juste le bord`() {
        vectors().rowsOf("visible").forEach { row ->
            val range = geometryOf(row).visibleRange(offset = row.float("offset"), viewport = row.float("viewport"))

            val expected = row.getValue("visible").takeUnless { it is JsonNull }?.jsonArray?.map { it.jsonPrimitive.int }
            assertThat(range?.let { listOf(it.first, it.last) }).isEqualTo(expected)
        }
    }

    @Test
    fun `le cadre, le pas et la largeur du contenu suivent la planche`() {
        val v = vectors()
        v.rowsOf("frames").forEach { row ->
            val frame = geometryOf(row, count = 10).frame(row.int("index"))

            assertThat(frame).isEqualTo(
                MeeshyTileFrame(row.float("x"), row.float("y"), row.float("width"), row.float("height")),
            )
        }
        v.rowsOf("pitch").forEach { row ->
            val geometry = MeeshyTileStripGeometry(row.float("tileWidth"), 72f, row.float("spacing"), 0f, 1)

            assertThat(geometry.pitch).isEqualTo(row.float("pitch"))
        }
        v.rowsOf("contentWidth").forEach { row ->
            assertThat(geometryOf(row).contentWidth).isEqualTo(row.float("width"))
        }
    }

    @Test
    fun `la cellule d'une grille partage la largeur en colonnes egales aux proportions de la vignette`() {
        vectors().rowsOf("gridCells").forEach { row ->
            val cell = MeeshyTileStripGeometry.gridCell(
                width = row.float("width"),
                columns = row.int("columns"),
                spacing = row.float("spacing"),
                tileWidth = row.float("tileWidth"),
                tileHeight = row.float("tileHeight"),
            )

            assertThat(cell.first).isWithin(0.01f).of(row.float("cellWidth"))
            assertThat(cell.second).isWithin(0.01f).of(row.float("cellHeight"))
        }
    }

    @Test
    fun `la cible d'une vignette est d'au moins 48 dp dans chaque sens sans rien changer a l'apercu`() {
        assertThat(MeeshyTileStripGeometry.target(width = 40f, height = 40f)).isEqualTo(48f to 48f)
        assertThat(MeeshyTileStripGeometry.target(width = 56f, height = 72f)).isEqualTo(56f to 72f)
    }

    @Test
    fun `la plage visible ne part qu'au changement de plage`() {
        val tracker = MeeshyTileVisibleRangeTracker()

        assertThat(tracker.reports(0..4)).isTrue()
        assertThat(tracker.reports(0..4)).isFalse()
        assertThat(tracker.reports(1..5)).isTrue()
        assertThat(tracker.reports(null)).isTrue()
        assertThat(tracker.reports(null)).isFalse()
    }

    // endregion

    // region Le toucher

    @Test
    fun `un toucher choisit une fois et joue un impact, la courante et une desactivee rien`() {
        val chosen = mutableListOf<String>()
        var impacts = 0

        val acted = MeeshyTileStripTrigger.perform("b", selection = "a", isEnabled = true, haptic = MeeshyTileHaptic.Light, play = { impacts++ }) { chosen += it }
        val current = MeeshyTileStripTrigger.perform("a", selection = "a", isEnabled = true, haptic = MeeshyTileHaptic.Light, play = { impacts++ }) { chosen += it }
        val off = MeeshyTileStripTrigger.perform("c", selection = "a", isEnabled = false, haptic = MeeshyTileHaptic.Light, play = { impacts++ }) { chosen += it }

        assertThat(acted).isTrue()
        assertThat(current).isFalse()
        assertThat(off).isFalse()
        assertThat(chosen).containsExactly("b")
        assertThat(impacts).isEqualTo(1)
    }

    @Test
    fun `none laisse l'hote jouer son propre retour`() {
        var impacts = 0
        var chosen = 0

        MeeshyTileStripTrigger.perform("b", selection = "a", isEnabled = true, haptic = MeeshyTileHaptic.None, play = { impacts++ }) { chosen++ }

        assertThat(chosen).isEqualTo(1)
        assertThat(impacts).isEqualTo(0)
    }

    // endregion

    // region Ce que le lecteur d'ecran entend

    @Test
    fun `une bande et une grille sont des choix, un carrousel un element ajustable`() {
        assertThat(MeeshyTileStripAccessibility.role(MeeshyTileStripLayout.Strip)).isEqualTo(MeeshyTileRole.Choice)
        assertThat(MeeshyTileStripAccessibility.role(MeeshyTileStripLayout.Grid())).isEqualTo(MeeshyTileRole.Choice)
        assertThat(MeeshyTileStripAccessibility.role(MeeshyTileStripLayout.Carousel())).isEqualTo(MeeshyTileRole.Adjustable)
    }

    @Test
    fun `la valeur d'un carrousel est le nom de la courante, vide sans courante`() {
        val tiles = listOf(
            MeeshyTile(id = "a", title = "Aucun"),
            MeeshyTile(id = "b", title = "", accessibilityLabel = "Noir et blanc"),
            MeeshyTile(id = "c", title = "Film", subtitle = "Kodak"),
        )

        assertThat(MeeshyTileStripAccessibility.value(tiles, "a")).isEqualTo("Aucun")
        assertThat(MeeshyTileStripAccessibility.value(tiles, "b")).isEqualTo("Noir et blanc")
        assertThat(MeeshyTileStripAccessibility.value(tiles, "c")).isEqualTo("Film, Kodak")
        assertThat(MeeshyTileStripAccessibility.value(tiles, null)).isEmpty()
        assertThat(MeeshyTileStripAccessibility.value(tiles, "z")).isEmpty()
    }

    @Test
    fun `le nom lu d'une vignette prefere son accessibilityLabel, puis le titre, puis le sous-titre`() {
        assertThat(MeeshyTile(id = 1, title = "Chaud").name).isEqualTo("Chaud")
        assertThat(MeeshyTile(id = 1, title = "Chaud", accessibilityLabel = "Look chaud").name).isEqualTo("Look chaud")
        assertThat(MeeshyTile(id = 1, title = "Chaud", subtitle = "Doux").name).isEqualTo("Chaud, Doux")
        assertThat(MeeshyTile(id = 1, title = "Chaud", subtitle = "").name).isEqualTo("Chaud")
        assertThat(MeeshyTile(id = 1, title = "").hasAccessibleName).isFalse()
        assertThat(MeeshyTile(id = 1, title = "", accessibilityLabel = "Police").hasAccessibleName).isTrue()
    }

    // endregion

    // region Les gardes de source

    @Test
    fun `les sources de K19 n'ont ni verre, ni type du composer ou des appels, ni chaine`() {
        val forbidden = listOf(
            "MeeshyGlass", "LiquidGlass", "BlurEffect", "RenderEffect", "Modifier.blur", "ComposerLook", "ComposerPhoto",
            "CallMode", "CallFrame", "VideoFilter", "stringResource", "R.string", "Color(0x", "Color.White", "Color.Black",
        )
        val sources = k19Sources()

        assertThat(sources.map { it.name }).containsAtLeast("MeeshyTileStrip.kt", "MeeshyTileRecipe.kt", "MeeshyTileStripRule.kt")
        sources.forEach { file ->
            val code = withoutComments(file.readText())
            forbidden.forEach { word -> assertWithMessage("${file.name} contient $word").that(code.contains(word)).isFalse() }
        }
    }

    private fun withoutComments(source: String): String =
        source
            .replace(Regex("""/\*.*?\*/""", RegexOption.DOT_MATCHES_ALL), "")
            .replace(Regex("""//[^\n]*"""), "")

    private fun k19Sources(): List<File> {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }
            .first { File(it, "docs/product/kit/K19-MeeshyTileStrip.vectors.json").exists() }
        return File(root, "apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit")
            .listFiles { file -> file.name.startsWith("MeeshyTile") && file.extension == "kt" }
            .orEmpty()
            .toList()
    }

    // endregion
}
