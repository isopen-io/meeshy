package me.meeshy.ui.component.kit

import androidx.compose.animation.core.SnapSpec
import androidx.compose.animation.core.SpringSpec
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlin.math.abs
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import org.junit.Test

/**
 * K25 : les deux cibles du glisser, lues comme des VALEURS : où elles se posent, quelle cible le doigt survole, ce que
 * `end` et `cancel` rendent, la recette, les noms, la source. Miroir de `MeeshyDragTargetsTests` (iOS), même fichier de
 * vecteurs (`docs/product/kit/K25-MeeshyDragTargets.vectors.json`).
 */
class MeeshyDragTargetsTest {

    private val sources = listOf(
        "MeeshyDragTargets.kt", "MeeshyDragTargetsModels.kt", "MeeshyDragTargetsRecipe.kt", "MeeshyDragTargetsRule.kt",
        "MeeshyDragTargetsState.kt", "MeeshyDragTargetsDragged.kt",
    )

    // region La loi : où se posent les centres

    @Test
    fun `les centres suivent les vecteurs, bord haut de l'emplacement, centre de l'autre, bords surs par defaut`() {
        rows("emplacements").forEach { row ->
            val name = row.text("nom")
            val size = floats(row.getValue("taille"))
            val safe = floats(row.getValue("sures"))
            val centers = MeeshyDragTargetsRule.centers(
                size = Size(size[0], size[1]),
                safeTop = safe[0],
                safeBottom = safe[1],
                topSlot = slot(row.getValue("haut")),
                bottomSlot = slot(row.getValue("bas")),
                offered = targets(row.getValue("offertes")),
            )
            val expected = row.getValue("centres").jsonObject
            assertWithMessage(name).that(centers.keys.map { it.key }).containsExactlyElementsIn(expected.keys)
            expected.forEach { (key, point) ->
                val at = floats(point)
                val actual = centers.getValue(target(key))
                assertWithMessage("$name $key x").that(actual.x).isWithin(1e-3f).of(at[0])
                assertWithMessage("$name $key y").that(actual.y).isWithin(1e-3f).of(at[1])
            }
        }
    }

    @Test
    fun `les centres se posent a l'echelle de l'ecran, le disque et la marge suivent la densite`() {
        val centers = MeeshyDragTargetsRule.centers(
            size = Size(780f, 1688f), safeTop = 94f, safeBottom = 68f, topSlot = null, bottomSlot = null,
            offered = MeeshyDragTargetsRule.offered(duplicate = true, remove = true), density = 2f,
        )
        assertThat(centers.getValue(MeeshyDragTarget.Duplicate)).isEqualTo(Offset(390f, 186f))
        assertThat(centers.getValue(MeeshyDragTarget.Remove)).isEqualTo(Offset(390f, 1528f))
    }

    @Test
    fun `une cible par rappel passe, aucune sans rappel`() {
        assertThat(MeeshyDragTargetsRule.offered(duplicate = true, remove = true))
            .containsExactly(MeeshyDragTarget.Duplicate, MeeshyDragTarget.Remove)
        assertThat(MeeshyDragTargetsRule.offered(duplicate = false, remove = true)).containsExactly(MeeshyDragTarget.Remove)
        assertThat(MeeshyDragTargetsRule.offered(duplicate = true, remove = false)).containsExactly(MeeshyDragTarget.Duplicate)
        assertThat(MeeshyDragTargetsRule.offered(duplicate = false, remove = false)).isEmpty()
    }

    @Test
    fun `l'inset de la fenetre ne compte que ce que la vue recouvre`() {
        assertThat(MeeshyDragTargetsRule.overlap(inset = 94f, distanceToEdge = 0f)).isEqualTo(94f)
        assertThat(MeeshyDragTargetsRule.overlap(inset = 94f, distanceToEdge = 60f)).isEqualTo(34f)
        assertThat(MeeshyDragTargetsRule.overlap(inset = 94f, distanceToEdge = 200f)).isEqualTo(0f)
        assertThat(MeeshyDragTargetsRule.overlap(inset = 94f, distanceToEdge = -24f)).isEqualTo(94f)
        assertThat(MeeshyDragTargetsRule.overlap(inset = Float.NaN, distanceToEdge = 0f)).isEqualTo(0f)
    }

    // endregion

    // region La capture : entree, sortie, hysteresis

    @Test
    fun `la capture suit les vecteurs, entree a 37,5, sortie au-dela de 43,5, un medium par entree`() {
        rows("suites").forEach { suite ->
            val name = suite.text("nom")
            var taps = 0
            val state = MeeshyDragTargetsState(playHaptic = { taps += 1 })
            state.begin()
            state.bind(haptic = haptic(suite.text("haptique")), onDuplicate = {}, onRemove = {})
            state.updateCenters(centers(suite.getValue("centres")), density = 1f)
            suite.getValue("etapes").jsonArray.map { it.jsonObject }.forEachIndexed { index, step ->
                val before = taps
                val finger = floats(step.getValue("doigt"))
                state.move(Offset(finger[0], finger[1]))
                val expected = step["survole"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content
                assertWithMessage("$name étape $index survole").that(state.hovered?.key).isEqualTo(expected)
                assertWithMessage("$name étape $index tics").that(taps - before).isEqualTo(step.getValue("tics").jsonPrimitive.content.toInt())
            }
        }
    }

    @Test
    fun `la loi seule, un point non fini ne survole rien, a egale distance la duplication gagne, la plus proche l'emporte, la tenue prime`() {
        val centers = mapOf(MeeshyDragTarget.Duplicate to Offset(100f, 100f), MeeshyDragTarget.Remove to Offset(100f, 160f))
        assertThat(MeeshyDragTargetsRule.hovered(Offset(Float.NaN, 100f), centers, previous = null)).isNull()
        assertThat(MeeshyDragTargetsRule.hovered(Offset(100f, Float.POSITIVE_INFINITY), centers, previous = MeeshyDragTarget.Remove)).isNull()
        assertThat(MeeshyDragTargetsRule.hovered(Offset(100f, 130f), centers, previous = null)).isEqualTo(MeeshyDragTarget.Duplicate)
        assertThat(MeeshyDragTargetsRule.hovered(Offset(100f, 135f), centers, previous = null)).isEqualTo(MeeshyDragTarget.Remove)
        assertThat(MeeshyDragTargetsRule.hovered(Offset(100f, 125f), centers, previous = null)).isEqualTo(MeeshyDragTarget.Duplicate)
        assertThat(MeeshyDragTargetsRule.hovered(Offset(100f, 125f), centers, previous = MeeshyDragTarget.Remove)).isEqualTo(MeeshyDragTarget.Remove)
    }

    @Test
    fun `les rayons suivent la densite de l'ecran, on y entre a 37,5 dp, on en sort au-dela de 43,5 dp`() {
        val centers = mapOf(MeeshyDragTarget.Remove to Offset(0f, 0f))
        assertThat(MeeshyDragTargetsRule.hovered(Offset(75f, 0f), centers, previous = null, density = 2f)).isEqualTo(MeeshyDragTarget.Remove)
        assertThat(MeeshyDragTargetsRule.hovered(Offset(75.5f, 0f), centers, previous = null, density = 2f)).isNull()
        assertThat(MeeshyDragTargetsRule.hovered(Offset(87f, 0f), centers, previous = MeeshyDragTarget.Remove, density = 2f))
            .isEqualTo(MeeshyDragTarget.Remove)
        assertThat(MeeshyDragTargetsRule.hovered(Offset(87.5f, 0f), centers, previous = MeeshyDragTarget.Remove, density = 2f)).isNull()
    }

    @Test
    fun `cent mouvements a cible egale, aucun changement publie, aucun tic`() {
        var taps = 0
        val state = armed(onTap = { taps += 1 })
        state.move(Offset(195f, 764f))
        assertThat(taps).isEqualTo(1)
        repeat(100) { index -> state.move(Offset(195f + index % 5, 764f + index % 3)) }
        assertThat(taps).isEqualTo(1)
        assertThat(state.hovered).isEqualTo(MeeshyDragTarget.Remove)
    }

    @Test
    fun `hors glisser, rien ne bouge, move ne survole rien et ne joue rien`() {
        var taps = 0
        val state = MeeshyDragTargetsState(playHaptic = { taps += 1 })
        state.updateCenters(mapOf(MeeshyDragTarget.Remove to Offset(195f, 764f)), density = 1f)
        state.move(Offset(195f, 764f))
        assertThat(state.isActive).isFalse()
        assertThat(state.hovered).isNull()
        assertThat(taps).isEqualTo(0)
        assertThat(state.end()).isNull()
    }

    // endregion

    // region Lacher et annuler

    @Test
    fun `lacher, le rappel de la cible survolee part UNE fois, la cible est rendue, ailleurs ou annule rien`() {
        rows("issues").forEach { row ->
            val name = row.text("nom")
            val calls = mutableListOf<String>()
            val offered = targets(row.getValue("offertes"))
            val state = MeeshyDragTargetsState(playHaptic = {})
            state.begin()
            state.bind(
                haptic = MeeshyDragTargetsHaptic.Medium,
                onDuplicate = if (MeeshyDragTarget.Duplicate in offered) ({ calls += "duplicate" }) else null,
                onRemove = if (MeeshyDragTarget.Remove in offered) ({ calls += "remove" }) else null,
            )
            state.updateCenters(
                MeeshyDragTargetsRule.centers(
                    size = Size(390f, 844f), safeTop = 47f, safeBottom = 34f, topSlot = null, bottomSlot = null, offered = offered,
                ),
                density = 1f,
            )
            val finger = floats(row.getValue("doigt"))
            state.move(Offset(finger[0], finger[1]))
            val returned = if (row.text("fin") == "end") state.end() else run { state.cancel(); null }
            val expected = row["rend"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content
            assertWithMessage("$name rend").that(returned?.key).isEqualTo(expected)
            assertWithMessage("$name rappels").that(calls).containsExactlyElementsIn(row.getValue("rappels").jsonArray.map { it.jsonPrimitive.content })
            assertWithMessage("$name actif").that(state.isActive).isFalse()
            assertWithMessage("$name survol").that(state.hovered).isNull()
        }
    }

    @Test
    fun `le rappel part de facon synchrone, avant le retour de end, l'etat deja rendu a l'hote`() {
        val state = armed()
        var seen: Triple<Boolean, MeeshyDragTarget?, Int>? = null
        var calls = 0
        state.bind(MeeshyDragTargetsHaptic.Medium, onDuplicate = null, onRemove = {
            calls += 1
            seen = Triple(state.isActive, state.hovered, calls)
        })
        state.move(Offset(195f, 764f))
        assertThat(state.end()).isEqualTo(MeeshyDragTarget.Remove)
        assertThat(seen).isEqualTo(Triple(false, null, 1))
        assertThat(state.end()).isNull()
        assertThat(calls).isEqualTo(1)
    }

    @Test
    fun `un tic a l'entree, aucun a la sortie, au lacher ni a l'annulation`() {
        var taps = 0
        val state = armed(onTap = { taps += 1 })
        state.move(Offset(195f, 764f))
        assertThat(taps).isEqualTo(1)
        state.move(Offset(195f, 400f))
        assertThat(taps).isEqualTo(1)
        state.move(Offset(195f, 93f))
        assertThat(taps).isEqualTo(2)
        state.end()
        assertThat(taps).isEqualTo(2)
        state.begin()
        state.bind(MeeshyDragTargetsHaptic.Medium, onDuplicate = {}, onRemove = {})
        state.updateCenters(defaultCenters(), density = 1f)
        state.move(Offset(195f, 764f))
        assertThat(taps).isEqualTo(3)
        state.cancel()
        assertThat(taps).isEqualTo(3)
    }

    @Test
    fun `les cibles sortent, l'etat ne retient ni les rappels de l'hote ni les centres de cette mise en page`() {
        var calls = 0
        val state = armed(onRemove = { calls += 1 })
        state.cancel()
        state.begin()
        state.move(Offset(195f, 764f))
        assertThat(state.hovered).isNull()
        assertThat(state.end()).isNull()
        assertThat(calls).isEqualTo(0)
    }

    @Test
    fun `un glisser deja ouvert ne se rouvre pas, un annule hors glisser ne fait rien`() {
        val state = armed()
        state.move(Offset(195f, 764f))
        state.begin()
        assertThat(state.hovered).isEqualTo(MeeshyDragTarget.Remove)
        val idle = MeeshyDragTargetsState(playHaptic = {})
        idle.cancel()
        assertThat(idle.isActive).isFalse()
    }

    @Test
    fun `un rappel lie hors glisser n'est pas retenu`() {
        var calls = 0
        val state = MeeshyDragTargetsState(playHaptic = {})
        state.bind(MeeshyDragTargetsHaptic.Medium, onDuplicate = { calls += 1 }, onRemove = { calls += 1 })
        state.begin()
        state.updateCenters(defaultCenters(), density = 1f)
        state.move(Offset(195f, 764f))
        assertThat(state.hovered).isEqualTo(MeeshyDragTarget.Remove)
        assertThat(state.end()).isEqualTo(MeeshyDragTarget.Remove)
        assertThat(calls).isEqualTo(0)
    }

    // endregion

    // region La recette

    @Test
    fun `la recette reprend les mesures de la planche, les rayons de capture et de sortie`() {
        val sheet = vectors().getValue("recette").jsonObject
        assertThat(MeeshyDragTargetsRecipe.DIAMETER_DP.toDouble()).isEqualTo(sheet.number("diametre"))
        assertThat(MeeshyDragTargetsRecipe.HOT_SCALE.toDouble()).isEqualTo(sheet.number("echelleChaude"))
        assertThat(MeeshyDragTargetsRecipe.GLYPH_SIZE_DP.toDouble()).isEqualTo(sheet.number("glyphe"))
        val dragged = sheet.getValue("objet").jsonObject
        assertThat(MeeshyDragTargetsRecipe.DRAGGED_SCALE.toDouble()).isWithin(1e-6).of(dragged.number("echelle"))
        assertThat(MeeshyDragTargetsRecipe.DRAGGED_OPACITY.toDouble()).isWithin(1e-6).of(dragged.number("opacite"))
        val ring = sheet.getValue("anneau").jsonObject
        assertThat(MeeshyDragTargetsRecipe.RING_WIDTH_DP.toDouble()).isEqualTo(ring.number("largeur"))
        assertThat(MeeshyDragTargetsRecipe.RING_OPACITY.toDouble()).isWithin(1e-6).of(ring.number("opacite"))
        val durations = sheet.getValue("durees").jsonObject
        assertThat(MeeshyDragTargetsRecipe.APPEAR_MILLIS / 1000.0).isEqualTo(durations.number("apparition"))
        assertThat(MeeshyDragTargetsRecipe.EXIT_MILLIS / 1000.0).isEqualTo(durations.number("sortie"))
        assertThat(MeeshyDragTargetsRecipe.HEAT_FADE_MILLIS / 1000.0).isEqualTo(durations.number("fondu"))
        assertThat(MeeshyDragTargetsRecipe.APPEAR_SCALE.toDouble()).isWithin(1e-6).of(sheet.number("apparitionEchelle"))
        val spring = sheet.getValue("ressort").jsonObject
        assertThat(MeeshyDragTargetsRecipe.HEAT_RESPONSE.toDouble()).isWithin(1e-6).of(spring.number("reponse"))
        assertThat(MeeshyDragTargetsRecipe.HEAT_DAMPING.toDouble()).isWithin(1e-6).of(spring.number("amortissement"))
        val radii = sheet.getValue("rayons").jsonObject
        assertThat(MeeshyDragTargetsRecipe.CAPTURE_RADIUS_DP.toDouble()).isEqualTo(radii.number("capture"))
        assertThat(MeeshyDragTargetsRecipe.RELEASE_RADIUS_DP.toDouble()).isEqualTo(radii.number("sortie"))
    }

    @Test
    fun `au repos verre dense, encre blanche, ni fond plein ni anneau, au chaud la tenue de K02`() {
        listOf(MeeshyDragTarget.Duplicate, MeeshyDragTarget.Remove).forEach { target ->
            val rest = MeeshyDragTargetsRecipe.disc(target, isHot = false, tone = MeeshyGlassTone.Deep, material = MeeshyGlassMaterial.Drawn)
            assertThat(rest.density).isEqualTo(MeeshyGlassDensity.Dense)
            assertThat(rest.glass).isEqualTo(MeeshyGlassButtonGlassRequest.Neutral)
            assertThat(rest.fill).isEqualTo(MeeshyGlassButtonFill.Clear)
            assertThat(rest.fillOpacity).isEqualTo(0f)
            assertThat(rest.ink).isEqualTo(MeeshyGlassButtonInk.OnMedia)
            assertThat(rest.ringOpacity).isEqualTo(0f)
            assertThat(rest.scale).isEqualTo(1f)
            assertThat(rest.shadow).isNull()
            assertThat(rest.diameterDp).isEqualTo(MeeshyDragTargetsRecipe.DIAMETER_DP)
        }
        val duplicate = MeeshyDragTargetsRecipe.disc(MeeshyDragTarget.Duplicate, isHot = true, tone = MeeshyGlassTone.Deep, material = MeeshyGlassMaterial.Drawn)
        assertThat(duplicate.fill).isEqualTo(MeeshyGlassButtonFill.White)
        assertThat(duplicate.ink).isEqualTo(MeeshyGlassButtonInk.OnSolid)
        assertThat(duplicate.glass).isEqualTo(MeeshyGlassButtonGlassRequest.None)
        assertThat(duplicate.fillOpacity).isEqualTo(MeeshyGlassButtonRecipe.REST_FILL_OPACITY)
        assertThat(duplicate.scale).isEqualTo(MeeshyDragTargetsRecipe.HOT_SCALE)
        assertThat(duplicate.ringOpacity).isEqualTo(MeeshyDragTargetsRecipe.RING_OPACITY)
        val remove = MeeshyDragTargetsRecipe.disc(MeeshyDragTarget.Remove, isHot = true, tone = MeeshyGlassTone.Deep, material = MeeshyGlassMaterial.Drawn)
        assertThat(remove.fill).isEqualTo(MeeshyGlassButtonFill.Red)
        assertThat(remove.ink).isEqualTo(MeeshyGlassButtonInk.OnMedia)
        assertThat(remove.ringColor(Color.Black)).isEqualTo(MeeshyPalette.ErrorStrong)
        assertThat(duplicate.ringColor(Color.Black)).isEqualTo(MeeshyMediaChromeColors.OnMedia)
    }

    @Test
    fun `au chaud a fond plein l'ombre de la surface K01, aucune au repos`() {
        val k01 = MeeshyGlassRecipe.resolve(
            tone = MeeshyGlassTone.Deep, density = MeeshyGlassDensity.Dense, isTinted = false, isInteractive = false,
            isPressed = false, material = MeeshyGlassMaterial.Drawn, reduceMotion = false,
        )
        val hot = MeeshyDragTargetsRecipe.disc(MeeshyDragTarget.Remove, isHot = true, tone = MeeshyGlassTone.Deep, material = MeeshyGlassMaterial.Drawn)
        assertThat(hot.shadow).isEqualTo(MeeshyGlassButtonShadow(k01.shadowOpacity, k01.shadowRadiusDp, k01.shadowYDp))
        val rest = MeeshyDragTargetsRecipe.disc(MeeshyDragTarget.Remove, isHot = false, tone = MeeshyGlassTone.Deep, material = MeeshyGlassMaterial.Drawn)
        assertThat(rest.shadow).isNull()
    }

    @Test
    fun `sous reduire les animations aucun ressort, aucun fondu du fond, l'objet ne retrecit pas par animation`() {
        assertThat(MeeshyDragTargetsRecipe.heat(reduceMotion = false)).isInstanceOf(SpringSpec::class.java)
        assertThat(MeeshyDragTargetsRecipe.heat(reduceMotion = true)).isInstanceOf(SnapSpec::class.java)
        assertThat(MeeshyDragTargetsRecipe.heatFade(reduceMotion = true)).isInstanceOf(SnapSpec::class.java)
        assertThat(MeeshyDragTargetsRecipe.dragged(reduceMotion = true)).isInstanceOf(SnapSpec::class.java)
        assertThat(MeeshyDragTargetsRecipe.dragged(reduceMotion = false)).isInstanceOf(SpringSpec::class.java)
        assertThat(MeeshyDragTargetsRecipe.appearScale(reduceMotion = true)).isEqualTo(1f)
        assertThat(MeeshyDragTargetsRecipe.appearScale(reduceMotion = false)).isEqualTo(MeeshyDragTargetsRecipe.APPEAR_SCALE)
    }

    @Test
    fun `l'objet glisse se reduit et s'allege au-dessus de la poubelle seulement`() {
        assertThat(MeeshyDragTargetsRecipe.draggedScale(MeeshyDragTarget.Remove)).isEqualTo(MeeshyDragTargetsRecipe.DRAGGED_SCALE)
        assertThat(MeeshyDragTargetsRecipe.draggedOpacity(MeeshyDragTarget.Remove)).isEqualTo(MeeshyDragTargetsRecipe.DRAGGED_OPACITY)
        listOf(MeeshyDragTarget.Duplicate, null).forEach {
            assertThat(MeeshyDragTargetsRecipe.draggedScale(it)).isEqualTo(1f)
            assertThat(MeeshyDragTargetsRecipe.draggedOpacity(it)).isEqualTo(1f)
        }
    }

    @Test
    fun `les noms, celui du repos, celui du chaud, et une valeur vide est refusee`() {
        val labels = MeeshyDragTargetsLabels(
            duplicate = "Déposer ici pour dupliquer", duplicateHot = "Lâcher pour dupliquer",
            remove = "Déposer ici pour retirer", removeHot = "Lâcher pour retirer",
        )
        assertThat(labels.name(MeeshyDragTarget.Duplicate, isHot = false)).isEqualTo("Déposer ici pour dupliquer")
        assertThat(labels.name(MeeshyDragTarget.Duplicate, isHot = true)).isEqualTo("Lâcher pour dupliquer")
        assertThat(labels.name(MeeshyDragTarget.Remove, isHot = false)).isEqualTo("Déposer ici pour retirer")
        assertThat(labels.name(MeeshyDragTarget.Remove, isHot = true)).isEqualTo("Lâcher pour retirer")
        val refused = runCatching { MeeshyDragTargetsLabels(duplicate = "", duplicateHot = "a", remove = "b", removeHot = "c") }
        assertThat(refused.exceptionOrNull()).isInstanceOf(IllegalArgumentException::class.java)
    }

    @Test
    fun `contraste calcule depuis la recette, glyphe sombre sur blanc 15,99, glyphe blanc sur rouge 3,76`() {
        val sheet = vectors().getValue("contraste").jsonObject
        val tolerance = sheet.number("tolerance")
        val duplicate = MeeshyDragTargetsRecipe.disc(MeeshyDragTarget.Duplicate, isHot = true, tone = MeeshyGlassTone.Deep, material = MeeshyGlassMaterial.Drawn)
        val remove = MeeshyDragTargetsRecipe.disc(MeeshyDragTarget.Remove, isHot = true, tone = MeeshyGlassTone.Deep, material = MeeshyGlassMaterial.Drawn)
        assertThat(abs(duplicate.solidContrast(Color.Black, Color.White)!! - sheet.number("duplicationChaude"))).isLessThan(tolerance)
        assertThat(abs(remove.solidContrast(Color.Black, Color.White)!! - sheet.number("poubelleChaude"))).isLessThan(tolerance)
        val rest = MeeshyDragTargetsRecipe.disc(MeeshyDragTarget.Remove, isHot = false, tone = MeeshyGlassTone.Deep, material = MeeshyGlassMaterial.Drawn)
        assertThat(rest.solidContrast(Color.Black, Color.White)).isNull()
    }

    // endregion

    // region La source

    @Test
    fun `aucune couleur ni code en dur, aucun type du composer ni singleton nomme Meeshy`() {
        sources.forEach { file ->
            val code = code(file)
            listOf("Color(0x", "Color.White", "Color.Black", "Color.Red", "0x", "RoundedCornerShape(").forEach {
                assertWithMessage("$file contient $it").that(code.contains(it)).isFalse()
            }
            listOf("Composer", "Story", "StoryComposer", "ActiveCall", "CacheCoordinator", "MediaDownloadPreferencesStore", "NetworkConditionMonitor").forEach {
                assertWithMessage("$file contient $it").that(code.contains(it)).isFalse()
            }
        }
    }

    @Test
    fun `aucun toucher, aucun arret de tabulation, ni geste, ni bouton, ni focus`() {
        sources.forEach { file ->
            val code = code(file)
            listOf("pointerInput", "clickable", "combinedClickable", "draggable", "transformable", "focusable", "hoverable", "detectTap", "detectDrag", "focusProperties").forEach {
                assertWithMessage("$file contient $it").that(code.contains(it)).isFalse()
            }
        }
        assertThat(code("MeeshyDragTargets.kt")).contains("Role.Image")
        assertThat(code("MeeshyDragTargets.kt").contains("Role.Button")).isFalse()
    }

    @Test
    fun `pas de miroir en RTL, disposition verticale et centree`() {
        sources.forEach { file ->
            val code = code(file)
            assertWithMessage(file).that(code.contains("LocalLayoutDirection")).isFalse()
            assertWithMessage(file).that(code.contains("layoutDirection ==")).isFalse()
            assertWithMessage(file).that(code.contains("scaleX = -")).isFalse()
        }
    }

    @Test
    fun `le haptique passe par le site unique, rememberMeeshyHaptics, et nulle part ailleurs`() {
        assertThat(code("MeeshyDragTargetsState.kt")).doesNotContain("performHapticFeedback")
        assertThat(code("MeeshyDragTargets.kt")).doesNotContain("performHapticFeedback")
        assertThat(code("MeeshyDragTargetsState.kt")).contains("rememberMeeshyHaptics")
        assertThat(code("MeeshyDragTargetsState.kt")).contains("haptics.medium()")
    }

    @Test
    fun `ni minuteur ni observateur global, rien d'anime que l'echelle et l'opacite`() {
        sources.forEach { file ->
            val code = code(file)
            listOf("delay(", "Timer", "Handler(", "ViewTreeObserver", "addOnGlobalLayoutListener", "Modifier.blur", "animateDpAsState", "animateIntAsState", "animateContentSize").forEach {
                assertWithMessage("$file contient $it").that(code.contains(it)).isFalse()
            }
        }
    }

    private fun code(file: String): String = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/$file") }
        .first { it.isFile }
        .readLines()
        .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
        .joinToString("\n")

    // endregion

    private fun armed(
        onTap: () -> Unit = {},
        onDuplicate: (() -> Unit)? = {},
        onRemove: (() -> Unit)? = {},
    ): MeeshyDragTargetsState {
        val state = MeeshyDragTargetsState(playHaptic = onTap)
        state.begin()
        state.bind(MeeshyDragTargetsHaptic.Medium, onDuplicate, onRemove)
        state.updateCenters(defaultCenters(), density = 1f)
        return state
    }

    private fun defaultCenters(): Map<MeeshyDragTarget, Offset> = mapOf(
        MeeshyDragTarget.Duplicate to Offset(195f, 93f),
        MeeshyDragTarget.Remove to Offset(195f, 764f),
    )

    private val MeeshyDragTarget.key: String get() = name.lowercase()

    private fun target(key: String): MeeshyDragTarget = MeeshyDragTarget.entries.first { it.key == key }

    private fun targets(element: JsonElement): Set<MeeshyDragTarget> = element.jsonArray.map { target(it.jsonPrimitive.content) }.toSet()

    private fun haptic(key: String): MeeshyDragTargetsHaptic = if (key == "none") MeeshyDragTargetsHaptic.None else MeeshyDragTargetsHaptic.Medium

    private fun centers(element: JsonElement): Map<MeeshyDragTarget, Offset> = element.jsonObject.entries.associate { (key, point) ->
        val at = floats(point)
        target(key) to Offset(at[0], at[1])
    }

    private fun slot(element: JsonElement?): Rect? {
        if (element == null || element is JsonNull) return null
        val values = floats(element)
        return Rect(values[0], values[1], values[0] + values[2], values[1] + values[3])
    }

    private fun floats(element: JsonElement): List<Float> = (element as JsonArray).map {
        when (val content = it.jsonPrimitive.content) {
            "nan" -> Float.NaN
            "inf" -> Float.POSITIVE_INFINITY
            else -> content.toFloat()
        }
    }

    private fun JsonObject.number(key: String): Double = getValue(key).jsonPrimitive.double

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    private fun vectors(): JsonObject = Json.parseToJsonElement(vectorsFile().readText()).jsonObject

    private fun vectorsFile(): File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "docs/product/kit/K25-MeeshyDragTargets.vectors.json") }
        .first { it.isFile }

    private fun rows(key: String): List<JsonObject> = vectors().getValue(key).jsonArray.map { it.jsonObject }.also { assertThat(it).isNotEmpty() }
}
