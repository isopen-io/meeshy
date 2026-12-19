package me.meeshy.ui.component.kit

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlin.math.abs
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import org.junit.Test

/**
 * K21 — la piste de coupe, lue comme des VALEURS : la loi, la géométrie, les effets de chaque geste et commande, la recette
 * et la source. Miroir de `MeeshyTrimTrackTests` (iOS), et même fichier de vecteurs
 * (`docs/product/kit/K21-MeeshyTrimTrack.vectors.json`). Le rendu, le geste réel et l'accessibilité vivent dans
 * `MeeshyTrimTrackBehaviorTest`.
 */
class MeeshyTrimTrackTest {

    // region La loi

    @Test
    fun `une poignee suit le doigt, bornage, plancher, plafond, la borne opposee ne bouge jamais`() {
        rows("loi").forEach { row ->
            val rule = rule(row)
            val input = row.double("entree")
            val moved = if (row.text("geste") == "debut") rule.movingStart(input, range(row, "plage")) else rule.movingEnd(input, range(row, "plage"))
            assertRange(row.text("nom"), moved, range(row, "attendu"))
            row["coupable"]?.jsonPrimitive?.booleanOrNull?.let { assertWithMessage(row.text("nom")).that(rule.canTrim).isEqualTo(it) }
        }
    }

    @Test
    fun `jamais de croisement, jamais plus court que le plancher, jamais plus long que le plafond`() {
        val rule = MeeshyTrimTrackRule(duration = 30.0, minimumSpan = 0.5, maximumSpan = 12.0)
        generateSequence(-5.0) { it + 1.7 }.takeWhile { it <= 40.0 }.forEach { time ->
            val start = rule.movingStart(time, 10.0..20.0)
            val end = rule.movingEnd(time, 10.0..20.0)
            assertThat(start.endInclusive).isEqualTo(20.0)
            assertThat(end.start).isEqualTo(10.0)
            listOf(start, end).forEach { result ->
                assertThat(result.start).isAtLeast(0.0)
                assertThat(result.endInclusive).isAtMost(30.0)
                assertThat(result.endInclusive - result.start).isAtLeast(0.5 - EPSILON)
                assertThat(result.endInclusive - result.start).isAtMost(12.0 + EPSILON)
            }
        }
    }

    @Test
    fun `la butee atteinte, bord de la source, plancher, plafond, jamais pour la tete`() {
        rows("butee").forEach { row ->
            val part = MeeshyTrimTrackPart.fromRawValue(row.text("partie"))
            val stop = rule(row).stop(part, row.double("entree"), range(row, "plage"))
            assertWithMessage(row.text("nom")).that(stop?.rawValue).isEqualTo(row.textOrNull("butee"))
        }
    }

    @Test
    fun `un cran du lecteur d'ecran ou du clavier, la poignee ou la tete, de step, bornee`() {
        rows("ajustement").forEach { row ->
            val selection = row.textOrNull("selection")?.let(MeeshyTrimTrackSelection::fromRawValue) ?: MeeshyTrimTrackSelection.Kept
            val result = rule(row).adjusted(
                part = MeeshyTrimTrackPart.fromRawValue(row.text("partie")),
                up = row.bool("haut"),
                step = row.double("pas"),
                range = range(row, "plage"),
                playhead = row.double("tete"),
                selection = selection,
            )
            val expected = row.getValue("attendu").jsonObject
            assertRange(row.text("nom"), result.range, range(expected, "plage"))
            assertWithMessage(row.text("nom")).that(abs(result.playhead - expected.double("tete"))).isLessThan(EPSILON)
        }
    }

    @Test
    fun `x et temps, le contenu en retrait, la source entiere sur toute sa largeur`() {
        rows("geometrie").forEach { row ->
            val geometry = MeeshyTrimTrackGeometry(totalWidth = row.double("largeur").toFloat(), inset = row.double("retrait").toFloat(), duration = row.double("duree"))
            if (row.textOrNull("sens") == "temps-depuis-x") {
                assertWithMessage(row.text("nom")).that(abs(geometry.time(atX = row.double("x").toFloat()) - row.double("temps"))).isLessThan(1e-4)
            } else {
                assertWithMessage(row.text("nom")).that(abs(geometry.x(forTime = row.double("temps")).toDouble() - row.double("x"))).isLessThan(1e-4)
            }
        }
    }

    @Test
    fun `la loupe, echelle de 40 fois, plancher de 500 dp par seconde, fenetre visible, la regle suit le doigt`() {
        val rule = MeeshyTrimTrackRule(duration = 48.0, minimumSpan = 0.4)
        rows("precision").forEach { row ->
            val pps = row.double("points_par_seconde").toFloat()
            when (val name = row.text("nom")) {
                "fenetre" -> assertRange(
                    name,
                    rule.precisionWindow(row.double("ancre"), row.double("largeur").toFloat(), pps),
                    range(row, "attendu"),
                )
                "temps-vers-la-droite" -> assertThat(abs(rule.preciseTime(row.double("ancre"), row.double("translation").toFloat(), pps) - row.double("attendu"))).isLessThan(EPSILON)
                else -> assertWithMessage(name).that(abs(rule.preciseScale(pps).toDouble() - row.double("attendu"))).isLessThan(1e-4)
            }
        }
    }

    @Test
    fun `au plus un changement par image, et aucun si la plage bornee est la meme`() {
        rows("emission").forEach { row ->
            assertWithMessage(row.text("nom")).that(rule(row).shouldEmit(range(row, "de"), range(row, "a"))).isEqualTo(row.bool("emet"))
        }
    }

    @Test
    fun `une source trop courte ne se coupe pas, un plafond sous le plancher le rejoint`() {
        assertThat(MeeshyTrimTrackRule(duration = 0.4, minimumSpan = 0.4).canTrim).isFalse()
        assertThat(MeeshyTrimTrackRule(duration = 0.41, minimumSpan = 0.4).canTrim).isTrue()
        assertThat(MeeshyTrimTrackRule(duration = 10.0, minimumSpan = 2.0, maximumSpan = 1.0).maximumSpan).isEqualTo(2.0)
        assertThat(MeeshyTrimTrackRule(duration = 10.0, minimumSpan = 2.0, maximumSpan = 0.0).maximumSpan).isNull()
    }

    // endregion

    // region Gestes et commandes

    @Test
    fun `chaque geste et chaque commande rend les effets des vecteurs, edition, plage, tete, tic`() {
        rows("interaction").forEach { row ->
            val played = played(row)
            assertWithMessage(row.text("nom")).that(played.effects).isEqualTo(expectedEffects(row))
            row["en_butee"]?.jsonPrimitive?.booleanOrNull?.let { assertWithMessage(row.text("nom")).that(played.isAtStop).isEqualTo(it) }
        }
    }

    @Test
    fun `un glisse complet, vrai au premier contact, une plage par image qui change, faux au lever`() {
        val interaction = MeeshyTrimTrackInteraction(rule = MeeshyTrimTrackRule(duration = 48.0, minimumSpan = 0.4))
        var range = 18.0..33.0
        var editing = false
        var atStop = false
        val played = mutableListOf<MeeshyTrimTrackEffect>()
        listOf(19.0, 19.0, 20.0, 20.0, 21.5).forEach { requested ->
            val step = interaction.drag(MeeshyTrimTrackPart.Start, requested, range, isEditing = editing, wasAtStop = atStop)
            played += step.effects
            editing = true
            atStop = step.isAtStop
            step.effects.filterIsInstance<MeeshyTrimTrackEffect.Range>().forEach { range = it.range }
        }
        played += interaction.release(MeeshyTrimTrackPart.Start, isEditing = editing)

        assertThat(played).containsExactly(
            MeeshyTrimTrackEffect.Editing(MeeshyTrimTrackPart.Start, true),
            MeeshyTrimTrackEffect.Range(19.0..33.0),
            MeeshyTrimTrackEffect.Range(20.0..33.0),
            MeeshyTrimTrackEffect.Range(21.5..33.0),
            MeeshyTrimTrackEffect.Editing(MeeshyTrimTrackPart.Start, false),
        ).inOrder()
    }

    @Test
    fun `la piste qui disparait doigt pose rend faux, une fois`() {
        val interaction = MeeshyTrimTrackInteraction(rule = MeeshyTrimTrackRule(duration = 48.0, minimumSpan = 0.4))

        assertThat(interaction.release(MeeshyTrimTrackPart.End, isEditing = true)).containsExactly(MeeshyTrimTrackEffect.Editing(MeeshyTrimTrackPart.End, false))
        assertThat(interaction.release(MeeshyTrimTrackPart.End, isEditing = false)).isEmpty()
    }

    @Test
    fun `desactivee, aucune commande ne part, ni plage, ni edition, ni haptique`() {
        val interaction = MeeshyTrimTrackInteraction(rule = MeeshyTrimTrackRule(duration = 48.0, minimumSpan = 0.4), isEnabled = false)

        MeeshyTrimTrackCommand.entries.forEach { command ->
            MeeshyTrimTrackPart.entries.forEach { part ->
                assertThat(interaction.perform(command, part, 18.0..33.0, 24.0)).isEmpty()
                assertThat(interaction.accessibilityAdjust(part, up = true, range = 18.0..33.0, playhead = 24.0)).isEmpty()
            }
        }
        assertThat(interaction.tap(20.0, 18.0..33.0)).isEmpty()
        assertThat(interaction.beginPrecision(MeeshyTrimTrackPart.Start, isEditing = false)).isEmpty()
        assertThat(interaction.drag(MeeshyTrimTrackPart.Start, 20.0, 18.0..33.0, isEditing = false, wasAtStop = false).effects).isEmpty()
    }

    @Test
    fun `avec none, aucune commande ne joue de tic`() {
        val interaction = MeeshyTrimTrackInteraction(rule = MeeshyTrimTrackRule(duration = 48.0, minimumSpan = 0.4), haptic = MeeshyTrimTrackHaptic.None)

        MeeshyTrimTrackCommand.entries.forEach { command ->
            MeeshyTrimTrackPart.entries.forEach { part ->
                assertThat(interaction.perform(command, part, 18.0..33.0, 24.0).filterIsInstance<MeeshyTrimTrackEffect.Haptic>()).isEmpty()
            }
        }
        assertThat(interaction.beginPrecision(MeeshyTrimTrackPart.Start, isEditing = false)).doesNotContain(MeeshyTrimTrackEffect.Haptic(MeeshyTrimTrackHapticKind.Medium))
        assertThat(interaction.tap(20.0, 18.0..33.0)).containsExactly(MeeshyTrimTrackEffect.Seek(20.0))
    }

    @Test
    fun `toute commande qui change quelque chose est encadree d'une paire vrai faux, un pas d'annulation`() {
        val interaction = MeeshyTrimTrackInteraction(rule = MeeshyTrimTrackRule(duration = 48.0, minimumSpan = 0.4))

        MeeshyTrimTrackCommand.entries.forEach { command ->
            MeeshyTrimTrackPart.entries.forEach { part ->
                val effects = interaction.perform(command, part, 18.0..33.0, 24.0)
                if (effects.isNotEmpty()) {
                    assertThat(effects.first()).isEqualTo(MeeshyTrimTrackEffect.Editing(part, true))
                    assertThat(effects.last()).isEqualTo(MeeshyTrimTrackEffect.Editing(part, false))
                }
            }
        }
    }

    @Test
    fun `une source qui ne se coupe pas, aucune poignee ne bouge, la tete reste reglable`() {
        val interaction = MeeshyTrimTrackInteraction(rule = MeeshyTrimTrackRule(duration = 0.3, minimumSpan = 0.4))

        assertThat(interaction.perform(MeeshyTrimTrackCommand.ArrowRight, MeeshyTrimTrackPart.Start, 0.0..0.3, 0.1)).isEmpty()
        assertThat(interaction.perform(MeeshyTrimTrackCommand.ArrowRight, MeeshyTrimTrackPart.End, 0.0..0.3, 0.1)).isEmpty()
        assertThat(interaction.accessibilityAdjust(MeeshyTrimTrackPart.Playhead, up = true, range = 0.0..0.3, playhead = 0.1)).isNotEmpty()
    }

    // endregion

    // region Recette

    @Test
    fun `chaque etat de la recette suit les vecteurs, prise, tete, decor, couleur, contenu`() {
        rows("recette").forEach { row ->
            val name = row.text("nom")
            val recipe = MeeshyTrimTrackRecipe.resolve(
                tone = MeeshyGlassTone.Deep,
                selection = MeeshyTrimTrackSelection.fromRawValue(row.text("selection")),
                isEnabled = row.bool("actif"),
                held = row.textOrNull("tenue")?.let(MeeshyTrimTrackPart::fromRawValue),
                isPrecise = row.bool("precision"),
            )
            assertWithMessage(name).that(recipe.gripHeight(MeeshyTrimTrackPart.Start).toDouble()).isEqualTo(row.double("prise_debut"))
            assertWithMessage(name).that(recipe.playheadWidth.toDouble()).isEqualTo(row.double("tete"))
            assertWithMessage(name).that(recipe.handleOpacity(MeeshyTrimTrackPart.End).toDouble()).isEqualTo(row.double("opacite_fin"))
            assertWithMessage(name).that(recipe.chromeOpacity.toDouble()).isEqualTo(row.double("opacite_decor"))
            assertWithMessage(name).that(recipe.contentOpacity.toDouble()).isWithin(1e-6).of(row.double("contenu"))
            assertWithMessage(name).that(recipe.handleColor == MeeshyMediaChromeColors.MediaTrim).isEqualTo(row.bool("poignee_jaune"))
        }
    }

    @Test
    fun `les mesures propres de la recette sont celles de la planche et des vecteurs`() {
        val measures = vectors().getValue("mesures").jsonObject
        val heights = measures.getValue("hauteurs").jsonObject
        val grip = measures.getValue("prise").jsonObject
        val head = measures.getValue("tete").jsonObject

        assertThat(MeeshyTrimTrackRecipe.height(MeeshyTrimTrackHeight.Regular).toDouble()).isEqualTo(heights.double("onde"))
        assertThat(MeeshyTrimTrackRecipe.height(MeeshyTrimTrackHeight.Tall).toDouble()).isEqualTo(heights.double("vignettes"))
        assertThat(MeeshyTrimTrackRecipe.RADIUS_DP.toDouble()).isEqualTo(measures.double("rayon"))
        assertThat(MeeshyTrimTrackRecipe.HANDLE_WIDTH_DP.toDouble()).isEqualTo(measures.double("poignee"))
        assertThat(MeeshyTrimTrackRecipe.FRAME_THICKNESS_DP.toDouble()).isEqualTo(measures.double("liseré"))
        assertThat(MeeshyTrimTrackRecipe.GRIP_WIDTH_DP.toDouble()).isEqualTo(grip.double("largeur"))
        assertThat(MeeshyTrimTrackRecipe.REST_GRIP_HEIGHT_DP.toDouble()).isEqualTo(grip.double("repos"))
        assertThat(MeeshyTrimTrackRecipe.HELD_GRIP_HEIGHT_DP.toDouble()).isEqualTo(grip.double("tenue"))
        assertThat(MeeshyTrimTrackRecipe.HOVERED_GRIP_HEIGHT_DP.toDouble()).isEqualTo(grip.double("survol"))
        assertThat(MeeshyTrimTrackRecipe.GRIP_RADIUS_DP.toDouble()).isEqualTo(grip.double("rayon"))
        assertThat(MeeshyTrimTrackRecipe.GRIP_OPACITY.toDouble()).isWithin(1e-6).of(grip.double("opacite"))
        assertThat(MeeshyTrimTrackRecipe.PLAYHEAD_WIDTH_DP.toDouble()).isEqualTo(head.double("largeur"))
        assertThat(MeeshyTrimTrackRecipe.HELD_PLAYHEAD_WIDTH_DP.toDouble()).isEqualTo(head.double("tenue"))
        assertThat(MeeshyTrimTrackRecipe.PLAYHEAD_HALO_RADIUS_DP.toDouble()).isEqualTo(head.double("halo"))
        assertThat(MeeshyTrimTrackRecipe.VEIL_OPACITY.toDouble()).isWithin(1e-6).of(measures.double("voile"))
        assertThat(MeeshyTrimTrackRecipe.LOUPE_OPACITY.toDouble()).isWithin(1e-6).of(measures.double("loupe"))
        assertThat(MeeshyTrimTrackRecipe.DISABLED_OPACITY.toDouble()).isWithin(1e-6).of(measures.double("desactive"))
        assertThat(MeeshyTrimTrackRecipe.HOLD_MILLIS / 1000.0).isEqualTo(measures.double("appui_long_s"))
        assertThat(MeeshyTrimTrackRecipe.HOLD_SLOP_DP.toDouble()).isEqualTo(measures.double("jeu_pt"))
        assertThat(MeeshyTrimTrackRecipe.DRAG_THRESHOLD_DP.toDouble()).isEqualTo(measures.double("seuil_glisse_pt"))
        assertThat(MeeshyTrimTrackRecipe.LOUPE_FADE_MILLIS.toDouble()).isEqualTo(measures.double("fondu_loupe_ms"))
        assertThat(MeeshyTrimTrackRecipe.SETTLE_MILLIS.toDouble()).isEqualTo(measures.double("glissement_ms"))
        assertThat(MeeshyTrimTrackRecipe.READOUT_SHRINK.toDouble()).isWithin(1e-6).of(measures.double("reduction_releve"))
        assertThat(MeeshyTrimTrackRule.FINE_STEP).isEqualTo(measures.double("pas_maj_s"))
        assertThat(MeeshyTrimTrackRule.COARSE_STEP).isEqualTo(measures.double("pas_page_s"))
        assertThat(MeeshyTrimTrackRule.MINIMUM_PRECISE_POINTS_PER_SECOND.toDouble()).isEqualTo(measures.double("echelle_min_pt_s"))
        assertThat(MeeshyTrimTrackRule.PRECISE_ZOOM.toDouble()).isEqualTo(measures.double("zoom"))
        assertThat(MeeshyTrimTrackRule.DEFAULT_STEP).isEqualTo(measures.double("pas_s"))
    }

    @Test
    fun `le ton theme passe le releve a l'encre du theme, les autres tons gardent l'encre du media`() {
        MeeshyGlassTone.entries.forEach { tone ->
            val recipe = MeeshyTrimTrackRecipe.resolve(tone, MeeshyTrimTrackSelection.Kept, isEnabled = true, held = null, isPrecise = false)

            assertThat(recipe.ink).isEqualTo(if (tone == MeeshyGlassTone.Theme) MeeshyTrimTrackInk.Theme else MeeshyTrimTrackInk.OnMedia)
            assertThat(recipe.handleColor).isEqualTo(MeeshyMediaChromeColors.MediaTrim)
        }
    }

    @Test
    fun `contraste calcule depuis la recette, la tete sur le lit, la duree gardee sur son fond`() {
        val minimums = vectors().getValue("contraste_min").jsonObject
        val recipe = MeeshyTrimTrackRecipe.resolve(MeeshyGlassTone.Deep, MeeshyTrimTrackSelection.Kept, isEnabled = true, held = null, isPrecise = false)
        val themed = MeeshyTrimTrackRecipe.resolve(MeeshyGlassTone.Theme, MeeshyTrimTrackSelection.Kept, isEnabled = true, held = null, isPrecise = false)

        assertThat(recipe.playheadContrast).isAtLeast(minimums.double("tete_sur_lit") - 0.001)
        assertThat(recipe.keptContrast(isDark = true)).isAtLeast(minimums.double("duree_gardee_sur_lit"))
        assertThat(themed.keptContrast(isDark = false)).isAtLeast(4.5)
    }

    @Test
    fun `le jaune est l'alias MediaTrim de Warning, la poignee d'un retrait prend la couleur d'erreur`() {
        val kept = MeeshyTrimTrackRecipe.resolve(MeeshyGlassTone.Deep, MeeshyTrimTrackSelection.Kept, isEnabled = true, held = null, isPrecise = false)
        val removal = MeeshyTrimTrackRecipe.resolve(MeeshyGlassTone.Deep, MeeshyTrimTrackSelection.Removed, isEnabled = true, held = null, isPrecise = false)

        assertThat(MeeshyMediaChromeColors.MediaTrim).isEqualTo(MeeshyPalette.Warning)
        assertThat(kept.handleColor).isEqualTo(MeeshyMediaChromeColors.MediaTrim)
        assertThat(removal.handleColor).isEqualTo(MeeshyPalette.Error)
    }

    @Test
    fun `la cible tactile d'une poignee et de la tete est de 48 dp au moins et deborde le dessin`() {
        val targets = vectors().getValue("cible_minimale").jsonObject

        assertThat(MeeshyTrimTrackRecipe.HIT_WIDTH_DP.toDouble()).isAtLeast(targets.double("android_dp"))
        assertThat(MeeshyTrimTrackRecipe.HIT_WIDTH_DP).isGreaterThan(MeeshyTrimTrackRecipe.HANDLE_WIDTH_DP)
        assertThat(MeeshyTrimTrackRecipe.HIT_WIDTH_DP).isGreaterThan(MeeshyTrimTrackRecipe.HELD_PLAYHEAD_WIDTH_DP)
    }

    // endregion

    // region Source

    @Test
    fun `aucun verre, aucune couleur en dur, aucun type du composer ou des appels, aucune legende dans les fichiers de K21`() {
        val forbidden = listOf(
            "MeeshyGlass(", "MeeshyGlassSurface", "MeeshyGlassButton", "MeeshyGlassPill", "LiquidGlass", "RenderEffect", "Modifier.blur", "ComposerCapture", "ComposerTrim", "MeeshyCall", "CallMode",
            "stringResource", "R.string", "Color(0x", "Color.White", "Color.Black", "Color.Yellow", "Color.Red", "CacheCoordinator",
        )
        val sources = k21Sources()

        assertThat(sources.map { it.name }).containsAtLeast(
            "MeeshyTrimTrack.kt", "MeeshyTrimTrackLayers.kt", "MeeshyTrimTrackRule.kt", "MeeshyTrimTrackRecipe.kt",
            "MeeshyTrimTrackInteraction.kt", "MeeshyTrimTrackVocabulary.kt",
        )
        sources.forEach { file ->
            val code = withoutComments(file.readText())
            forbidden.forEach { word -> assertWithMessage("${file.name} contient $word").that(code.contains(word)).isFalse() }
        }
    }

    @Test
    fun `la poignee tenue se dessine dans l'image du doigt, et les fondus se lisent au dessin sans recomposer la piste`() {
        val track = withoutComments(k21Sources().first { it.name == "MeeshyTrimTrack.kt" }.readText())
        val layers = withoutComments(k21Sources().first { it.name == "MeeshyTrimTrackLayers.kt" }.readText())

        assertThat(track).contains("if (isHeld) range.start else startShown.value")
        assertThat(track).contains("if (isHeld) range.endInclusive else endShown.value")
        assertThat(track).contains("chromeAlpha = { chromeAlpha.value }")
        assertThat(track).contains("graphicsLayer { alpha = loupeAlpha.value }")
        assertThat(track).contains("val toCentre = loupeAlpha.value")
        assertThat(layers).contains("chromeAlpha: () -> Float")
        assertThat(layers).contains("remember(text.length)")
    }

    @Test
    fun `le temps ne se met pas en miroir, la piste et le releve sont forces de gauche a droite`() {
        val code = withoutComments(k21Sources().first { it.name == "MeeshyTrimTrack.kt" }.readText())

        assertThat(code).contains("LayoutDirection.Ltr")
    }

    @Test
    fun `la garde un seul rogneur admet MeeshyTrimTrack et refuse toute autre piste de coupe`() {
        val pattern = Regex("""(fun|class|object)\s+(?!MeeshyTrimTrack)\w*TrimTrack\w*\s*[(<:{]""")
        listOf("public fun MeeshyTrimTrack(", "internal class MeeshyTrimTrackRule(", "public enum class MeeshyTrimTrackPart {").forEach {
            assertThat(pattern.containsMatchIn(it)).isFalse()
        }
        listOf("fun SoundTrimTrack(", "class AudioTrimTrack {", "fun TrimTrack(", "object VideoTrimTrackHost {").forEach {
            assertThat(pattern.containsMatchIn(it)).isTrue()
        }
        val others = androidSources().filterNot { it.name.startsWith("MeeshyTrimTrack") }
            .filter { pattern.containsMatchIn(withoutComments(it.readText())) }
        assertThat(others.map { it.name }).isEmpty()
    }

    // endregion

    // region Fabriques

    private fun vectors(): JsonObject = Json.parseToJsonElement(vectorsFile().readText()).jsonObject

    private fun vectorsFile(): File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "docs/product/kit/K21-MeeshyTrimTrack.vectors.json") }
        .first { it.exists() }

    private fun rows(key: String): List<JsonObject> = vectors().getValue(key).jsonArray.map { it.jsonObject }.also { assertThat(it).isNotEmpty() }

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    private fun JsonObject.textOrNull(key: String): String? = this[key]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun JsonObject.double(key: String): Double = getValue(key).jsonPrimitive.double

    private fun JsonObject.bool(key: String): Boolean = getValue(key).jsonPrimitive.boolean

    private fun range(row: JsonObject, key: String): ClosedFloatingPointRange<Double> =
        row.getValue(key).jsonArray.let { it[0].jsonPrimitive.double..it[1].jsonPrimitive.double }

    private fun rule(row: JsonObject): MeeshyTrimTrackRule = MeeshyTrimTrackRule(
        duration = row.double("duree"),
        minimumSpan = row["plancher"]?.jsonPrimitive?.doubleOrNull ?: 0.4,
        maximumSpan = row["plafond"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.double,
    )

    private fun assertRange(name: String, actual: ClosedFloatingPointRange<Double>, expected: ClosedFloatingPointRange<Double>) {
        assertWithMessage("$name début").that(abs(actual.start - expected.start)).isLessThan(EPSILON)
        assertWithMessage("$name fin").that(abs(actual.endInclusive - expected.endInclusive)).isLessThan(EPSILON)
    }

    private fun interaction(row: JsonObject): MeeshyTrimTrackInteraction = MeeshyTrimTrackInteraction(
        rule = rule(row),
        haptic = row.textOrNull("haptique")?.let(MeeshyTrimTrackHaptic::fromRawValue) ?: MeeshyTrimTrackHaptic.Standard,
        isEnabled = row["actif"]?.jsonPrimitive?.booleanOrNull ?: true,
        canSeek = row["peut_chercher"]?.jsonPrimitive?.booleanOrNull ?: true,
    )

    private fun played(row: JsonObject): MeeshyTrimTrackStep {
        val interaction = interaction(row)
        val range = range(row, "plage")
        val part = row.textOrNull("partie")?.let(MeeshyTrimTrackPart::fromRawValue) ?: MeeshyTrimTrackPart.Start
        val isEditing = row["edition"]?.jsonPrimitive?.booleanOrNull ?: false
        fun only(effects: List<MeeshyTrimTrackEffect>) = MeeshyTrimTrackStep(effects, isAtStop = false)
        return when (row.text("geste")) {
            "glisser" -> interaction.drag(part, row.double("entree"), range, isEditing, row["deja_en_butee"]?.jsonPrimitive?.booleanOrNull ?: false)
            "precision" -> only(interaction.beginPrecision(part, isEditing))
            "lever" -> only(interaction.release(part, isEditing))
            "toucher" -> only(interaction.tap(row.double("entree"), range))
            "glisser-tete" -> only(interaction.dragPlayhead(row.double("entree"), range, row.double("tete"), isEditing))
            "balayage" -> only(interaction.accessibilityAdjust(part, row.bool("haut"), range, row.double("tete")))
            else -> only(interaction.perform(MeeshyTrimTrackCommand.fromRawValue(row.text("commande")), part, range, row.double("tete")))
        }
    }

    private fun expectedEffects(row: JsonObject): List<MeeshyTrimTrackEffect> = row.getValue("effets").jsonArray.map { element ->
        val effect = element.jsonObject
        when {
            "editing" in effect -> effect.getValue("editing").jsonArray.let {
                MeeshyTrimTrackEffect.Editing(MeeshyTrimTrackPart.fromRawValue(it[0].jsonPrimitive.content), it[1].jsonPrimitive.boolean)
            }
            "range" in effect -> MeeshyTrimTrackEffect.Range(range(effect, "range"))
            "seek" in effect -> MeeshyTrimTrackEffect.Seek(effect.double("seek"))
            else -> MeeshyTrimTrackEffect.Haptic(MeeshyTrimTrackHapticKind.fromRawValue(effect.text("haptic")))
        }
    }

    private fun withoutComments(source: String): String =
        source
            .replace(Regex("""/\*.*?\*/""", RegexOption.DOT_MATCHES_ALL), "")
            .replace(Regex("""//[^\n]*"""), "")

    private fun androidSources(): List<File> {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "docs/product/kit/K21-MeeshyTrimTrack.vectors.json").exists() }
        return File(root, "apps/android").walkTopDown()
            .onEnter { it.name != "build" && it.name != "node_modules" }
            .filter { it.isFile && it.extension == "kt" && "/src/main/" in it.path }
            .toList()
    }

    private fun k21Sources(): List<File> = androidSources().filter { it.name.startsWith("MeeshyTrimTrack") }

    private companion object {
        const val EPSILON = 1e-9
    }

    // endregion
}
