package me.meeshy.ui.component.kit

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

/**
 * K10 — la pilule de verre du bas, lue comme des LOIS : l'ajustement des boutons (48, 44, 40, puis défilement), la
 * largeur, la présence (retrait par le bord, grâce du fondu), la marge du dock, puis les gardes de source (un seul verre,
 * aucun geste, aucune couleur en dur). Les mesures viennent du fichier de vecteurs que lisent aussi iOS et le web
 * (`docs/product/kit/K10-MeeshyGlassPill.vectors.json`). Miroir de `MeeshyGlassPillTests` (iOS). Le rendu, les gestes et
 * l'accessibilité vivent dans `MeeshyGlassPillBehaviorTest`.
 */
class MeeshyGlassPillTest {

    // region Loi d'ajustement

    @Test
    fun `chaque vecteur - largeur, nombre, action principale - rend la taille, le defilement et la largeur attendus`() {
        rows("fit").forEach { row ->
            val fit = MeeshyGlassPillFit.resolve(
                availableWidth = MeeshyGlassPillFit.place(forHostWidth = row.float("hostWidth")),
                buttonCount = row.int("buttonCount"),
                primaryWidth = row.floatOrNull("primaryWidth"),
            )
            assertWithMessage("$row taille").that(fit.size.diameterDp).isEqualTo(row.float("size"))
            assertWithMessage("$row defilement").that(fit.scrolls).isEqualTo(row.bool("scrolls"))
            assertWithMessage("$row largeur").that(fit.width).isEqualTo(row.float("width"))
        }
    }

    @Test
    fun `la meme loi sur des largeurs mesurees rend celle des diametres`() {
        rows("fit").filter { it.floatOrNull("primaryWidth") != null || it.int("buttonCount") > 0 }.forEach { row ->
            val size = MeeshyGlassPillRecipe.sizes.firstOrNull { it.diameterDp == row.float("size") } ?: return@forEach
            val widths = List(row.int("buttonCount")) { size.diameterDp }
            val measured = MeeshyGlassPillFit.requiredWidth(widths, row.floatOrNull("primaryWidth"))
            val counted = MeeshyGlassPillFit.requiredWidth(row.int("buttonCount"), size.diameterDp, row.floatOrNull("primaryWidth"))
            assertWithMessage("$row").that(measured).isEqualTo(counted)
            if (!row.bool("scrolls")) assertWithMessage("$row").that(measured).isEqualTo(row.float("width"))
        }
    }

    @Test
    fun `sept outils - 44 a 390, 40 a 360, 40 qui defile a 320`() {
        fun fit(host: Float) = MeeshyGlassPillFit.resolve(MeeshyGlassPillFit.place(host), buttonCount = 7)
        assertThat(fit(390f).size).isEqualTo(MeeshyGlassButtonSize.S44)
        assertThat(fit(390f).scrolls).isFalse()
        assertThat(fit(360f).size).isEqualTo(MeeshyGlassButtonSize.S40)
        assertThat(fit(360f).scrolls).isFalse()
        assertThat(fit(320f).size).isEqualTo(MeeshyGlassButtonSize.S40)
        assertThat(fit(320f).scrolls).isTrue()
    }

    @Test
    fun `une place negative ou non finie ne casse rien - 40, qui defile`() {
        assertThat(MeeshyGlassPillFit.resolve(availableWidth = -10f, buttonCount = 3).scrolls).isTrue()
        assertThat(MeeshyGlassPillFit.resolve(availableWidth = Float.NaN, buttonCount = 3).size).isEqualTo(MeeshyGlassButtonSize.S40)
        assertThat(MeeshyGlassPillFit.resolve(availableWidth = 300f, buttonCount = -2).width).isEqualTo(0f)
        assertThat(MeeshyGlassPillFit.place(forHostWidth = Float.POSITIVE_INFINITY)).isEqualTo(0f)
    }

    // endregion

    // region Largeur

    @Test
    fun `hug au contenu, spread sous son plafond, above au plafond de 560 - tous sous la place`() {
        rows("width").forEach { row ->
            val layout = if (row.string("layout") == "spread") MeeshyGlassPillLayout.Spread() else MeeshyGlassPillLayout.Hug
            val width = MeeshyGlassPillRecipe.width(
                layout = layout,
                hasAbove = row.bool("hasAbove"),
                place = row.float("place"),
                naturalWidth = row.float("natural"),
                expandedMaxWidth = MeeshyGlassPillRecipe.EXPANDED_MAX_WIDTH,
            )
            assertWithMessage("$row").that(width).isEqualTo(row.float("width"))
        }
    }

    @Test
    fun `la disposition repartie vaut 440 par defaut, et un plafond donne est respecte`() {
        assertThat(MeeshyGlassPillLayout.Spread().maxWidth.value).isEqualTo(440f)
        val capped = MeeshyGlassPillLayout.Spread(maxWidth = androidx.compose.ui.unit.Dp(300f))
        assertThat(MeeshyGlassPillRecipe.width(capped, hasAbove = false, place = 796f, naturalWidth = 100f)).isEqualTo(300f)
    }

    // endregion

    // region Loi de presence

    @Test
    fun `durees - 250 ms, 150 ms sous reduire les animations`() {
        presenceRows("duration").forEach { row ->
            assertWithMessage("$row").that(MeeshyGlassPillPresenceRule.duration(row.bool("reduceMotion"))).isEqualTo(row.double("seconds"))
        }
        assertThat(MeeshyGlassPillPresenceRule.durationMillis(reduceMotion = false)).isEqualTo(250)
        assertThat(MeeshyGlassPillPresenceRule.durationMillis(reduceMotion = true)).isEqualTo(150)
    }

    @Test
    fun `elle sort par son bord quand elle est rangee, sauf sous reduire les animations`() {
        presenceRows("leavesByItsEdge").forEach { row ->
            val leaves = MeeshyGlassPillPresenceRule.leavesByItsEdge(presenceOf(row.string("presence")), row.bool("reduceMotion"))
            assertWithMessage("$row").that(leaves).isEqualTo(row.bool("leaves"))
        }
    }

    @Test
    fun `la distance du retrait - toute la hauteur mesuree plus la marge, non mesuree ou non finie, zero`() {
        presenceRows("travel").forEach { row ->
            val travel = MeeshyGlassPillPresenceRule.travel(extent = row.number("extent"), margin = row.float("margin"))
            assertWithMessage("$row").that(travel).isEqualTo(row.float("travel"))
        }
    }

    @Test
    fun `elle repond jusqu'au terme du fondu, plus apres - jamais coupee tant qu'elle n'est pas rangee`() {
        presenceRows("acceptsTouches").forEach { row ->
            val accepts = MeeshyGlassPillPresenceRule.acceptsTouches(
                presence = presenceOf(row.string("presence")),
                stowedFor = row.doubleOrNull("stowedFor") ?: 0.0,
                reduceMotion = row.bool("reduceMotion"),
            )
            assertWithMessage("$row").that(accepts).isEqualTo(row.bool("accepts"))
        }
    }

    @Test
    fun `range, un intervalle negatif ou indefini tient le retrait pour acheve - montree, elle repond toujours`() {
        listOf(false, true).forEach { reduce ->
            val stowed = MeeshyGlassPillPresence.Stowed
            listOf(-0.05, Double.NEGATIVE_INFINITY, Double.NaN, Double.POSITIVE_INFINITY).forEach {
                assertWithMessage("$it $reduce").that(MeeshyGlassPillPresenceRule.acceptsTouches(stowed, it, reduce)).isFalse()
            }
            assertThat(MeeshyGlassPillPresenceRule.acceptsTouches(stowed, 0.0, reduce)).isTrue()
            assertThat(MeeshyGlassPillPresenceRule.acceptsTouches(MeeshyGlassPillPresence.Shown, -0.05, reduce)).isTrue()
            assertThat(MeeshyGlassPillPresenceRule.acceptsTouches(MeeshyGlassPillPresence.WithoutRow, Double.NaN, reduce)).isTrue()
        }
        assertThat(MeeshyGlassPillPresenceRule.acceptsTouches(MeeshyGlassPillPresence.Stowed, 0.249)).isTrue()
        assertThat(MeeshyGlassPillPresenceRule.acceptsTouches(MeeshyGlassPillPresence.Stowed, 0.25)).isFalse()
        assertThat(MeeshyGlassPillPresenceRule.acceptsTouches(MeeshyGlassPillPresence.Stowed, 0.149, reduceMotion = true)).isTrue()
        assertThat(MeeshyGlassPillPresenceRule.acceptsTouches(MeeshyGlassPillPresence.Stowed, 0.15, reduceMotion = true)).isFalse()
    }

    @Test
    fun `le temps du retrait se lit sur l'horloge monotone - jamais rangee, infini, un instant en arriere ne rouvre pas la grace`() {
        val since = 5_000_000_000L
        assertThat(MeeshyGlassPillPresenceRule.stowedFor(sinceNanos = null, nowNanos = since)).isPositiveInfinity()
        assertThat(MeeshyGlassPillPresenceRule.stowedFor(since, since)).isEqualTo(0.0)
        val during = MeeshyGlassPillPresenceRule.stowedFor(since, since + 100_000_000L)
        assertThat(during).isWithin(1e-9).of(0.1)
        val after = MeeshyGlassPillPresenceRule.stowedFor(since, since + 250_000_000L)
        assertThat(after).isWithin(1e-9).of(0.25)
        assertThat(MeeshyGlassPillPresenceRule.acceptsTouches(MeeshyGlassPillPresence.Stowed, after)).isFalse()
        val before = MeeshyGlassPillPresenceRule.stowedFor(since, since - 50_000_000L)
        assertThat(before).isLessThan(0.0)
        assertThat(MeeshyGlassPillPresenceRule.acceptsTouches(MeeshyGlassPillPresence.Stowed, before)).isFalse()
        assertThat(MeeshyGlassPillPresenceRule.acceptsTouches(MeeshyGlassPillPresence.Stowed, during)).isTrue()
    }

    @Test
    fun `la presence dit si la rangee est montree et si la pilule est rangee`() {
        assertThat(MeeshyGlassPillPresence.Shown.showsRow).isTrue()
        assertThat(MeeshyGlassPillPresence.Shown.isStowed).isFalse()
        assertThat(MeeshyGlassPillPresence.WithoutRow.showsRow).isFalse()
        assertThat(MeeshyGlassPillPresence.WithoutRow.isStowed).isFalse()
        assertThat(MeeshyGlassPillPresence.Stowed.isStowed).isTrue()
    }

    // endregion

    // region La rangee

    @Test
    fun `la largeur d'une rangee serree - les boutons et leurs ecarts`() {
        rows("rowWidth").forEach { row ->
            val widths = row.getValue("widths").jsonArray.map { it.jsonPrimitive.doubleOrNull!!.toFloat() }
            assertWithMessage("$row").that(MeeshyGlassPillRecipe.rowWidth(widths, row.float("gap"))).isEqualTo(row.float("width"))
        }
    }

    @Test
    fun `serree ils se suivent - repartie ils sont centres dans des cases egales, et se suivent si la place manque`() {
        rows("offsets").forEach { row ->
            val widths = row.getValue("widths").jsonArray.map { it.jsonPrimitive.doubleOrNull!!.toFloat() }
            val expected = row.getValue("offsets").jsonArray.map { it.jsonPrimitive.doubleOrNull!!.toFloat() }
            val offsets = MeeshyGlassPillRecipe.rowOffsets(widths, row.float("gap"), row.float("available"), row.bool("spreads"))
            assertWithMessage("$row").that(offsets).isEqualTo(expected)
        }
    }

    // endregion

    // region Recette et dock

    @Test
    fun `les mesures de la recette sont celles des vecteurs`() {
        val recipe = vectors().getValue("recipe").jsonObject
        assertThat(MeeshyGlassPillRecipe.RESTING_HEIGHT).isEqualTo(recipe.float("restingHeight"))
        assertThat(MeeshyGlassPillRecipe.RADIUS).isEqualTo(recipe.float("radius"))
        assertThat(MeeshyGlassPillRecipe.SPREAD_MAX_WIDTH).isEqualTo(recipe.float("spreadMaxWidth"))
        assertThat(MeeshyGlassPillRecipe.EXPANDED_MAX_WIDTH).isEqualTo(recipe.float("expandedMaxWidth"))
        assertThat(MeeshyGlassPillRecipe.OVERFLOW).isEqualTo(recipe.float("overflow"))
        assertThat(MeeshyGlassPillRecipe.EDGE_FADE).isEqualTo(recipe.float("edgeFade"))
        assertThat(MeeshyGlassPillRecipe.DIVIDER_OPACITY).isEqualTo(recipe.float("dividerOpacity"))
        assertThat(MeeshyGlassPillRecipe.DIVIDER_HEIGHT).isEqualTo(recipe.float("dividerHeight"))
        assertThat(MeeshyGlassPillRecipe.STOW_MILLIS).isEqualTo(recipe.int("stowMs"))
        assertThat(MeeshyGlassPillRecipe.REDUCED_STOW_MILLIS).isEqualTo(recipe.int("reducedStowMs"))
        assertThat(MeeshyGlassPillRecipe.REDUCED_SIZE_MILLIS).isEqualTo(recipe.int("reducedSizeMs"))
        assertThat(MeeshyGlassPillRecipe.SIZE_MILLIS).isEqualTo(recipe.int("androidSizeMs"))
        assertThat(MeeshyGlassPillRecipe.defaultBottomGap).isEqualTo(recipe.float("bottomGap"))
        assertThat(MeeshyGlassPillRecipe.DEFAULT_MINIMUM_BOTTOM).isEqualTo(recipe.float("minimumBottom"))
        assertThat(MeeshyGlassPillRecipe.defaultSideMargin).isEqualTo(recipe.float("sideMargin"))
        assertThat(MeeshyGlassPillRecipe.gap).isEqualTo(recipe.float("gap"))
        assertThat(MeeshyGlassPillRecipe.inset).isEqualTo(recipe.float("inset"))
        assertThat(MeeshyGlassPillRecipe.spreadVerticalInset).isEqualTo(recipe.float("spreadVerticalInset"))
        assertThat(MeeshyGlassPillRecipe.dividerInset).isEqualTo(recipe.float("dividerInset"))
        assertThat(MeeshyGlassPillFit.hostMargin).isEqualTo(recipe.float("hostMargin"))
        assertThat(MeeshyGlassPillRecipe.sizes.map { it.diameterDp }).isEqualTo(recipe.getValue("sizes").jsonArray.map { it.jsonPrimitive.doubleOrNull!!.toFloat() })
        assertThat(recipe.getValue("tapTarget").jsonObject.float("android")).isEqualTo(48f)
    }

    @Test
    fun `la hauteur au repos est celle de boutons de 48 et d'une marge de 8, le rayon en est la moitie`() {
        assertThat(MeeshyGlassPillRecipe.RESTING_HEIGHT)
            .isEqualTo(MeeshyGlassButtonSize.S48.diameterDp + 2f * MeeshyGlassPillRecipe.inset)
        assertThat(MeeshyGlassPillRecipe.RADIUS).isEqualTo(MeeshyGlassPillRecipe.RESTING_HEIGHT / 2f)
        assertThat(MeeshyGlassPillRecipe.sizeMillis(reduceMotion = false)).isEqualTo(250)
        assertThat(MeeshyGlassPillRecipe.sizeMillis(reduceMotion = true)).isEqualTo(200)
    }

    @Test
    fun `la marge basse du dock - la zone sure plus 12, jamais sous 28`() {
        rows("dock").forEach { row ->
            val margin = MeeshyGlassPillRecipe.bottomMargin(
                safeBottom = row.float("safeBottom"),
                bottomGap = MeeshyGlassPillRecipe.defaultBottomGap,
                minimumBottom = MeeshyGlassPillRecipe.DEFAULT_MINIMUM_BOTTOM,
            )
            assertWithMessage("$row").that(margin).isEqualTo(row.float("bottom"))
        }
    }

    @Test
    fun `loi 13 - un verre seulement pour ce qui se porte, une rangee mesuree vide ou repliee n'en demande pas`() {
        fun carries(
            buttons: Boolean = false,
            primary: Boolean = false,
            above: Boolean = false,
            showsRow: Boolean = true,
            empty: Boolean = false,
        ) = MeeshyGlassPillRecipe.carriesGlass(buttons, primary, above, showsRow, empty)

        assertThat(carries()).isFalse()
        assertThat(carries(buttons = true)).isTrue()
        assertWithMessage("une rangee sans element : aucune bande vide").that(carries(buttons = true, empty = true)).isFalse()
        assertWithMessage("rangee repliee, sans dessus : rien a porter").that(carries(buttons = true, showsRow = false)).isFalse()
        assertWithMessage("l'action principale porte seule le verre").that(carries(buttons = true, primary = true, empty = true)).isTrue()
        assertWithMessage("sans rangee, le dessus garde le verre").that(carries(buttons = true, above = true, showsRow = false)).isTrue()
        assertWithMessage("l'action principale vit dans la rangee").that(carries(primary = true, showsRow = false)).isFalse()
    }

    // endregion

    // region Source

    @Test
    fun `les sources de K10 ne posent aucun verre, aucun geste de verre, aucune couleur ni rayon en dur`() {
        val forbidden = listOf(
            "MeeshyGlassSurface(", "liquidGlassRim", "liquidGlassSheen", "meeshyComposerGlass", "Color(0x", "Color.White", "Color.Black",
            "RoundedCornerShape(1", "RoundedCornerShape(2", "RoundedCornerShape(3", "BlurEffect", "RenderEffect", "Modifier.blur(", "0xFF",
            "HapticFeedback", "performHapticFeedback", "Button(", "combinedClickable", ".clickable(",
        )
        sources().forEach { (name, code) ->
            forbidden.forEach { assertWithMessage("$name contient $it").that(code.contains(it)).isFalse() }
        }
    }

    @Test
    fun `un seul verre est demande a K01 pour la pilule et tout ce qu'elle porte`() {
        val glass = Regex("""(?<![\w.])MeeshyGlass\(""")
        val total = sources().values.sumOf { code -> glass.findAll(code).count() }
        assertThat(total).isEqualTo(1)
        val pill = sources().getValue("MeeshyGlassPill.kt")
        assertThat(pill).contains("density = if (hasAbove) MeeshyGlassDensity.Dense else MeeshyGlassDensity.Regular")
    }

    @Test
    fun `la rangee se pose depuis son debut - Compose la miroite en RTL, jamais a la main`() {
        val code = sources().getValue("MeeshyGlassPillRow.kt")
        assertThat(code).contains("placeRelative(")
        assertThat(code).doesNotContain("LayoutDirection.Rtl")
        assertThat(code).doesNotContain("layoutDirection ==")
    }

    @Test
    fun `la pilule porte son nom en groupe de parcours, ne lit aucun magasin et ne joue aucune haptique`() {
        val pill = sources().getValue("MeeshyGlassPill.kt")
        assertThat(pill).contains("contentDescription = label")
        assertThat(pill).contains("isTraversalGroup = true")
        assertThat(pill).contains("require(label.isNotEmpty())")
        sources().forEach { (name, code) ->
            listOf("collectAsState", "collectAsStateWithLifecycle", "viewModel(", "hiltViewModel", "LocalMeeshyGlassTone.current").forEach {
                assertWithMessage("$name contient $it").that(code.contains(it)).isFalse()
            }
        }
    }

    @Test
    fun `le retrait ne translate et ne fond que dans la phase de dessin - ni flou, ni ombre, ni echelle`() {
        val code = sources().getValue("MeeshyGlassPillStow.kt")
        assertThat(code).contains("graphicsLayer")
        assertThat(code).contains("translationY")
        assertThat(code).contains("alpha")
        assertThat(code).contains("MeeshyGlassPillPresenceRule.acceptsTouches(")
        assertThat(code).contains("System.nanoTime()")
        listOf("scaleX", "scaleY", "shadow(", "blur(", "System.currentTimeMillis", "SystemClock.").forEach {
            assertWithMessage("MeeshyGlassPillStow.kt contient $it").that(code.contains(it)).isFalse()
        }
    }

    // endregion

    // region Aides

    private fun sources(): Map<String, String> = FILES.associateWith { file ->
        File(repositoryRoot(), "$KIT/$file").readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")
    }

    private fun repositoryRoot(): File {
        val start = File("").absoluteFile
        return generateSequence(start) { it.parentFile }
            .firstOrNull { File(it, VECTORS).isFile }
            ?: File(start, "../..").canonicalFile.also { check(File(it, VECTORS).isFile) { "dépôt introuvable depuis ${start.absolutePath}" } }
    }

    private fun vectors(): JsonObject = Json.parseToJsonElement(File(repositoryRoot(), VECTORS).readText()).jsonObject

    private fun rows(key: String): List<JsonObject> = vectors().getValue(key).jsonArray.map { it.jsonObject }

    private fun presenceRows(key: String): List<JsonObject> = vectors().getValue("presence").jsonObject.getValue(key).jsonArray.map { it.jsonObject }

    private fun presenceOf(name: String): MeeshyGlassPillPresence = when (name) {
        "shown" -> MeeshyGlassPillPresence.Shown
        "withoutRow" -> MeeshyGlassPillPresence.WithoutRow
        "stowed" -> MeeshyGlassPillPresence.Stowed
        else -> error("présence inconnue dans les vecteurs : $name")
    }

    private fun JsonObject.string(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.bool(name: String): Boolean = getValue(name).jsonPrimitive.booleanOrNull!!

    private fun JsonObject.int(name: String): Int = getValue(name).jsonPrimitive.doubleOrNull!!.toInt()

    private fun JsonObject.double(name: String): Double = getValue(name).jsonPrimitive.doubleOrNull!!

    private fun JsonObject.doubleOrNull(name: String): Double? = this[name]?.takeUnless { it is JsonNull }?.jsonPrimitive?.doubleOrNull

    private fun JsonObject.float(name: String): Float = number(getValue(name))!!

    private fun JsonObject.floatOrNull(name: String): Float? = this[name]?.let(::number)

    private fun JsonObject.number(name: String): Float = float(name)

    /** Un nombre des vecteurs ; « nan » et « infinity » sont les seuls textes admis ; `null` reste absent. */
    private fun number(element: JsonElement): Float? {
        if (element is JsonNull) return null
        val primitive: JsonPrimitive = element.jsonPrimitive
        primitive.doubleOrNull?.let { return it.toFloat() }
        return when (primitive.contentOrNull) {
            "nan" -> Float.NaN
            "infinity" -> Float.POSITIVE_INFINITY
            else -> error("nombre attendu : $primitive")
        }
    }

    // endregion

    private companion object {
        const val VECTORS = "docs/product/kit/K10-MeeshyGlassPill.vectors.json"
        const val KIT = "apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit"
        val FILES = listOf(
            "MeeshyGlassPill.kt", "MeeshyGlassPillRecipe.kt", "MeeshyGlassPillFit.kt", "MeeshyGlassPillPresenceRule.kt",
            "MeeshyGlassPillDock.kt", "MeeshyGlassPillStow.kt", "MeeshyGlassPillRow.kt", "MeeshyGlassPillScroll.kt",
            "MeeshyGlassPillMorph.kt",
        )
    }
}
