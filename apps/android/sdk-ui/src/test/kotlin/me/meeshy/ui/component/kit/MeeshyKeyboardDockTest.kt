package me.meeshy.ui.component.kit

import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlin.math.abs
import kotlin.math.pow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.theme.CanvasChromeScheme
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import org.junit.Test

/**
 * K17 : le dock lu comme des VALEURS. Un composable ne s'inspecte pas, ses lois si : chaque témoin interroge une loi
 * pure (la loi 13, `tapped`, la hauteur retenue, la réserve, l'ajustement de « OK ») contre le fichier de vecteurs de
 * parité commun aux trois plateformes (`docs/product/kit/K17-MeeshyKeyboardDock.vectors.json`). Miroir de
 * `MeeshyKeyboardDockTests` (iOS). Le rendu et les gestes vivent dans `MeeshyKeyboardDockBehaviorTest`.
 */
class MeeshyKeyboardDockTest {

    // region La recette

    @Test
    fun `les mesures de la recette sont celles des vecteurs`() {
        val recipe = vectors().getValue("recipe").jsonObject
        assertThat(MeeshyKeyboardDockRecipe.edge).isEqualTo(recipe.float("edge"))
        assertThat(MeeshyKeyboardDockRecipe.barPadding).isEqualTo(recipe.float("barPadding"))
        assertThat(MeeshyKeyboardDockRecipe.keyboardGap).isEqualTo(recipe.float("keyboardGap"))
        assertThat(MeeshyKeyboardDockRecipe.aboveGap).isEqualTo(recipe.float("aboveGap"))
        assertThat(MeeshyKeyboardDockRecipe.barHeight).isEqualTo(recipe.float("barHeight"))
        assertThat(MeeshyKeyboardDockRecipe.barRadius).isEqualTo(recipe.float("barRadius"))
        assertThat(MeeshyKeyboardDockRecipe.toolDiameter).isEqualTo(recipe.float("toolDiameter"))
        assertThat(MeeshyKeyboardDockRecipe.confirmHeight).isEqualTo(recipe.float("confirmHeight"))
        assertThat(MeeshyKeyboardDockRecipe.confirmMargin).isEqualTo(recipe.float("confirmMargin"))
        assertThat(MeeshyKeyboardDockRecipe.MAX_ITEMS).isEqualTo(recipe.int("maxItems"))
        assertThat(MeeshyKeyboardDockRecipe.MAX_BAR_WIDTH).isEqualTo(recipe.float("maxBarWidth"))
        assertThat(MeeshyKeyboardDockRecipe.FALLBACK_KEYBOARD_HEIGHT).isEqualTo(recipe.float("fallbackKeyboardHeight"))
        assertThat(MeeshyKeyboardDockRecipe.FALLBACK_SHARE).isEqualTo(recipe.float("fallbackShare"))
        assertThat(MeeshyKeyboardDockRecipe.MINIMUM_KEYBOARD_HEIGHT).isEqualTo(recipe.float("minimumKeyboardHeight"))
        assertThat(MeeshyKeyboardDockRecipe.sceneGap).isEqualTo(recipe.float("sceneGap"))
        assertThat(MeeshyKeyboardDockRecipe.bottomWithoutKeyboardMargin).isEqualTo(recipe.float("bottomWithoutKeyboardMargin"))
        assertThat(MeeshyKeyboardDockRecipe.bottomWithoutKeyboardFloor).isEqualTo(recipe.float("bottomWithoutKeyboardFloor"))
        assertThat(MeeshyKeyboardDockRecipe.panelHorizontalPadding).isEqualTo(recipe.float("panelHorizontalPadding"))
        assertThat(MeeshyKeyboardDockRecipe.panelVerticalPadding).isEqualTo(recipe.float("panelVerticalPadding"))
        assertThat(MeeshyKeyboardDockRecipe.panelGap).isEqualTo(recipe.float("panelGap"))
        assertThat(MeeshyKeyboardDockRecipe.panelBottomFloor).isEqualTo(recipe.float("panelBottomFloor"))
        assertThat(MeeshyKeyboardDockRecipe.BAR_RISE_MILLIS).isEqualTo(recipe.int("barRiseMs"))
        assertThat(MeeshyKeyboardDockRecipe.BAND_ENTER_MILLIS).isEqualTo(recipe.int("bandEnterMs"))
        assertThat(MeeshyKeyboardDockRecipe.BAND_EXIT_MILLIS).isEqualTo(recipe.int("bandExitMs"))
        assertThat(MeeshyKeyboardDockRecipe.PANEL_FADE_MILLIS).isEqualTo(recipe.int("panelFadeMs"))
        assertThat(MeeshyKeyboardDockRecipe.BAND_TRAVEL).isEqualTo(recipe.float("bandTravel"))
        assertThat(MeeshyKeyboardDockRecipe.FALLBACK_KEYBOARD_DURATION_MILLIS).isEqualTo(recipe.int("fallbackKeyboardDurationMs"))
    }

    @Test
    fun `les jetons - la barre fait 52, son rayon est la moitie, la capsule de validation fait 44 dans la marge de 4`() {
        assertThat(MeeshyKeyboardDockRecipe.barHeight).isEqualTo(52f)
        assertThat(MeeshyKeyboardDockRecipe.barRadius).isEqualTo(26f)
        assertThat(MeeshyKeyboardDockRecipe.confirmHeight + 2 * MeeshyKeyboardDockRecipe.barPadding).isEqualTo(MeeshyKeyboardDockRecipe.barHeight)
        assertThat(MeeshyKeyboardDockRecipe.toolDiameter).isEqualTo(44f)
    }

    @Test
    fun `la largeur de la barre - bornee a 480 et bords a 8`() {
        rows("barWidth").forEach { row ->
            assertThat(MeeshyKeyboardDockRecipe.barWidth(row.float("containerWidth"))).isEqualTo(row.float("expected"))
        }
    }

    @Test
    fun `le bas sans clavier - zone sure + 6, au moins 12`() {
        rows("bottomWithoutKeyboard").forEach { row ->
            assertThat(MeeshyKeyboardDockRecipe.bottomWithoutKeyboard(row.float("safeBottom"))).isEqualTo(row.float("expected"))
        }
        assertThat(MeeshyKeyboardDockRecipe.panelBottom(0f)).isEqualTo(14f)
        assertThat(MeeshyKeyboardDockRecipe.panelBottom(34f)).isEqualTo(34f)
    }

    @Test
    fun `sans animation - la bande ne se translate plus, le fondu reste`() {
        assertThat(MeeshyKeyboardDockRecipe.bandTravel(reduceMotion = false)).isEqualTo(12f)
        assertThat(MeeshyKeyboardDockRecipe.bandTravel(reduceMotion = true)).isEqualTo(0f)
        assertThat(MeeshyKeyboardDockRecipe.bandEnterMillis(reduceMotion = false)).isEqualTo(250)
        assertThat(MeeshyKeyboardDockRecipe.bandExitMillis(reduceMotion = false)).isEqualTo(200)
        assertThat(MeeshyKeyboardDockRecipe.bandEnterMillis(reduceMotion = true)).isEqualTo(150)
        assertThat(MeeshyKeyboardDockRecipe.bandExitMillis(reduceMotion = true)).isEqualTo(150)
    }

    // endregion

    // region Loi 13

    @Test
    fun `loi 13 - rien si inactif, jamais le clavier et un panneau, l'entree elue redevient le clavier`() {
        val rows = rows("rule")
        assertThat(rows).isNotEmpty()
        rows.forEach { row ->
            val resolution = MeeshyKeyboardDockRule.resolve(
                isActive = row.bool("isActive"),
                input = input(row.string("input")),
                items = items(row.getValue("items")),
                hasAbove = row.bool("hasAbove"),
            )
            val expected = row.getValue("expected").jsonObject
            val label = row.toString()
            assertWithMessage("$label entree").that(resolution.input).isEqualTo(input(expected.string("input")))
            assertWithMessage("$label barre").that(resolution.showsBar).isEqualTo(expected.bool("showsBar"))
            assertWithMessage("$label clavier").that(resolution.showsKeyboard).isEqualTo(expected.bool("showsKeyboard"))
            assertWithMessage("$label panneau").that(resolution.showsPanel).isEqualTo(expected.bool("showsPanel"))
            assertWithMessage("$label bande").that(resolution.showsBand).isEqualTo(expected.bool("showsBand"))
            assertWithMessage("$label ecart").that(resolution.bandGap).isEqualTo(expected.float("bandGap"))
            assertWithMessage("$label touchers").that(resolution.receivesTouches).isEqualTo(expected.bool("receivesTouches"))
            assertWithMessage("$label champ").that(resolution.attachesToField).isEqualTo(expected.bool("attachesToField"))
            assertWithMessage("$label jamais les deux").that(resolution.showsKeyboard && resolution.showsPanel).isFalse()
        }
    }

    @Test
    fun `l'ecart de la bande n'existe pas sans bande`() {
        val items = listOf(item("font"))
        val withoutBand = MeeshyKeyboardDockRule.resolve(isActive = true, input = MeeshyKeyboardDockInput.Keyboard, items = items, hasAbove = false)
        val withBand = MeeshyKeyboardDockRule.resolve(isActive = true, input = MeeshyKeyboardDockInput.Keyboard, items = items, hasAbove = true)
        assertThat(withoutBand.bandGap).isEqualTo(0f)
        assertThat(withBand.bandGap).isEqualTo(4f)
    }

    // endregion

    // region Les gestes

    @Test
    fun `tapped - ouvre, bascule d'un outil a l'autre, referme sur l'outil ouvert, une action simple ne change rien`() {
        rows("tapped").forEach { row ->
            val items = items(row.getValue("items"))
            val tapped = items.first { it.id == row.string("item") }
            assertWithMessage(row.toString())
                .that(MeeshyKeyboardDockRule.tapped(tapped, input(row.string("input"))))
                .isEqualTo(input(row.string("expected")))
        }
    }

    @Test
    fun `toucher le champ rend toujours le clavier`() {
        rows("fieldTouched").forEach { row ->
            assertThat(MeeshyKeyboardDockRule.fieldTouched(input(row.string("input")))).isEqualTo(input(row.string("expected")))
        }
    }

    @Test
    fun `Echap et retour - un panneau ouvert rend le clavier, sinon la touche va a l'hote`() {
        assertThat(MeeshyKeyboardDockRule.escaped(MeeshyKeyboardDockInput.Panel("font"))).isEqualTo(MeeshyKeyboardDockInput.Keyboard)
        assertThat(MeeshyKeyboardDockRule.escaped(MeeshyKeyboardDockInput.Keyboard)).isNull()
    }

    @Test
    fun `le rangement par le systeme n'est dit que clavier leve, jamais a l'ouverture d'un panneau`() {
        assertThat(MeeshyKeyboardDockRule.reportsDismissal(MeeshyKeyboardDockInput.Keyboard)).isTrue()
        assertThat(MeeshyKeyboardDockRule.reportsDismissal(MeeshyKeyboardDockInput.Panel("font"))).isFalse()
    }

    @Test
    fun `un outil a panneau - l'hote entend l'outil UNE fois et l'entree elue, une action simple - l'outil seul`() {
        val heard = mutableListOf<String>()
        val inputs = mutableListOf<MeeshyKeyboardDockInput>()
        val font = item("font")
        val mention = item("mention", opensPanel = false)

        MeeshyKeyboardDockRule.activate(font, MeeshyKeyboardDockInput.Keyboard, { heard += it }, { inputs += it })
        MeeshyKeyboardDockRule.activate(font, MeeshyKeyboardDockInput.Panel("font"), { heard += it }, { inputs += it })
        MeeshyKeyboardDockRule.activate(mention, MeeshyKeyboardDockInput.Panel("font"), { heard += it }, { inputs += it })

        assertThat(heard).containsExactly("font", "font", "mention").inOrder()
        assertThat(inputs).containsExactly(MeeshyKeyboardDockInput.Panel("font"), MeeshyKeyboardDockInput.Keyboard).inOrder()
    }

    @Test
    fun `un outil desactive - ni action ni changement d'entree`() {
        var heard = 0
        var changed = 0
        MeeshyKeyboardDockRule.activate(item("font", isEnabled = false), MeeshyKeyboardDockInput.Keyboard, { heard++ }, { changed++ })
        assertThat(heard).isEqualTo(0)
        assertThat(changed).isEqualTo(0)
    }

    @Test
    fun `OK part une fois, rien si desactive`() {
        var fired = 0
        MeeshyKeyboardDockConfirm(title = "OK", label = "Valider le texte", action = { fired++ }).perform()
        assertThat(fired).isEqualTo(1)
        MeeshyKeyboardDockConfirm(title = "OK", label = "Valider le texte", action = { fired++ }, isEnabled = false).perform()
        assertThat(fired).isEqualTo(1)
    }

    @Test
    fun `les valeurs de la validation se comparent sans leur fermeture`() {
        val one = MeeshyKeyboardDockConfirm(title = "OK", label = "Valider", action = {})
        val two = MeeshyKeyboardDockConfirm(title = "OK", label = "Valider", action = { Unit })
        val three = MeeshyKeyboardDockConfirm(title = "OK", label = "Terminer", action = {})
        assertThat(one).isEqualTo(two)
        assertThat(one.hashCode()).isEqualTo(two.hashCode())
        assertThat(one).isNotEqualTo(three)
        assertThat(MeeshyKeyboardDockInput.Panel("a").panelId).isEqualTo("a")
        assertThat(MeeshyKeyboardDockInput.Keyboard.panelId).isNull()
    }

    @Test
    fun `au plus cinq outils - les suivants ne sont pas dessines`() {
        val items = (0 until 7).map { item("i$it") }
        assertThat(MeeshyKeyboardDockRule.visibleItems(items).map { it.id }).containsExactly("i0", "i1", "i2", "i3", "i4").inOrder()
        assertThat(MeeshyKeyboardDockRule.visibleItems(emptyList())).isEmpty()
    }

    @Test
    fun `l'ouverture d'un panneau annonce son nom, le retour au clavier ne dit rien`() {
        val items = listOf(item("font", label = "Police et effet"), item("color", label = "Couleur"))
        assertThat(MeeshyKeyboardDockRule.announcement(MeeshyKeyboardDockInput.Panel("color"), items)).isEqualTo("Couleur")
        assertThat(MeeshyKeyboardDockRule.announcement(MeeshyKeyboardDockInput.Keyboard, items)).isNull()
        assertThat(MeeshyKeyboardDockRule.announcement(MeeshyKeyboardDockInput.Panel("gone"), items)).isNull()
    }

    // endregion

    // region Le clavier

    @Test
    fun `seul un clavier d'au moins 160 se retient, jamais le panneau lui-meme ni une barre seule`() {
        rows("retainedKeyboard").forEach { row ->
            assertWithMessage(row.toString()).that(
                MeeshyKeyboardDockRule.retainedKeyboardHeight(
                    previous = row.float("previous"), overlap = row.float("overlap"),
                    accessoryHeight = row.float("accessoryHeight"), input = input(row.string("input")),
                ),
            ).isWithin(TOLERANCE).of(row.float("expected"))
        }
    }

    @Test
    fun `le panneau a la hauteur du clavier retenu, le repli 291 est borne a 45 pour cent de la fenetre`() {
        rows("panelHeight").forEach { row ->
            assertWithMessage(row.toString()).that(
                MeeshyKeyboardDockRule.panelHeight(row.float("retained"), row.floatOrNull("windowHeight")),
            ).isWithin(TOLERANCE).of(row.float("expected"))
        }
    }

    @Test
    fun `la reserve - le recouvrement et l'ecart de scene, 0 quand rien ne recouvre`() {
        rows("reserve").forEach { row ->
            assertThat(MeeshyKeyboardDockRule.reserve(row.float("overlap"))).isEqualTo(row.float("expected"))
        }
    }

    @Test
    fun `la place publiee porte la reserve, la hauteur retenue, la duree du mouvement et le drapeau flottant`() {
        assertThat(MeeshyKeyboardDockRule.place(overlap = 343f, retained = 291f, durationMs = 250))
            .isEqualTo(MeeshyKeyboardDockPlace(reserve = 357f, keyboard = 291f, durationMs = 250, isFloating = false))
        val rested = MeeshyKeyboardDockRule.place(overlap = 0f, retained = 291f, durationMs = 400)
        assertThat(rested.reserve).isEqualTo(0f)
        assertThat(rested.isFloating).isFalse()
    }

    @Test
    fun `la duree du mouvement - celle du systeme, 250 ms a defaut`() {
        rows("durationMs").forEach { row ->
            assertThat(MeeshyKeyboardDockRule.durationMs(row.getValue("seconds").let { (it as? JsonPrimitive)?.doubleOrNull })).isEqualTo(row.int("expected"))
        }
    }

    @Test
    fun `une valeur par mouvement - la place identique n'est pas republiee`() {
        val gate = MeeshyKeyboardDockPlaceGate()
        val first = MeeshyKeyboardDockPlace(reserve = 357f, keyboard = 291f, durationMs = 250, isFloating = false)
        assertThat(gate.publish(first)).isEqualTo(first)
        assertThat(gate.publish(first)).isNull()
        val moved = MeeshyKeyboardDockPlace(reserve = 0f, keyboard = 291f, durationMs = 250, isFloating = false)
        assertThat(gate.publish(moved)).isEqualTo(moved)
        assertThat(gate.publish(first)).isEqualTo(first)
    }

    @Test
    fun `le panneau garde la place du clavier - la barre ne bouge pas a la bascule, au pixel`() {
        val keyboard = 291f
        val gap = MeeshyKeyboardDockRecipe.keyboardGap
        val onKeyboard = MeeshyKeyboardDockRule.dockBottom(
            MeeshyKeyboardDockRule.keyboardSpace(MeeshyKeyboardDockInput.Keyboard, ime = keyboard, retained = keyboard, heldByPanel = false, windowHeight = 844f),
            safeBottom = 0f,
        )
        val onPanel = MeeshyKeyboardDockRule.dockBottom(
            MeeshyKeyboardDockRule.keyboardSpace(MeeshyKeyboardDockInput.Panel("font"), ime = 0f, retained = keyboard, heldByPanel = true, windowHeight = 844f),
            safeBottom = 0f,
        )
        val back = MeeshyKeyboardDockRule.dockBottom(
            MeeshyKeyboardDockRule.keyboardSpace(MeeshyKeyboardDockInput.Keyboard, ime = 40f, retained = keyboard, heldByPanel = true, windowHeight = 844f),
            safeBottom = 0f,
        )
        assertThat(onKeyboard).isEqualTo(keyboard + gap)
        assertThat(onPanel).isEqualTo(onKeyboard)
        assertThat(back).isEqualTo(onKeyboard)
    }

    @Test
    fun `sans clavier retenu, le panneau prend le repli et un clavier materiel garde la barre au bas`() {
        val space = MeeshyKeyboardDockRule.keyboardSpace(MeeshyKeyboardDockInput.Panel("font"), ime = 0f, retained = 0f, heldByPanel = false, windowHeight = 844f)
        assertThat(space).isEqualTo(291f)
        val hardware = MeeshyKeyboardDockRule.keyboardSpace(MeeshyKeyboardDockInput.Keyboard, ime = 0f, retained = 0f, heldByPanel = false, windowHeight = 844f)
        assertThat(hardware).isEqualTo(0f)
        assertThat(MeeshyKeyboardDockRule.dockBottom(hardware, safeBottom = 34f)).isEqualTo(40f)
        assertThat(MeeshyKeyboardDockRule.overlap(hardware, blockHeight = 52f, safeBottom = 34f)).isEqualTo(40f + 52f)
        assertThat(MeeshyKeyboardDockRule.reserve(MeeshyKeyboardDockRule.overlap(hardware, 52f, safeBottom = 34f))).isEqualTo(40f + 52f + 14f)
    }

    @Test
    fun `la hauteur d'un panneau qu'on quitte se tient jusqu'a ce que le clavier ait fini de remonter`() {
        val panel = MeeshyKeyboardDockInput.Panel("font")
        val keyboard = MeeshyKeyboardDockInput.Keyboard
        assertThat(MeeshyKeyboardDockRule.holdsAfterPanel(false, panel, ime = 0f, target = 0f)).isTrue()
        assertThat(MeeshyKeyboardDockRule.holdsAfterPanel(true, keyboard, ime = 0f, target = 0f)).isTrue()
        assertThat(MeeshyKeyboardDockRule.holdsAfterPanel(true, keyboard, ime = 120f, target = 291f)).isTrue()
        assertThat(MeeshyKeyboardDockRule.holdsAfterPanel(true, keyboard, ime = 291f, target = 291f)).isFalse()
        assertThat(MeeshyKeyboardDockRule.holdsAfterPanel(false, keyboard, ime = 120f, target = 291f)).isFalse()
    }

    @Test
    fun `un clavier range par le systeme libere sa place, la reserve ne couvre plus que la barre posee au bas`() {
        val space = MeeshyKeyboardDockRule.keyboardSpace(MeeshyKeyboardDockInput.Keyboard, ime = 0f, retained = 291f, heldByPanel = false, windowHeight = 844f)
        assertThat(space).isEqualTo(0f)
        assertThat(MeeshyKeyboardDockRule.reserve(MeeshyKeyboardDockRule.overlap(space, blockHeight = 52f))).isEqualTo(12f + 52f + 14f)
    }

    @Test
    fun `rien de mesure, rien ne recouvre`() {
        assertThat(MeeshyKeyboardDockRule.overlap(space = 291f, blockHeight = 0f)).isEqualTo(0f)
        assertThat(MeeshyKeyboardDockRule.reserve(MeeshyKeyboardDockRule.overlap(space = 0f, blockHeight = 0f))).isEqualTo(0f)
    }

    @Test
    fun `un outil a panneau est annonce developpe quand il est ouvert, reduit sinon, une action simple ni l'un ni l'autre`() {
        val font = item("font", "Police et effet")
        val mention = item("mention", "Mentionner", opensPanel = false)
        assertThat(MeeshyKeyboardDockRule.activation(font, openItem = "font")).isEqualTo(MeeshyGlassButtonActivation.Expanded(true))
        assertThat(MeeshyKeyboardDockRule.activation(font, openItem = "color")).isEqualTo(MeeshyGlassButtonActivation.Expanded(false))
        assertThat(MeeshyKeyboardDockRule.activation(font, openItem = null)).isEqualTo(MeeshyGlassButtonActivation.Expanded(false))
        assertThat(MeeshyKeyboardDockRule.activation(mention, openItem = "mention")).isEqualTo(MeeshyGlassButtonActivation.None)
    }

    @Test
    fun `le dernier clavier ne se retient qu'une fois pose, jamais a mi-course`() {
        val keyboard = MeeshyKeyboardDockInput.Keyboard
        assertThat(MeeshyKeyboardDockRule.retainedWhenSettled(previous = 0f, ime = 180f, target = 291f, input = keyboard)).isEqualTo(0f)
        assertThat(MeeshyKeyboardDockRule.retainedWhenSettled(previous = 0f, ime = 291f, target = 291f, input = keyboard)).isEqualTo(291f)
        assertThat(MeeshyKeyboardDockRule.retainedWhenSettled(previous = 291f, ime = 0f, target = 0f, input = keyboard)).isEqualTo(291f)
        assertThat(MeeshyKeyboardDockRule.retainedWhenSettled(previous = 291f, ime = 200f, target = 200f, input = MeeshyKeyboardDockInput.Panel("font")))
            .isEqualTo(291f)
    }

    @Test
    fun `la reserve vaut le dock, de son bord haut au bas de la fenetre, plus l'ecart de scene`() {
        val overlap = MeeshyKeyboardDockRule.overlap(space = 291f, blockHeight = 52f)
        assertThat(overlap).isEqualTo(291f + 6f + 52f)
        assertThat(MeeshyKeyboardDockRule.reserve(overlap)).isEqualTo(291f + 6f + 52f + 14f)
    }

    // endregion

    // region Ajustement de « OK »

    @Test
    fun `OK passe en coche au vecteur de largeur attendu, cinq outils tiennent sur 320`() {
        rows("fit").forEach { row ->
            val count = row.int("itemCount")
            val title = row.float("titleWidth")
            assertWithMessage(row.toString()).that(MeeshyKeyboardBarFit.requiredWidth(count, title)).isWithin(TOLERANCE).of(row.float("requiredWidth"))
            val display = MeeshyKeyboardBarFit.display(row.float("availableWidth"), count, title)
            assertWithMessage(row.toString()).that(display.name.lowercase()).isEqualTo(row.string("expected"))
        }
        val onSmallPhone = MeeshyKeyboardDockRecipe.barWidth(320f)
        assertThat(MeeshyKeyboardBarFit.display(onSmallPhone, itemCount = 5, titleWidth = 22f)).isEqualTo(MeeshyKeyboardBarFit.Display.Title)
    }

    // endregion

    // region Contraste

    @Test
    fun `glyphes blancs sur verre deep et onLight - au moins 3 pour 1 sur le pire fond, encre pleine et panneau a 15,99`() {
        val contrast = vectors().getValue("contrast").jsonObject
        val minimum = contrast.double("glassMinimum")
        val tolerance = contrast.double("tolerance")
        assertThat(glassContrast(MeeshyGlassTone.Deep)).isAtLeast(minimum)
        assertThat(glassContrast(MeeshyGlassTone.OnLight)).isAtLeast(minimum)
        val white = MeeshyMediaChromeColors.OnMedia.luminance().toDouble()
        val indigo = MeeshyPalette.Indigo950.luminance().toDouble()
        assertThat(abs(CanvasChromeScheme.contrastRatio(white, indigo) - contrast.double("solidInkOnWhite"))).isAtMost(tolerance)
        assertThat(abs(CanvasChromeScheme.contrastRatio(white, indigo) - contrast.double("whiteOnPanel"))).isAtMost(tolerance)
    }

    // endregion

    // region Gardes de source

    @Test
    fun `aucun verre ecrit a la main, aucune couleur ni rayon en dur, aucune legende, aucun type du composer ni des appels`() {
        val forbidden = listOf(
            "Color(0x", "Color.White", "Color.Black", "Color.Gray", "Color.Red", "0xFF", "RoundedCornerShape(1", "RoundedCornerShape(2",
            "MeeshyGlassSurface", "meeshyComposerGlass", "liquidGlassRim", "liquidGlassSheen", "Modifier.blur", "RenderEffect",
            "Composer", "Story", "Call", ".shared", "MaterialTheme.typography.caption", "labelSmall",
        )
        dockSources().forEach { file ->
            val code = code(file)
            forbidden.forEach { word -> assertWithMessage("${file.name} contient $word").that(code.contains(word)).isFalse() }
        }
    }

    @Test
    fun `la barre est un groupe nomme sans legende, le panneau defile et porte la surface sombre de K15`() {
        val bar = code(source("MeeshyKeyboardBar.kt"))
        assertThat(bar).contains("contentDescription = label")
        assertThat(bar).contains("require(label.isNotEmpty())")
        assertThat(bar).contains("MeeshyGlassButton(")
        val panel = code(source("MeeshyKeyboardPanel.kt"))
        assertThat(panel).contains("verticalScroll")
        assertThat(panel).contains("MeeshyPalette.Indigo950")
        assertThat(panel).contains("paneTitle")
        assertThat(code(source("MeeshyKeyboardDock.kt"))).contains("require(label.isNotEmpty())")
    }

    // endregion

    // region Aides

    private fun item(
        id: String,
        label: String = "Outil $id",
        opensPanel: Boolean = true,
        isEnabled: Boolean = true,
    ) = MeeshyKeyboardDockItem(id = id, label = label, icon = icon, opensPanel = opensPanel, isEnabled = isEnabled)

    private val icon: ImageVector by lazy { me.meeshy.ui.icons.MeeshyIcons.TextFields }

    private fun items(element: JsonElement): List<MeeshyKeyboardDockItem> =
        (element as JsonArray).map { raw ->
            val row = raw.jsonObject
            item(id = row.string("id"), opensPanel = row.bool("opensPanel"), isEnabled = row.bool("isEnabled"))
        }

    private fun input(text: String): MeeshyKeyboardDockInput =
        if (text == "keyboard") MeeshyKeyboardDockInput.Keyboard else MeeshyKeyboardDockInput.Panel(text.removePrefix("panel:"))

    /** Le contraste de l'encre blanche sur le pire fond du ton, recouvert du remplissage simple de la recette de K01. */
    private fun glassContrast(tone: MeeshyGlassTone): Double {
        val recipe = MeeshyGlassRecipe.resolve(
            tone = tone,
            density = MeeshyGlassDensity.Regular,
            isTinted = false,
            isInteractive = false,
            isPressed = false,
            material = MeeshyGlassMaterial.Drawn,
            reduceMotion = false,
            isDark = false,
            isNested = false,
            isHovered = false,
        )
        val backdrop = encoded(if (tone == MeeshyGlassTone.Plain) MeeshyGlassTone.PLAIN_CEILING.toDouble() else 1.0)
        val inkLevel = if (recipe.fill == MeeshyGlassFill.Light) 1.0 else 0.0
        val covered = backdrop * (1 - recipe.fillOpacity) + inkLevel * recipe.fillOpacity
        return CanvasChromeScheme.contrastRatio(1.0, CanvasChromeScheme.luminance(covered, covered, covered))
    }

    private fun encoded(luminance: Double): Double =
        if (luminance <= 0.0031308) luminance * 12.92 else 1.055 * luminance.pow(1 / 2.4) - 0.055

    private fun dockSources(): List<File> =
        File(repositoryRoot(), KIT_SOURCES).listFiles { file -> file.name.startsWith("MeeshyKeyboard") && file.extension == "kt" }.orEmpty().toList()

    private fun source(name: String): File = File(File(repositoryRoot(), KIT_SOURCES), name)

    /** Le code sans ses commentaires : une garde de source ne lit pas la prose. */
    private fun code(file: File): String =
        file.readLines().filterNot { it.trim().let { line -> line.startsWith("//") || line.startsWith("*") || line.startsWith("/*") } }.joinToString("\n")

    private fun repositoryRoot(): File {
        val start = File("").absoluteFile
        return generateSequence(start) { it.parentFile }
            .firstOrNull { File(it, VECTORS).isFile }
            ?: File(start, "../..").canonicalFile.also { check(File(it, VECTORS).isFile) { "dépôt introuvable depuis ${start.absolutePath}" } }
    }

    private fun vectors(): JsonObject = Json.parseToJsonElement(File(repositoryRoot(), VECTORS).readText()).jsonObject

    private fun rows(key: String): List<JsonObject> = vectors().getValue(key).jsonArray.map { it.jsonObject }

    private fun JsonObject.string(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.bool(name: String): Boolean = getValue(name).jsonPrimitive.booleanOrNull!!

    private fun JsonObject.int(name: String): Int = getValue(name).jsonPrimitive.doubleOrNull!!.toInt()

    private fun JsonObject.double(name: String): Double = getValue(name).jsonPrimitive.doubleOrNull!!

    private fun JsonObject.float(name: String): Float = getValue(name).jsonPrimitive.doubleOrNull!!.toFloat()

    private fun JsonObject.floatOrNull(name: String): Float? =
        this[name]?.takeUnless { it is JsonNull }?.jsonPrimitive?.doubleOrNull?.toFloat()

    // endregion

    private companion object {
        const val VECTORS = "docs/product/kit/K17-MeeshyKeyboardDock.vectors.json"
        const val KIT_SOURCES = "apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit"
        const val TOLERANCE = 0.01f
    }
}
