package me.meeshy.ui.component.kit

import androidx.compose.ui.graphics.vector.ImageVector
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import org.junit.Test

/**
 * K12 — les rails d'actions des bords, lus comme des VALEURS : la recette et ses lois (longueurs, largeur élue par couloir,
 * capacité, translation par côté et par sens de lecture), le contenu d'un rail, la présence (monté, sorti, rangé, démonté),
 * l'activation et le contraste, puis les gardes de source. Les mesures viennent du fichier de vecteurs que lisent aussi iOS
 * et le web (`docs/product/kit/K12-MeeshyEdgeRails.vectors.json`). Miroir de `MeeshyEdgeRailsTests` (iOS). Le rendu, les
 * gestes et l'accessibilité vivent dans `MeeshyEdgeRailsBehaviorTest`.
 */
class MeeshyEdgeRailsTest {

    // region Recette

    @Test
    fun `la recette suit les vecteurs - capsule, rangee, en-tete, pied`() {
        val recipe = vectors().getValue("recipe").jsonObject
        val expected = mapOf(
            "discSide" to MeeshyEdgeRailsRecipe.discSide,
            "compactSpacing" to MeeshyEdgeRailsRecipe.compactSpacing,
            "compactPadding" to MeeshyEdgeRailsRecipe.COMPACT_PADDING,
            "compactWidth" to MeeshyEdgeRailsRecipe.compactWidth,
            "dividerHeight" to MeeshyEdgeRailsRecipe.DIVIDER_HEIGHT,
            "dividerInset" to MeeshyEdgeRailsRecipe.dividerInset,
            "compactDividerOpacity" to MeeshyEdgeRailsRecipe.COMPACT_DIVIDER_OPACITY,
            "labeledDividerOpacity" to MeeshyEdgeRailsRecipe.LABELED_DIVIDER_OPACITY,
            "labeledRadius" to MeeshyEdgeRailsRecipe.LABELED_RADIUS,
            "rowHeight" to MeeshyEdgeRailsRecipe.rowHeight,
            "rowRadius" to MeeshyEdgeRailsRecipe.rowRadius,
            "rowSpacing" to MeeshyEdgeRailsRecipe.rowSpacing,
            "glyphSide" to MeeshyEdgeRailsRecipe.glyphSide,
            "glyphSize" to MeeshyEdgeRailsRecipe.glyphSize,
            "trailingInset" to MeeshyEdgeRailsRecipe.trailingInset,
            "headerSize" to MeeshyEdgeRailsRecipe.headerSize,
            "headerTrackingEm" to MeeshyEdgeRailsRecipe.HEADER_TRACKING_EM,
            "headerOpacity" to MeeshyEdgeRailsRecipe.HEADER_OPACITY,
            "headerBlock" to MeeshyEdgeRailsRecipe.HEADER_BLOCK,
            "footMargin" to MeeshyEdgeRailsRecipe.footMargin,
            "footInset" to MeeshyEdgeRailsRecipe.footInset,
            "footSpacing" to MeeshyEdgeRailsRecipe.footSpacing,
            "defaultEdgeInset" to MeeshyEdgeRailsRecipe.defaultEdgeInset,
            "dimmedOpacity" to MeeshyEdgeRailsRecipe.DIMMED_OPACITY,
            "disabledOpacity" to MeeshyEdgeRailsRecipe.DISABLED_OPACITY,
            "itemDimmedOpacity" to MeeshyEdgeRailsRecipe.ITEM_DIMMED_OPACITY,
            "slideMs" to MeeshyEdgeRailsRecipe.SLIDE_MILLIS.toFloat(),
            "dimMs" to MeeshyEdgeRailsRecipe.DIM_MILLIS.toFloat(),
            "reducedFadeMs" to MeeshyEdgeRailsRecipe.REDUCED_FADE_MILLIS.toFloat(),
            "rowTintMs" to MeeshyEdgeRailsRecipe.ROW_TINT_MILLIS.toFloat(),
            "longPressMs" to MeeshyEdgeRailsRecipe.LONG_PRESS_MILLIS.toFloat(),
            "laneForRegular" to MeeshyEdgeRailsRecipe.LANE_FOR_REGULAR,
            "laneForNarrow" to MeeshyEdgeRailsRecipe.LANE_FOR_NARROW,
        )
        expected.forEach { (key, value) ->
            assertWithMessage(key).that(value).isEqualTo(recipe.getValue(key).jsonPrimitive.doubleOrNull!!.toFloat())
        }
    }

    @Test
    fun `les trois largeurs libellees, et ce qui en depend, suivent les vecteurs`() {
        val recipe = vectors().getValue("recipe").jsonObject
        fun per(key: String): JsonObject = recipe.getValue(key).jsonObject
        MeeshyEdgeRailWidth.entries.forEach { width ->
            val key = width.name.lowercase()
            assertWithMessage("largeur $key").that(width.dp).isEqualTo(per("widths").number(key))
            assertWithMessage("marge $key").that(MeeshyEdgeRailsRecipe.padding(width)).isEqualTo(per("padding").number(key))
            assertWithMessage("ecart glyphe-mot $key").that(MeeshyEdgeRailsRecipe.glyphGap(width)).isEqualTo(per("glyphGap").number(key))
            assertWithMessage("mot $key").that(MeeshyEdgeRailsRecipe.wordSize(width)).isEqualTo(per("wordSize").number(key))
            assertWithMessage("lignes $key").that(MeeshyEdgeRailsRecipe.wordLines(width)).isEqualTo(per("wordLines").number(key).toInt())
        }
    }

    @Test
    fun `la cible tactile - 48 dp sur Android, par debord, jamais moins que le disque`() {
        val tapTarget = vectors().getValue("recipe").jsonObject.getValue("tapTarget").jsonObject
        assertThat(MeeshyEdgeRailsRecipe.tapTarget).isEqualTo(tapTarget.number("android"))
        assertThat(MeeshyEdgeRailsRecipe.tapTarget).isAtLeast(MeeshyEdgeRailsRecipe.rowHeight)
        assertThat(MeeshyEdgeRailsRecipe.tapTarget).isAtLeast(MeeshyEdgeRailsRecipe.discSide)
        assertThat(MeeshyEdgeRailsRecipe.rowHeight).isEqualTo(tapTarget.number("ios"))
    }

    @Test
    fun `les mesures sont des jetons du design system, pas des nombres propres`() {
        assertThat(MeeshyEdgeRailsRecipe.discSide).isEqualTo(MeeshyControlSize.tapTarget.value)
        assertThat(MeeshyEdgeRailsRecipe.compactSpacing).isEqualTo(MeeshySpacing.xsPlus.value)
        assertThat(MeeshyEdgeRailsRecipe.dividerInset).isEqualTo(MeeshySpacing.sm.value)
        assertThat(MeeshyEdgeRailsRecipe.rowHeight).isEqualTo(MeeshyControlSize.tapTarget.value)
        assertThat(MeeshyEdgeRailsRecipe.rowRadius).isEqualTo(MeeshyRadius.xlPlus.value)
        assertThat(MeeshyEdgeRailsRecipe.rowSpacing).isEqualTo(MeeshySpacing.xs.value)
        assertThat(MeeshyEdgeRailsRecipe.glyphSize).isEqualTo(MeeshyIconSize.xl.value)
        assertThat(MeeshyEdgeRailsRecipe.trailingInset).isEqualTo(MeeshySpacing.md.value)
        assertThat(MeeshyEdgeRailsRecipe.padding(MeeshyEdgeRailWidth.Regular)).isEqualTo(MeeshySpacing.smPlus.value)
        assertThat(MeeshyEdgeRailsRecipe.padding(MeeshyEdgeRailWidth.Narrow)).isEqualTo(MeeshySpacing.sm.value)
        assertThat(MeeshyEdgeRailsRecipe.wordSize(MeeshyEdgeRailWidth.Regular)).isEqualTo(MeeshyFontSize.body.value)
        assertThat(MeeshyEdgeRailsRecipe.wordSize(MeeshyEdgeRailWidth.Narrow)).isEqualTo(MeeshyFontSize.label.value)
        assertThat(MeeshyEdgeRailsRecipe.wordSize(MeeshyEdgeRailWidth.Tight)).isEqualTo(MeeshyFontSize.small.value)
        assertThat(MeeshyEdgeRailsRecipe.headerSize).isEqualTo(MeeshyFontSize.small.value)
        assertThat(MeeshyEdgeRailsRecipe.footMargin).isEqualTo(MeeshySpacing.xsPlus.value)
        assertThat(MeeshyEdgeRailsRecipe.footSpacing).isEqualTo(MeeshySpacing.xsPlus.value)
        assertThat(MeeshyEdgeRailsRecipe.defaultEdgeInset).isEqualTo(MeeshySpacing.smPlus.value)
        assertThat(MeeshyEdgeRailsRecipe.DISABLED_OPACITY).isEqualTo(MeeshyGlassButtonRecipe.DISABLED_OPACITY)
        assertThat(MeeshyEdgeRailsRecipe.LONG_PRESS_MILLIS).isEqualTo(MeeshyGlassButtonRecipe.LONG_PRESS_MILLIS)
    }

    // endregion

    // region Lois

    @Test
    fun `la longueur d'un rail court - n x 44 + (n - 1) x 6 + 10, et jamais plus`() {
        rows("compactLength").forEach { row ->
            assertWithMessage("$row")
                .that(MeeshyEdgeRailsRecipe.length(count = row.int("count"), dividers = row.int("dividers")))
                .isEqualTo(row.number("length"))
        }
    }

    @Test
    fun `la longueur d'un rail libelle - 46 + n x 44 + (n - 1) x 4 + pied`() {
        rows("labeledLength").forEach { row ->
            val measured = MeeshyEdgeRailsRecipe.labeledLength(
                count = row.int("count"), footCount = row.int("foot"), hasHeader = row.bool("header"),
            )
            assertWithMessage("$row").that(measured).isEqualTo(row.number("length"))
        }
    }

    @Test
    fun `la largeur est elue par le couloir - 210 des 250, 150 des 166, sinon 112`() {
        rows("labeledWidth").forEach { row ->
            assertWithMessage("$row").that(MeeshyEdgeRailsRecipe.labeledWidth(row.number("lane")).dp).isEqualTo(row.number("width"))
        }
    }

    @Test
    fun `la translation d'un rail range - vers SON bord, retournee en lecture de droite a gauche`() {
        rows("slideOffset").forEach { row ->
            val side = if (row.string("side") == "leading") MeeshyEdgeRailSide.Leading else MeeshyEdgeRailSide.Trailing
            val measured = MeeshyEdgeRailsRecipe.slideOffset(
                side = side, isRightToLeft = row.bool("rtl"), edgeInset = row.number("edge"), safeInset = row.number("safe"),
            )
            assertWithMessage("$row").that(measured).isEqualTo(row.number("offset"))
        }
    }

    @Test
    fun `la capacite - combien de boutons tiennent dans la hauteur donnee`() {
        rows("capacity").forEach { row ->
            assertWithMessage("$row")
                .that(MeeshyEdgeRailsRecipe.capacity(height = row.number("height"), labeled = row.bool("labeled")))
                .isEqualTo(row.int("fits"))
        }
    }

    @Test
    fun `une hauteur non finie ne tient aucun bouton`() {
        assertThat(MeeshyEdgeRailsRecipe.capacity(Float.NaN, labeled = false)).isEqualTo(0)
        assertThat(MeeshyEdgeRailsRecipe.capacity(-40f, labeled = true)).isEqualTo(0)
    }

    @Test
    fun `un rail defile seulement s'il depasse sa bande, d'un demi-dp pres`() {
        rows("scrolls").forEach { row ->
            assertWithMessage("$row")
                .that(MeeshyEdgeRailsRecipe.scrolls(length = row.number("length"), band = row.number("band")))
                .isEqualTo(row.bool("scrolls"))
        }
    }

    @Test
    fun `la visibilite - opacite, lecteur d'ecran, toucher`() {
        rows("visibility").forEach { row ->
            val visibility = when (row.string("visibility")) {
                "shown" -> MeeshyEdgeRailsVisibility.Shown
                "dimmed" -> MeeshyEdgeRailsVisibility.Dimmed
                else -> MeeshyEdgeRailsVisibility.Hidden
            }
            assertWithMessage("$row opacite").that(MeeshyEdgeRailsRecipe.opacity(visibility)).isEqualTo(row.number("opacity"))
            assertWithMessage("$row lecteur").that(MeeshyEdgeRailsRecipe.isReadByScreenReader(visibility)).isEqualTo(row.bool("readByScreenReader"))
            assertWithMessage("$row toucher").that(MeeshyEdgeRailsRecipe.servesTouch(visibility)).isEqualTo(row.bool("servesTouch"))
        }
    }

    @Test
    fun `passer de 210 a 150 change la mesure, pas la place - la largeur est seche`() {
        assertThat(MeeshyEdgeRailWidth.Regular.dp).isGreaterThan(MeeshyEdgeRailWidth.Narrow.dp)
        assertThat(MeeshyEdgeRailWidth.Narrow.dp).isGreaterThan(MeeshyEdgeRailWidth.Tight.dp)
    }

    @Test
    fun `reduire les animations - aucune translation, un fondu de 150 ms`() {
        val recipe = MeeshyEdgeRailsRecipe
        assertThat(recipe.travel(MeeshyEdgeRailSide.Leading, false, 10f, 0f, isAway = true, reduceMotion = true)).isEqualTo(0f)
        assertThat(recipe.travel(MeeshyEdgeRailSide.Leading, false, 10f, 0f, isAway = true, reduceMotion = false)).isEqualTo(-64f)
        assertThat(recipe.travel(MeeshyEdgeRailSide.Leading, false, 10f, 0f, isAway = false, reduceMotion = false)).isEqualTo(0f)
        assertThat(recipe.slideMillis(reduceMotion = true)).isEqualTo(MeeshyEdgeRailsRecipe.REDUCED_FADE_MILLIS)
        assertThat(recipe.slideMillis(reduceMotion = false)).isEqualTo(MeeshyEdgeRailsRecipe.SLIDE_MILLIS)
        assertThat(recipe.dimMillis(reduceMotion = true)).isEqualTo(MeeshyEdgeRailsRecipe.REDUCED_FADE_MILLIS)
        assertThat(recipe.dimMillis(reduceMotion = false)).isEqualTo(MeeshyEdgeRailsRecipe.DIM_MILLIS)
        assertThat(recipe.opacity(away = true)).isEqualTo(0f)
        assertThat(recipe.opacity(away = false)).isEqualTo(1f)
    }

    // endregion

    // region Contenu d'un rail

    @Test
    fun `un rail sans entree n'existe pas, ni un rail fait seulement de filets`() {
        assertThat(spec(emptyList()).isRenderable).isFalse()
        assertThat(spec(listOf(MeeshyEdgeRailEntry.Divider, MeeshyEdgeRailEntry.Divider)).isRenderable).isFalse()
        assertThat(spec(listOf(entry("a"))).isRenderable).isTrue()
        assertThat(spec(listOf(MeeshyEdgeRailEntry.Custom("paste"))).isRenderable).isTrue()
    }

    @Test
    fun `pas de filet en tete, en queue ni double`() {
        val a = entry("a")
        val b = entry("b")
        val divider = MeeshyEdgeRailEntry.Divider
        assertThat(spec(listOf(divider, a, divider, divider, b, divider)).cleanedEntries).containsExactly(a, divider, b).inOrder()
        assertThat(spec(listOf(a, b)).cleanedEntries).containsExactly(a, b).inOrder()
    }

    @Test
    fun `les boutons d'un rail comptent les rangees et les emplacements, pas les filets`() {
        val spec = spec(listOf(entry("a"), MeeshyEdgeRailEntry.Divider, MeeshyEdgeRailEntry.Custom("paste"), entry("b")))
        assertThat(spec.buttonCount).isEqualTo(3)
        assertThat(spec.dividerCount).isEqualTo(1)
    }

    @Test
    fun `ce que l'hote veut vu d'un rail court - rien s'il le range ou s'il est vide, sinon le rail nettoye`() {
        val a = entry("a")
        val spec = spec(listOf(MeeshyEdgeRailEntry.Divider, a))
        assertThat(MeeshyEdgeRailSpec.wanted(spec, MeeshyEdgeRailsVisibility.Hidden)).isNull()
        assertThat(MeeshyEdgeRailSpec.wanted(null, MeeshyEdgeRailsVisibility.Shown)).isNull()
        assertThat(MeeshyEdgeRailSpec.wanted(spec(listOf(MeeshyEdgeRailEntry.Divider)), MeeshyEdgeRailsVisibility.Shown)).isNull()
        assertThat(MeeshyEdgeRailSpec.wanted(spec, MeeshyEdgeRailsVisibility.Shown)?.entries).containsExactly(a)
        assertThat(MeeshyEdgeRailSpec.wanted(spec, MeeshyEdgeRailsVisibility.Dimmed)?.entries).containsExactly(a)
    }

    @Test
    fun `une rangee se nomme par icon, comme sur le web`() {
        val item = MeeshyEdgeRailItem(id = "text", label = "Ajouter un texte", icon = ICON, title = "Texte", isEnabled = false)
        assertThat(item.glyph).isEqualTo(MeeshyEdgeRailGlyph.Icon(ICON))
        assertThat(item.displayTitle).isEqualTo("Texte")
        assertThat(item.isEnabled).isFalse()
    }

    @Test
    fun `pas de pied sans bouton - un pied vide ne laisse ni filet ni marge`() {
        assertThat(spec(listOf(entry("a"))).hasFoot).isFalse()
        assertThat(spec(listOf(entry("a")), foot = listOf(item("undo"))).hasFoot).isTrue()
        assertThat(MeeshyEdgeRailsRecipe.footLength(0)).isEqualTo(0f)
    }

    @Test
    fun `le mot affiche est title, a defaut label - label doit contenir title`() {
        assertThat(item("a", label = "Ajouter un texte").displayTitle).isEqualTo("Ajouter un texte")
        assertThat(item("a", label = "Ajouter un texte", title = "Texte").displayTitle).isEqualTo("Texte")
        assertThat(item("a", label = "Ajouter un texte", title = "Texte").labelCoversTitle).isTrue()
        assertThat(item("a", label = "Ajouter", title = "Texte").labelCoversTitle).isFalse()
        assertThat(item("a", label = "Ajouter").labelCoversTitle).isTrue()
    }

    @Test
    fun `allumee par isOn ou par l'activation de K02 - la rangee dit selectionne dans les deux cas`() {
        assertThat(item("a").effectiveActivation).isEqualTo(MeeshyGlassButtonActivation.None)
        assertThat(item("a", isOn = true).effectiveActivation).isEqualTo(MeeshyGlassButtonActivation.Selected(true))
        assertThat(item("a", activation = MeeshyGlassButtonActivation.Toggle(true)).effectiveActivation)
            .isEqualTo(MeeshyGlassButtonActivation.Toggle(true))
        assertThat(item("a", activation = MeeshyGlassButtonActivation.Toggle(true)).isLit).isTrue()
        assertThat(item("a", activation = MeeshyGlassButtonActivation.Toggle(false)).isLit).isFalse()
    }

    @Test
    fun `le role destructif prend la tenue destructive du disque, sauf allume`() {
        assertThat(item("a").discKind).isEqualTo(MeeshyGlassButtonKind.Normal)
        assertThat(item("a", role = MeeshyEdgeRailRole.Destructive).discKind).isEqualTo(MeeshyGlassButtonKind.Destructive)
        assertThat(item("a", isOn = true).discKind).isEqualTo(MeeshyGlassButtonKind.Active)
        assertThat(item("a", isOn = true, role = MeeshyEdgeRailRole.Destructive).discKind).isEqualTo(MeeshyGlassButtonKind.Active)
    }

    @Test
    fun `la pastille porte deja n'existe jamais sans valeur pour la dire`() {
        assertThat(item("a", showsCarriedDot = true).showsDot).isFalse()
        assertThat(item("a", showsCarriedDot = true, value = "2").showsDot).isTrue()
        assertThat(item("a", value = "2").showsDot).isFalse()
    }

    // endregion

    // region Presence

    @Test
    fun `monte a la demande - entrant, puis a sa place une image plus tard`() {
        val absent = MeeshyEdgeRailsPresence<Int>()
        assertThat(absent.isMounted).isFalse()
        val entering = absent.wants(1)
        assertThat(entering.phase).isEqualTo(MeeshyEdgeRailsPresence.Phase.Entering)
        assertThat(entering.isMounted).isTrue()
        assertThat(entering.isAway).isTrue()
        val present = entering.settled()
        assertThat(present.phase).isEqualTo(MeeshyEdgeRailsPresence.Phase.Present)
        assertThat(present.isAway).isFalse()
    }

    @Test
    fun `range - le rail repart, garde sa derniere liste, et ne se demonte qu'apres la sortie`() {
        val leaving = MeeshyEdgeRailsPresence<Int>().wants(7).settled().wants(null)
        assertThat(leaving.phase).isEqualTo(MeeshyEdgeRailsPresence.Phase.Leaving)
        assertThat(leaving.content).isEqualTo(7)
        assertThat(leaving.isMounted).isTrue()
        assertThat(leaving.isAway).isTrue()
        val gone = leaving.exited()
        assertThat(gone.phase).isEqualTo(MeeshyEdgeRailsPresence.Phase.Absent)
        assertThat(gone.content).isNull()
        assertThat(gone.isMounted).isFalse()
    }

    @Test
    fun `un rail qui repart repond au toucher jusqu'au bout`() {
        val leaving = MeeshyEdgeRailsPresence<Int>().wants(1).settled().wants(null)
        assertThat(leaving.acceptsTouch).isTrue()
        assertThat(leaving.exited().acceptsTouch).isFalse()
    }

    @Test
    fun `demande de nouveau pendant la sortie - le rail revient sans se demonter`() {
        val back = MeeshyEdgeRailsPresence<Int>().wants(1).settled().wants(null).wants(2)
        assertThat(back.phase).isEqualTo(MeeshyEdgeRailsPresence.Phase.Present)
        assertThat(back.content).isEqualTo(2)
        assertThat(back.isAway).isFalse()
    }

    @Test
    fun `une nouvelle liste pendant la presence remplace l'ancienne sans rejouer l'entree`() {
        val replaced = MeeshyEdgeRailsPresence<Int>().wants(1).settled().wants(5)
        assertThat(replaced.phase).isEqualTo(MeeshyEdgeRailsPresence.Phase.Present)
        assertThat(replaced.content).isEqualTo(5)
    }

    @Test
    fun `rien a ranger, rien a entrer - les appels redondants ne changent rien`() {
        val idle = MeeshyEdgeRailsPresence<Int>().wants(null).exited().settled()
        assertThat(idle).isEqualTo(MeeshyEdgeRailsPresence<Int>())
        assertThat(idle.wants(1).wants(1).phase).isEqualTo(MeeshyEdgeRailsPresence.Phase.Entering)
    }

    // endregion

    // region Activation

    @Test
    fun `un toucher - UN impact leger, puis l'action, desactive, rien`() {
        val events = mutableListOf<String>()
        val served = MeeshyEdgeRailsTrigger.tap(true, { events += "haptic:$it" }, { events += "action" })
        assertThat(served).isTrue()
        assertThat(events).containsExactly("haptic:Light", "action").inOrder()
        events.clear()
        val refused = MeeshyEdgeRailsTrigger.tap(false, { events += "haptic:$it" }, { events += "action" })
        assertThat(refused).isFalse()
        assertThat(events).isEmpty()
    }

    @Test
    fun `un appui long - UN impact moyen, puis onLongPress, desactive, rien`() {
        val events = mutableListOf<String>()
        val served = MeeshyEdgeRailsTrigger.longPress(true, { events += "haptic:$it" }, { events += "long" })
        assertThat(served).isTrue()
        assertThat(events).containsExactly("haptic:Medium", "long").inOrder()
        events.clear()
        val refused = MeeshyEdgeRailsTrigger.longPress(false, { events += "haptic:$it" }, { events += "long" })
        assertThat(refused).isFalse()
        assertThat(events).isEmpty()
    }

    // endregion

    // region Lecteur d'ecran

    @Test
    fun `le nom accessible d'une rangee est label, sa valeur s'ajoute, la pastille se tait`() {
        val item = item("a", label = "Ajouter un texte", title = "Texte", value = "2")
        assertThat(item.accessibilityName).isEqualTo("Ajouter un texte")
        assertThat(item.accessibilityValue).isEqualTo("2")
        assertThat(item("a").accessibilityValue).isNull()
    }

    @Test
    fun `l'ordre de lecture - le rail de debut puis celui de fin, dans un rail, en-tete, entrees, pied`() {
        assertThat(MeeshyEdgeRailSide.entries).containsExactly(MeeshyEdgeRailSide.Leading, MeeshyEdgeRailSide.Trailing).inOrder()
        val spec = spec(listOf(entry("a"), entry("b")), foot = listOf(item("undo")), header = "Sélection")
        assertThat(spec.readingOrder).containsExactly("header", "a", "b", "undo").inOrder()
        assertThat(spec(listOf(entry("a"))).readingOrder).containsExactly("a")
    }

    // endregion

    // region Contraste

    @Test
    fun `le contraste du mot, de l'en-tete, de Retirer et de la rangee allumee tient 4,5 a 1 sur le plateau`() {
        val plateau = MeeshyPalette.Indigo950
        val white = MeeshyMediaChromeColors.OnMedia
        val word = MeeshyKitColor.contrast(white, plateau)
        val header = MeeshyKitColor.contrast(MeeshyKitColor.mixed(plateau, white, MeeshyEdgeRailsRecipe.HEADER_OPACITY), plateau)
        val remove = MeeshyKitColor.contrast(MeeshyPalette.ErrorSoft, plateau)
        val litFill = MeeshyKitColor.mixed(plateau, white, MeeshyGlassButtonRecipe.REST_FILL_OPACITY)
        val lit = MeeshyKitColor.contrast(MeeshyPalette.Indigo950, litFill)
        assertThat(word).isAtLeast(MIN_CONTRAST)
        assertThat(header).isAtLeast(MIN_CONTRAST)
        assertThat(remove).isAtLeast(MIN_CONTRAST)
        assertThat(lit).isAtLeast(MIN_CONTRAST)
    }

    // endregion

    // region Gardes de source

    @Test
    fun `aucun verre dessine ni chaine traduite dans les fichiers de K12`() {
        val files = sources()
        assertThat(files.size).isAtLeast(4)
        val forbidden = listOf(
            "RenderEffect", ".blur(", "stringResource", "R.string", "Color(0x", "Color.White", "Color.Black",
            "LiquidGlassRecipe", "MeeshyGlassRecipe", "RoundedCornerShape(2", "RoundedCornerShape(1",
        )
        files.forEach { (name, code) ->
            forbidden.forEach { assertWithMessage("$name contient « $it »").that(code.contains(it)).isFalse() }
        }
    }

    @Test
    fun `aucun jumeau ni ecran touche - le kit ne nomme ni les appels ni le composer`() {
        val forbidden = listOf("CallAction", "CallRails", "CallControls", "Composer", "MeeshyConversation", "feature.")
        sources().forEach { (name, code) ->
            forbidden.forEach { assertWithMessage("$name nomme « $it »").that(code.contains(it)).isFalse() }
        }
    }

    // endregion

    // region Aides

    private fun item(
        id: String,
        label: String = "Rangée",
        title: String? = null,
        isOn: Boolean = false,
        role: MeeshyEdgeRailRole = MeeshyEdgeRailRole.Normal,
        activation: MeeshyGlassButtonActivation = MeeshyGlassButtonActivation.None,
        value: String? = null,
        showsCarriedDot: Boolean = false,
    ): MeeshyEdgeRailItem = MeeshyEdgeRailItem(
        id = id, label = label, glyph = MeeshyEdgeRailGlyph.Icon(ICON), title = title, isOn = isOn, role = role,
        activation = activation, value = value, showsCarriedDot = showsCarriedDot,
    )

    private fun entry(id: String): MeeshyEdgeRailEntry = MeeshyEdgeRailEntry.Item(item(id))

    private fun spec(
        entries: List<MeeshyEdgeRailEntry>,
        foot: List<MeeshyEdgeRailItem> = emptyList(),
        header: String? = null,
    ): MeeshyEdgeRailSpec = MeeshyEdgeRailSpec(name = "Rail", entries = entries, header = header, foot = foot)

    private fun sources(): Map<String, String> {
        val folder = File(repositoryRoot(), KIT)
        val names = folder.list().orEmpty().filter { it.startsWith("MeeshyEdgeRail") && it.endsWith(".kt") }.sorted()
        return names.associateWith { name ->
            File(folder, name).readLines()
                .filterNot { line -> line.trim().let { it.startsWith("//") || it.startsWith("*") || it.startsWith("/*") } }
                .joinToString("\n")
        }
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

    private fun JsonObject.bool(name: String): Boolean = getValue(name).jsonPrimitive.booleanOrNull!!

    private fun JsonObject.number(name: String): Float = getValue(name).jsonPrimitive.doubleOrNull!!.toFloat()

    private fun JsonObject.int(name: String): Int = number(name).toInt()

    // endregion

    private companion object {
        const val VECTORS = "docs/product/kit/K12-MeeshyEdgeRails.vectors.json"
        const val KIT = "apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit"
        const val MIN_CONTRAST = 4.5
        val ICON: ImageVector = MeeshyIcons.Photo
    }
}
