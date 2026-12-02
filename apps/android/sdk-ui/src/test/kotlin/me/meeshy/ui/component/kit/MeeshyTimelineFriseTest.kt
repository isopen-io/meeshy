package me.meeshy.ui.component.kit

import androidx.compose.ui.graphics.Color
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlin.math.abs
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.composer.timeline.SnapCandidate
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import org.junit.Test

/**
 * K22 — la frise du temps, lue comme des VALEURS : la loi (glisser, aimanter, fenêtre visible, règle, zones), les effets de
 * chaque geste et pas, la recette. Les lignes viennent du fichier de vecteurs que lisent aussi iOS et le web
 * (`docs/product/kit/K22-MeeshyTimelineFrise.vectors.json`). Miroir de `MeeshyTimelineFriseTests` (iOS) ; le rendu, les
 * gestes et l'accessibilité vivent dans `MeeshyTimelineFriseBehaviorTest`.
 */
class MeeshyTimelineFriseTest {

    // region Loi : glisser, tirer

    @Test
    fun `deplacer garde la duree, tirer ne franchit ni l'autre poignee ni les bords`() {
        rows("glisse").forEach { row ->
            val rule = MeeshyTimelineFriseRule.of(row.double("duree"), row.double("plancher"))
            val moved = rule.dragged(row.pair("plage"), row.part(), row.double("delta"))
            expectRange(moved, row.pair("attendu"), row.string("nom"))
        }
    }

    @Test
    fun `jamais de croisement, jamais hors de la scene, jamais sous le plancher`() {
        val rule = MeeshyTimelineFriseRule.of(10.0, 0.5)
        generateSequence(-15.0) { it + 1.3 }.takeWhile { it <= 15.0 }.forEach { delta ->
            listOf(MeeshyTimelineFrisePart.Move, MeeshyTimelineFrisePart.Start, MeeshyTimelineFrisePart.End).forEach { part ->
                val result = rule.dragged(3.0..6.0, part, delta)
                assertThat(result.start).isAtLeast(0.0)
                assertThat(result.endInclusive).isAtMost(10.0)
                if (part != MeeshyTimelineFrisePart.Move) assertThat(result.endInclusive - result.start).isAtLeast(0.5 - 1e-9)
                if (part == MeeshyTimelineFrisePart.Move) assertThat(abs(result.endInclusive - result.start - 3.0)).isLessThan(1e-9)
            }
        }
        assertThat(rule.dragged(3.0..6.0, MeeshyTimelineFrisePart.Move, Double.NaN)).isEqualTo(3.0..6.0)
        assertThat(rule.dragged(3.0..6.0, MeeshyTimelineFrisePart.Playhead, 2.0)).isEqualTo(3.0..6.0)
    }

    @Test
    fun `une duree ou un plancher infini ou negatif est assaini`() {
        val rule = MeeshyTimelineFriseRule.of(Double.POSITIVE_INFINITY, -2.0)
        assertThat(rule.duration).isEqualTo(0.0)
        assertThat(rule.minimumSpan).isEqualTo(0.0)
    }

    // endregion

    // region Loi : l'aimant

    @Test
    fun `le bord qui bouge s'accroche par SnapEngine - tete, bords, images cles voisines`() {
        rows("aimant").forEach { row ->
            val rule = MeeshyTimelineFriseRule.of(row.double("duree"), 0.05)
            val drag = rule.snapped(row.pair("plage"), row.part(), row.double("delta"), candidates(row), row.double("tolerance"))
            expectRange(drag.range, row.pair("attendu"), row.string("nom"))
            val snapped = row.doubleOrNull("accroche")
            if (snapped != null) {
                assertWithMessage(row.string("nom")).that(abs((drag.snappedTime ?: -1.0) - snapped)).isLessThan(1e-4)
            } else {
                assertWithMessage(row.string("nom")).that(drag.snappedTime).isNull()
            }
        }
    }

    @Test
    fun `les candidats - la tete, les bords de la scene, les bords et les images cles des AUTRES pistes`() {
        rows("candidats").forEach { row ->
            val rule = MeeshyTimelineFriseRule.of(row.double("duree"), 0.05)
            val tracks = row.getValue("pistes").jsonArray.map { it.jsonObject }.map { piste ->
                MeeshyTimelineFriseTrack(
                    id = piste.string("id"),
                    name = "",
                    icon = MeeshyIcons.TextFields,
                    range = piste.pair("plage"),
                    keyframes = piste.getValue("cles").jsonArray.mapIndexed { index, key ->
                        MeeshyTimelineFriseKey(index.toString(), key.jsonPrimitive.doubleOrNull!!)
                    },
                )
            }
            val times = rule.candidates(tracks, row.string("exclue"), row.doubleOrNull("tete")).map { it.time.toDouble() }
            val expected = row.getValue("attendu").jsonArray.map { it.jsonPrimitive.doubleOrNull!! }
            assertWithMessage(row.string("nom")).that(times.toSet()).isEqualTo(expected.toSet())
        }
    }

    @Test
    fun `la tolerance suit l'echelle rendue (TimelineGeometry) et plafonne a 0,25 s`() {
        rows("tolerance").forEach { row ->
            val tolerance = MeeshyTimelineFriseRule.tolerance(row.double("portee"), row.double("largeur").toFloat())
            assertWithMessage(row.string("nom")).that(abs(tolerance - row.double("attendu"))).isLessThan(1e-4)
        }
    }

    // endregion

    // region Fenetre visible

    @Test
    fun `zoom autour de la tete, plancher de 3 s, defilement, page qui tourne, temps du doigt`() {
        rows("fenetre").forEach { row ->
            val bounds = row.getValue("vue").jsonArray.map { it.jsonPrimitive.doubleOrNull!! }
            val view = MeeshyTimelineFriseViewport(bounds[0], bounds[1])
            val duration = row.double("duree")
            val name = row.string("nom")
            when (row.string("operation")) {
                "zoom" -> expectViewport(view.zoomed(row.double("echelle"), row.double("ancre"), duration), row.getValue("attendu"), name)
                "pan" -> expectViewport(view.panned(row.double("fraction"), duration), row.getValue("attendu"), name)
                "clamp" -> expectViewport(view.clamped(duration), row.getValue("attendu"), name)
                "show" -> expectViewport(view.showing(row.double("temps"), duration), row.getValue("attendu"), name)
                else -> assertWithMessage(name).that(abs(view.time(row.double("fraction")) - row.double("attendu"))).isLessThan(1e-6)
            }
        }
    }

    @Test
    fun `pincer garde la tete a sa place - zoomee seulement quand elle montre moins que la scene`() {
        val view = MeeshyTimelineFriseViewport.whole(7200.0).zoomed(100.0, 3600.0, 7200.0)
        assertThat(abs(view.fraction(3600.0) - 0.5)).isLessThan(1e-9)
        assertThat(view.isZoomed(7200.0)).isTrue()
        assertThat(MeeshyTimelineFriseViewport.whole(15.0).isZoomed(15.0)).isFalse()
        assertThat(MeeshyTimelineFriseViewport.whole(7200.0).zoomed(10_000.0, 100.0, 7200.0, minimumSpan = 10.0).span).isEqualTo(10.0)
    }

    // endregion

    // region Regle

    @Test
    fun `une regle lisible - majeures au pas de l'echelle, douze libelles au plus, mineures a 6 dp`() {
        val ruler = vectors().getValue("regle").jsonObject
        val six = ruler.getValue("six-secondes").jsonObject
        val sixMajors = MeeshyTimelineFriseRuler.ticks(MeeshyTimelineFriseViewport.whole(6.0), 300f).filter { it.isMajor }.map { it.time }
        assertThat(sixMajors).isEqualTo(six.getValue("majeures").jsonArray.map { it.jsonPrimitive.doubleOrNull!! })

        val long = MeeshyTimelineFriseRuler.ticks(MeeshyTimelineFriseViewport.whole(7200.0), 300f)
        assertThat(long.count { it.isMajor }).isIn(2..13)
        assertThat(long.all { it.time in 0.0..7200.0 }).isTrue()

        val zoomed = MeeshyTimelineFriseRuler.ticks(MeeshyTimelineFriseViewport(3600.0, 60.0), 300f)
        assertThat(zoomed.first { it.isMajor }.time).isEqualTo(3600.0)
        assertThat(zoomed.count { it.isMajor }).isAtMost(12)
        assertThat(zoomed.all { it.time in 3600.0..3660.0 }).isTrue()

        val readable = ruler.getValue("lisibles").jsonObject
        readable.getValue("durees").jsonArray.map { it.jsonPrimitive.doubleOrNull!! }.forEach { duration ->
            val step = MeeshyTimelineFriseRuler.majorStep(duration, 280f)
            assertWithMessage("durée $duration").that((step / duration * 280).toFloat()).isAtLeast(44f)
        }

        val times = MeeshyTimelineFriseRuler.ticks(MeeshyTimelineFriseViewport.whole(6.0), 300f).map { it.time }.sorted()
        val gap = times.zipWithNext().minOf { (a, b) -> ((b - a) / 6 * 300).toFloat() }
        assertThat(gap).isAtLeast(6f)

        ruler.getValue("franchit").jsonArray.forEach { row ->
            val values = row.jsonArray
            val crossed = MeeshyTimelineFriseRuler.crossesMajor(
                values[0].jsonPrimitive.doubleOrNull!!, values[1].jsonPrimitive.doubleOrNull!!, values[2].jsonPrimitive.doubleOrNull!!,
            )
            assertThat(crossed).isEqualTo(values[3].jsonPrimitive.booleanOrNull)
        }
    }

    @Test
    fun `l'ecart entre deux libelles suit la police - 44, ou le plus large plus 8`() {
        val police = vectors().getValue("regle").jsonObject.getValue("police").jsonObject
        assertThat(MeeshyTimelineFriseRuler.majorStep(15.0, 300f)).isEqualTo(police.double("pas_standard"))
        assertThat(MeeshyTimelineFriseRuler.majorStep(15.0, 300f, labelGap = 120f)).isEqualTo(police.double("pas_grand"))
        assertThat(MeeshyTimelineFriseRuler.labelGap(20f)).isEqualTo(44f)
        assertThat(MeeshyTimelineFriseRuler.labelGap(60f)).isEqualTo(68f)
        val small = MeeshyTimelineFriseRuler.estimatedLabelWidth(4, 10f)
        val large = MeeshyTimelineFriseRuler.estimatedLabelWidth(4, 20f)
        assertThat(large).isGreaterThan(small)
        assertThat(small).isGreaterThan(0f)
    }

    // endregion

    // region Zones

    @Test
    fun `une poignee - 14 dans la barre (16 de corps laisses) et 30 dehors, un losange le plus proche dans 32`() {
        rows("zones").forEach { row ->
            val zone = MeeshyTimelineFriseRule.handleZone(row.double("barre").toFloat())
            assertThat(zone.inside).isEqualTo(row.double("dedans").toFloat())
            assertThat(zone.outside).isEqualTo(row.double("dehors").toFloat())
        }
        rows("cles").forEach { row ->
            val keys = row.getValue("cles").jsonArray.map { pair ->
                MeeshyTimelineFriseKey(pair.jsonArray[0].jsonPrimitive.content, pair.jsonArray[1].jsonPrimitive.doubleOrNull!!)
            }
            val found = MeeshyTimelineFriseRule.keyframe(row.double("temps"), keys, row.double("pps").toFloat())
            assertWithMessage(row.string("nom")).that(found?.id).isEqualTo(row["attendu"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content)
        }
        assertThat(MeeshyTimelineFriseRule.HANDLE_INSIDE + MeeshyTimelineFriseRule.HANDLE_OUTSIDE).isEqualTo(MeeshyControlSize.tapTarget.value)
    }

    // endregion

    // region Effets : glisser, lacher, annuler

    @Test
    fun `un geste complet - Editing(true), apercu local, UNE ecriture au lacher, Editing(false)`() {
        val interaction = interaction(selected = "texte")
        val effects = mutableListOf<MeeshyTimelineFriseEffect>()
        effects += interaction.beginDrag(text, MeeshyTimelineFrisePart.Move)
        var preview = text.range
        listOf(0.2, 0.6, 1.0).forEach { delta ->
            val step = interaction.drag(text, MeeshyTimelineFrisePart.Move, delta, emptyList(), 0.0, wasSnapped = false)
            preview = step.preview.range
            effects += step.effects
        }
        effects += interaction.release(text, MeeshyTimelineFrisePart.Move, preview)
        assertThat(effects).containsExactly(
            MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Move, true),
            MeeshyTimelineFriseEffect.Commit("texte", 3.0..8.0, MeeshyTimelineFrisePart.Move),
            MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Move, false),
        ).inOrder()
    }

    @Test
    fun `jamais d'ecriture a l'annulation, ni pour une fenetre revenue a sa place`() {
        val interaction = interaction(selected = "texte")
        assertThat(interaction.cancel(MeeshyTimelineFrisePart.Start)).containsExactly(MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Start, false))
        assertThat(interaction.release(text, MeeshyTimelineFrisePart.End, text.range))
            .containsExactly(MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.End, false))
        assertThat(interaction.release(text, MeeshyTimelineFrisePart.End, null))
            .containsExactly(MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.End, false))
    }

    @Test
    fun `une piste non choisie se choisit au debut du glisse, avec un tic`() {
        assertThat(interaction(selected = null).beginDrag(text, MeeshyTimelineFrisePart.End)).containsExactly(
            MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.End, true),
            MeeshyTimelineFriseEffect.Select("texte", null),
            LIGHT,
        ).inOrder()
        assertThat(interaction(selected = "texte").beginDrag(text, MeeshyTimelineFrisePart.End))
            .containsExactly(MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.End, true))
    }

    @Test
    fun `verrouillee, en lecture seule ou desactivee - aucune fenetre ne bouge, aucun pas`() {
        val locked = MeeshyTimelineFriseTrack(id = "fond", name = "Fond", icon = MeeshyIcons.TextFields, range = 0.0..15.0, isLocked = true)
        val free = interaction(selected = "fond")
        assertThat(free.beginDrag(locked, MeeshyTimelineFrisePart.Move)).isEmpty()
        assertThat(free.drag(locked, MeeshyTimelineFrisePart.End, 1.0, emptyList(), 0.0, wasSnapped = false).effects).isEmpty()
        assertThat(MeeshyTimelineFriseNudge.entries.all { free.nudge(locked, it).isEmpty() }).isTrue()
        val readOnly = interaction(selected = "texte", canEdit = false)
        assertThat(readOnly.beginDrag(text, MeeshyTimelineFrisePart.Move)).isEmpty()
        assertThat(readOnly.nudge(text, MeeshyTimelineFriseNudge.Later)).isEmpty()
        val disabled = interaction(selected = "texte", isEnabled = false)
        assertThat(disabled.tap(text, 3.0, 20f)).isEmpty()
        assertThat(disabled.scrub(3.0, null, 1.0)).isEmpty()
        assertThat(disabled.nudge(text, MeeshyTimelineFriseNudge.Later)).isEmpty()
    }

    // endregion

    // region Effets : haptique

    @Test
    fun `haptique - au choix, au seul passage libre vers accroche, au franchissement d'une majeure`() {
        val interaction = interaction(selected = "texte")
        assertThat(interaction.tap(text, 3.0, 20f)).containsExactly(MeeshyTimelineFriseEffect.Select("texte", 3.0), LIGHT).inOrder()
        val head = listOf(SnapCandidate(SnapCandidate.Kind.PLAYHEAD, 9f))
        val first = interaction.drag(text, MeeshyTimelineFrisePart.End, 1.9, head, 0.25, wasSnapped = false)
        val held = interaction.drag(text, MeeshyTimelineFrisePart.End, 1.95, head, 0.25, wasSnapped = true)
        assertThat(first.preview.isSnapped).isTrue()
        assertThat(first.effects).containsExactly(LIGHT)
        assertThat(held.preview.isSnapped).isTrue()
        assertThat(held.effects).isEmpty()
        assertThat(interaction.scrub(2.1, 1.9, 1.0)).containsExactly(MeeshyTimelineFriseEffect.Seek(2.1), LIGHT).inOrder()
        assertThat(interaction.scrub(2.4, 2.1, 1.0)).containsExactly(MeeshyTimelineFriseEffect.Seek(2.4))
    }

    @Test
    fun `haptique none - les memes effets, sans un seul tic`() {
        val interaction = interaction(selected = null, haptic = MeeshyTimelineFriseHaptic.None)
        assertThat(interaction.tap(text, 3.0, 20f)).containsExactly(MeeshyTimelineFriseEffect.Select("texte", 3.0))
        assertThat(interaction.scrub(2.1, 1.9, 1.0)).containsExactly(MeeshyTimelineFriseEffect.Seek(2.1))
        assertThat(interaction.beginDrag(text, MeeshyTimelineFrisePart.Move)).containsExactly(
            MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Move, true),
            MeeshyTimelineFriseEffect.Select("texte", null),
        ).inOrder()
    }

    @Test
    fun `aimant coupe - la fenetre brute, jamais accrochee`() {
        val interaction = MeeshyTimelineFriseInteraction(rule = RULE, selectedId = "texte", snapping = MeeshyTimelineFriseSnapping.None)
        val head = listOf(SnapCandidate(SnapCandidate.Kind.PLAYHEAD, 9f))
        val step = interaction.drag(text, MeeshyTimelineFrisePart.End, 1.9, head, 0.25, wasSnapped = false)
        assertThat(step.preview.isSnapped).isFalse()
        assertThat(abs(step.preview.range.endInclusive - 8.9)).isLessThan(1e-9)
        assertThat(step.effects).isEmpty()
    }

    // endregion

    // region Effets : la regle

    @Test
    fun `la regle - Editing(true) et la tete au premier contact, une fois par instant, Editing(false) au lacher`() {
        val interaction = interaction(selected = null)
        assertThat(interaction.scrub(4.0, null, 1.0)).containsExactly(
            MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Playhead, true),
            MeeshyTimelineFriseEffect.Seek(4.0),
        ).inOrder()
        assertThat(interaction.scrub(4.0, 4.0, 1.0)).isEmpty()
        assertThat(interaction.scrub(99.0, 4.0, 1.0).first()).isEqualTo(MeeshyTimelineFriseEffect.Seek(15.0))
        assertThat(interaction.endScrub(true)).containsExactly(MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Playhead, false))
        assertThat(interaction.endScrub(false)).isEmpty()
        assertThat(interaction(selected = null, canSeek = false).scrub(4.0, null, 1.0)).isEmpty()
    }

    @Test
    fun `le lecteur d'ecran et le clavier reglent la tete d'un pas, encadre d'une paire`() {
        val interaction = interaction(selected = null)
        assertThat(interaction.adjustPlayhead(4.0, 4.5)).containsExactly(
            MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Playhead, true),
            MeeshyTimelineFriseEffect.Seek(4.5),
            MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Playhead, false),
        ).inOrder()
        val fine = interaction.playheadCommand(MeeshyTimelineFriseCommand.FineRight, 4.0)
        assertThat(fine).hasSize(3)
        assertThat(fine.first()).isEqualTo(MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Playhead, true))
        assertThat(fine.last()).isEqualTo(MeeshyTimelineFriseEffect.Editing(MeeshyTimelineFrisePart.Playhead, false))
        assertThat(interaction.playheadCommand(MeeshyTimelineFriseCommand.Home, 4.0)).contains(MeeshyTimelineFriseEffect.Seek(0.0))
        assertThat(interaction.playheadCommand(MeeshyTimelineFriseCommand.End, 4.0)).contains(MeeshyTimelineFriseEffect.Seek(15.0))
        assertThat(interaction.adjustPlayhead(0.0, -1.0)).isEmpty()
    }

    // endregion

    // region Accessibilite : les six pas, le clavier

    @Test
    fun `les six pas nommes - chacun d'un step, encadre, puis annonce`() {
        val interaction = interaction(selected = "texte")
        val expected = mapOf(
            MeeshyTimelineFriseNudge.Earlier to (1.5..6.5), MeeshyTimelineFriseNudge.Later to (2.5..7.5),
            MeeshyTimelineFriseNudge.EntryEarlier to (1.5..7.0), MeeshyTimelineFriseNudge.EntryLater to (2.5..7.0),
            MeeshyTimelineFriseNudge.ExitEarlier to (2.0..6.5), MeeshyTimelineFriseNudge.ExitLater to (2.0..7.5),
        )
        assertThat(MeeshyTimelineFriseNudge.entries).hasSize(6)
        MeeshyTimelineFriseNudge.entries.forEach { nudge ->
            val range = expected.getValue(nudge)
            val part = nudge.part
            assertWithMessage("$nudge").that(interaction.nudge(text, nudge)).containsExactly(
                MeeshyTimelineFriseEffect.Editing(part, true),
                MeeshyTimelineFriseEffect.Commit("texte", range, part),
                MeeshyTimelineFriseEffect.Editing(part, false),
                MeeshyTimelineFriseEffect.Announce("texte", range),
            ).inOrder()
        }
    }

    @Test
    fun `les six pas portent les six noms de l'hote`() {
        assertThat(MeeshyTimelineFriseNudge.entries.map { it.name(NAMES) }).containsExactly("a", "b", "c", "d", "e", "f").inOrder()
    }

    @Test
    fun `clavier sur une piste - fleches step, Maj 0,1 s, Debut et Fin les butees, Entree choisit`() {
        val interaction = interaction(selected = "texte")
        assertThat(interaction.trackCommand(MeeshyTimelineFriseCommand.ArrowRight, text, MeeshyTimelineFrisePart.Move))
            .contains(MeeshyTimelineFriseEffect.Commit("texte", 2.5..7.5, MeeshyTimelineFrisePart.Move))
        val fine = interaction.trackCommand(MeeshyTimelineFriseCommand.FineLeft, text, MeeshyTimelineFrisePart.Start)
            .filterIsInstance<MeeshyTimelineFriseEffect.Commit>().single()
        assertThat(abs(fine.range.start - 1.9)).isLessThan(1e-9)
        assertThat(fine.range.endInclusive).isEqualTo(7.0)
        assertThat(interaction.trackCommand(MeeshyTimelineFriseCommand.Home, text, MeeshyTimelineFrisePart.Move))
            .contains(MeeshyTimelineFriseEffect.Commit("texte", 0.0..5.0, MeeshyTimelineFrisePart.Move))
        assertThat(interaction.trackCommand(MeeshyTimelineFriseCommand.End, text, MeeshyTimelineFrisePart.End))
            .contains(MeeshyTimelineFriseEffect.Commit("texte", 2.0..15.0, MeeshyTimelineFrisePart.End))
        assertThat(interaction.trackCommand(MeeshyTimelineFriseCommand.Choose, text, MeeshyTimelineFrisePart.Move))
            .containsExactly(MeeshyTimelineFriseEffect.Select("texte", null), LIGHT).inOrder()
    }

    @Test
    fun `toucher un losange de la piste choisie - onKeyframe s'il existe, sinon le choix`() {
        val sticker = MeeshyTimelineFriseTrack(
            id = "sticker", name = "Sticker", icon = MeeshyIcons.TextFields, range = 4.0..9.0,
            keyframes = listOf(MeeshyTimelineFriseKey("k2", 6.0)),
        )
        val listening = MeeshyTimelineFriseInteraction(rule = RULE, selectedId = "sticker", canTouchKeyframes = true)
        assertThat(listening.tap(sticker, 6.1, 100f)).containsExactly(MeeshyTimelineFriseEffect.Keyframe("sticker", "k2"))
        assertThat(listening.tap(sticker, 7.0, 100f)).containsExactly(MeeshyTimelineFriseEffect.Select("sticker", 7.0), LIGHT).inOrder()
        val deaf = MeeshyTimelineFriseInteraction(rule = RULE, selectedId = "sticker", canTouchKeyframes = false)
        assertThat(deaf.tap(sticker, 6.0, 100f)).containsExactly(MeeshyTimelineFriseEffect.Select("sticker", 6.0), LIGHT).inOrder()
    }

    // endregion

    // region Recette

    @Test
    fun `loi 13 - rien de choisi aucune barre attenuee, choisie les autres a 50 pour cent, losanges effaces poignee tenue`() {
        assertThat(recipe(held = null, hasSelection = false).barOpacity(isSelected = false)).isEqualTo(1f)
        val chosen = recipe(held = null, hasSelection = true)
        assertThat(chosen.barOpacity(isSelected = false)).isEqualTo(0.5f)
        assertThat(chosen.barOpacity(isSelected = true)).isEqualTo(1f)
        assertThat(recipe(held = MeeshyTimelineFrisePart.Start, hasSelection = true).keyframeOpacity).isEqualTo(0f)
        assertThat(recipe(held = MeeshyTimelineFrisePart.Move, hasSelection = true).keyframeOpacity).isEqualTo(1f)
        val held = MeeshyTimelineFriseRecipe.resolve(MeeshyGlassTone.Deep, true, MeeshyTimelineFrisePart.Move, true, false, true)
        assertThat(held.isSnapped).isTrue()
        val free = MeeshyTimelineFriseRecipe.resolve(MeeshyGlassTone.Deep, true, null, true, false, true)
        assertThat(free.isSnapped).isFalse()
    }

    @Test
    fun `desactivee - contenu a 40 pour cent, aucune partie tenue, ton theme - encres du theme`() {
        val disabled = MeeshyTimelineFriseRecipe.resolve(MeeshyGlassTone.Deep, false, MeeshyTimelineFrisePart.End, true, false, true)
        assertThat(disabled.contentOpacity).isEqualTo(0.4f)
        assertThat(disabled.heldPart).isNull()
        assertThat(disabled.isSnapped).isFalse()
        assertThat(MeeshyTimelineFriseRecipe.resolve(MeeshyGlassTone.Theme, true, null, false, false, false).ink).isEqualTo(MeeshyTimelineFriseInk.Theme)
        assertThat(MeeshyTimelineFriseRecipe.resolve(MeeshyGlassTone.Plain, true, null, false, false, false).ink).isEqualTo(MeeshyTimelineFriseInk.OnMedia)
    }

    @Test
    fun `contraste calcule depuis la recette - etiquette jaune, marques a litere, ligne du theme clair`() {
        val media = recipe(held = null, hasSelection = false)
        assertThat(media.snapLabelContrast).isAtLeast(4.5)
        assertThat(media.markContrast).isAtLeast(4.5)
        assertThat(media.snapLineContrast(themeInk = Color.White, themeBackground = Color.Black)).isAtLeast(3.0)
        val theme = MeeshyTimelineFriseRecipe.resolve(MeeshyGlassTone.Theme, true, null, false, false, false)
        val ink = Color(0xFF111111)
        assertThat(theme.snapLineContrast(themeInk = ink, themeBackground = Color(0xFFFAFAFF))).isAtLeast(3.0)
    }

    @Test
    fun `cibles - rangees et regle de 48 dp, barres de 34 et 40, couloir de 26 plus 6`() {
        assertThat(MeeshyTimelineFriseRecipe.ROW_HEIGHT).isEqualTo(MeeshyControlSize.minTouchTarget)
        assertThat(MeeshyTimelineFriseRecipe.RULER_HEIGHT).isEqualTo(MeeshyControlSize.minTouchTarget)
        assertThat(MeeshyTimelineFriseRecipe.barHeight(MeeshyTimelineFriseTrackHeight.Regular).value).isEqualTo(34f)
        assertThat(MeeshyTimelineFriseRecipe.barHeight(MeeshyTimelineFriseTrackHeight.Tall).value).isEqualTo(40f)
        assertThat(MeeshyTimelineFriseRecipe.TIME_INSET.value).isEqualTo(32f)
        assertThat(MeeshyTimelineFriseRecipe.HANDLE_REACH.value).isEqualTo(4f)
    }

    @Test
    fun `la puce de l'invite prend un voile de l'encre du theme, pas le voile blanc d'un media`() {
        val media = MeeshyTimelineFriseRecipe.resolve(MeeshyGlassTone.Deep, true, null, false, false, false)
        val sheet = MeeshyTimelineFriseRecipe.resolve(MeeshyGlassTone.Theme, true, null, false, false, false)
        val ink = Color(0xFF111111)
        assertThat(media.hintFill(ink)).isEqualTo(MeeshyMediaChromeColors.MediaFill)
        assertThat(sheet.hintFill(ink)).isNotEqualTo(MeeshyMediaChromeColors.MediaFill)
        assertThat(sheet.hintFill(ink)).isEqualTo(ink.copy(alpha = MeeshyTimelineFriseRecipe.BED_OPACITY))
    }

    @Test
    fun `le jaune de la frise est l'alias de warning - une seule valeur`() {
        assertThat(MeeshyMediaChromeColors.MediaTrim).isEqualTo(MeeshyPalette.Warning)
        val media = recipe(held = null, hasSelection = false)
        assertThat(media.snapLabelFill).isEqualTo(MeeshyMediaChromeColors.MediaTrim)
        assertThat(media.snapLineColor(Color.White)).isEqualTo(MeeshyMediaChromeColors.MediaTrim)
    }

    // endregion

    // region Gardes de source

    @Test
    fun `aucun verre, aucune couleur en dur, aucun type du composer, aucune chaine dans les fichiers de K22`() {
        val forbidden = listOf(
            "Color(0x", "Color.White", "Color.Black", "Color.Yellow", "Color(red", "RoundedCornerShape(1", "RoundedCornerShape(2",
            "MeeshyGlassSurface", "meeshyGlass", "LiquidGlass", "RenderEffect", "Modifier.blur", ".blur(", "BlurEffect",
            "SceneFrise", "Plan2DTrack", "TimelineViewModel", "StoryComposer", "MeeshyCall", "CacheCoordinator", ".shared",
            "stringResource", "R.string", "getString(",
        )
        sources().forEach { (file, code) ->
            forbidden.forEach { word -> assertWithMessage("$file contient $word").that(code.contains(word)).isFalse() }
            assertWithMessage("$file écrit un mot").that(Regex("""Text\(\s*"[^"]""").containsMatchIn(code)).isFalse()
        }
    }

    @Test
    fun `SnapEngine et TimelineGeometry appeles, jamais recopies`() {
        val rule = sources().getValue("MeeshyTimelineFriseRule.kt")
        assertThat(rule).contains("SnapEngine(")
        assertThat(rule).contains("engine.snap(")
        assertThat(rule).contains("TimelineGeometry(")
        sources().forEach { (file, code) ->
            assertWithMessage(file).that(code.contains("pickBest") || code.contains("fun priority(")).isFalse()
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

    private fun JsonObject.string(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.double(name: String): Double = getValue(name).jsonPrimitive.doubleOrNull!!

    private fun JsonObject.doubleOrNull(name: String): Double? = this[name]?.takeUnless { it is JsonNull }?.jsonPrimitive?.doubleOrNull

    private fun JsonObject.pair(name: String): ClosedRange<Double> = getValue(name).pair()

    private fun kotlinx.serialization.json.JsonElement.pair(): ClosedRange<Double> {
        val bounds = (this as JsonArray).map { it.jsonPrimitive.doubleOrNull!! }
        return bounds[0]..bounds[1]
    }

    private fun JsonObject.part(): MeeshyTimelineFrisePart = when (string("partie")) {
        "move" -> MeeshyTimelineFrisePart.Move
        "start" -> MeeshyTimelineFrisePart.Start
        "end" -> MeeshyTimelineFrisePart.End
        else -> MeeshyTimelineFrisePart.Playhead
    }

    private fun candidates(row: JsonObject): List<SnapCandidate> = row.getValue("candidats").jsonArray.map { it.jsonObject }.map { candidate ->
        val time = candidate.double("temps").toFloat()
        when (candidate.string("type")) {
            "playhead" -> SnapCandidate(SnapCandidate.Kind.PLAYHEAD, time)
            "clipStart" -> SnapCandidate(SnapCandidate.Kind.CLIP_START, time)
            "keyframe" -> SnapCandidate(SnapCandidate.Kind.KEYFRAME, time)
            else -> SnapCandidate(SnapCandidate.Kind.CLIP_END, time)
        }
    }

    private fun expectRange(range: ClosedRange<Double>, expected: ClosedRange<Double>, name: String) {
        assertWithMessage("$name : $range").that(abs(range.start - expected.start) < 1e-4 && abs(range.endInclusive - expected.endInclusive) < 1e-4).isTrue()
    }

    private fun expectViewport(view: MeeshyTimelineFriseViewport, expected: kotlinx.serialization.json.JsonElement, name: String) {
        val bounds = expected.jsonArray.map { it.jsonPrimitive.doubleOrNull!! }
        assertWithMessage("$name : $view").that(abs(view.start - bounds[0]) < 1e-3 && abs(view.span - bounds[1]) < 1e-3).isTrue()
    }

    private fun interaction(
        selected: String?,
        haptic: MeeshyTimelineFriseHaptic = MeeshyTimelineFriseHaptic.Standard,
        isEnabled: Boolean = true,
        canEdit: Boolean = true,
        canSeek: Boolean = true,
    ): MeeshyTimelineFriseInteraction = MeeshyTimelineFriseInteraction(
        rule = RULE, selectedId = selected, haptic = haptic, isEnabled = isEnabled, canEdit = canEdit, canSeek = canSeek,
    )

    private fun recipe(held: MeeshyTimelineFrisePart?, hasSelection: Boolean): MeeshyTimelineFriseRecipe =
        MeeshyTimelineFriseRecipe.resolve(MeeshyGlassTone.Deep, true, held, false, false, hasSelection)

    // endregion

    private companion object {
        const val VECTORS = "docs/product/kit/K22-MeeshyTimelineFrise.vectors.json"
        const val KIT = "apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit"
        val FILES = listOf(
            "MeeshyTimelineFrise.kt", "MeeshyTimelineFriseRow.kt", "MeeshyTimelineFriseRuler.kt", "MeeshyTimelineFriseLayers.kt",
            "MeeshyTimelineFriseGestures.kt", "MeeshyTimelineFriseRule.kt", "MeeshyTimelineFriseViewport.kt",
            "MeeshyTimelineFriseInteraction.kt", "MeeshyTimelineFriseRecipe.kt", "MeeshyTimelineFriseVocabulary.kt",
        )
        val RULE = MeeshyTimelineFriseRule.of(15.0, 0.3)
        val LIGHT = MeeshyTimelineFriseEffect.Haptic(MeeshyTimelineFriseHapticKind.Light)
        val text = MeeshyTimelineFriseTrack(id = "texte", name = "Texte", icon = MeeshyIcons.TextFields, range = 2.0..7.0)
        val NAMES = MeeshyTimelineFriseNames(
            frise = "frise", playhead = "tête", earlier = "a", later = "b", entryEarlier = "c", entryLater = "d",
            exitEarlier = "e", exitLater = "f", start = "début", end = "fin", zoomIn = "+", zoomOut = "-",
        )
    }
}
