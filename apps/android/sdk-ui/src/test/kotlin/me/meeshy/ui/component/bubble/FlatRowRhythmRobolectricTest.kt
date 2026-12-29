package me.meeshy.ui.component.bubble

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.DpRect
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.reading.focal.FocalRowDensity
import me.meeshy.sdk.model.reading.focal.FocalRowRhythm
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #25144, la rangée plate sur Compose : le rythme vertical lit la densité du fil (Script dense 2 · 4 · 2, Focal aéré
 * 3 · 8 · 3), la marge basse reste entière sous une ligne de drapeaux (comme sur iOS), et mes messages portent un
 * liseré à l'accent de la conversation. Chaque témoin compare des rangées montées dans le MÊME fil : seule la cote en
 * jeu varie, aucune dimension interne (texte, avatar, cible tactile) n'entre dans l'attendu.
 *
 * Le moteur de test tourne à 1 dp = 1 px : les cotes entières sont exactes, le liseré de 2,5 dp tombe sur 2 ou 3 px.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FlatRowRhythmRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private class Probe(
        val tag: String,
        val content: BubbleContent,
        val density: FocalRowDensity = FocalRowDensity.SCRIPT,
        val callbacks: BubbleCallbacks = BubbleCallbacks.None,
    )

    /** Une rangée par sonde, empilées dans un fil : leurs bords se touchent, rien ne les sépare que leurs propres cotes. */
    private fun show(vararg probes: Probe) {
        compose.setContent {
            MeeshyTheme {
                Column {
                    probes.forEach { probe ->
                        CompositionLocalProvider(LocalFlatRowDensity provides probe.density) {
                            Box(Modifier.testTag(probe.tag)) {
                                FocalFlatRow(content = probe.content, accentColor = Color.Blue, callbacks = probe.callbacks)
                            }
                        }
                    }
                }
            }
        }
    }

    private fun content(
        tag: String,
        isOutgoing: Boolean = false,
        isFirstInGroup: Boolean = false,
        headsGroupIdentity: Boolean = false,
        isSystem: Boolean = false,
        translation: TranslationAction = TranslationAction.None,
        text: String = "texte $tag",
    ) = BubbleContent(
        messageId = tag,
        text = text,
        isOutgoing = isOutgoing,
        isTranslated = false,
        originalText = null,
        senderName = "Mégane",
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = "2026-10-01T07:48:00Z",
        isFirstInGroup = isFirstInGroup,
        isLastInGroup = true,
        headsGroupIdentity = headsGroupIdentity,
        bearsGroupTranslation = true,
        translation = translation,
        isSystem = isSystem,
    )

    private val inFrench = TranslationAction.Translate("fr", TranslationAction.State.READY)
    private val verb = "See in French"
    private val withGroupLanguage = BubbleCallbacks(onShowGroupLanguage = {})

    private fun row(tag: String): DpRect = compose.onNodeWithTag(tag).getUnclippedBoundsInRoot()

    private fun text(tag: String): DpRect = compose.onNodeWithText("texte $tag", useUnmergedTree = true).getUnclippedBoundsInRoot()

    private fun inside(tag: String, matcher: SemanticsMatcher) =
        compose.onNode(matcher and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true)

    private fun stripe(tag: String) = inside(tag, hasTestTag(FLAT_ROW_OWN_STRIPE_TAG))

    private fun <T> assertStripeLacks(key: SemanticsPropertyKey<T>) {
        compose.onNode(hasTestTag(FLAT_ROW_OWN_STRIPE_TAG) and SemanticsMatcher.keyIsDefined(key), useUnmergedTree = true)
            .assertDoesNotExist()
    }

    // --- Le rythme suit la densité du fil ---

    @Test
    fun `la marge basse d une rangee sans ligne de drapeaux est de 2 dp en Script et de 3 dp en Focal`() {
        show(
            Probe("script", content("script"), FocalRowDensity.SCRIPT),
            Probe("focal", content("focal"), FocalRowDensity.FOCAL),
        )
        val script = row("script").bottom - text("script").bottom
        val focal = row("focal").bottom - text("focal").bottom
        assertThat(script.value).isWithin(0.5f).of(FocalRowRhythm.script.paddingVertical.toFloat())
        assertThat(focal.value).isWithin(0.5f).of(FocalRowRhythm.focal.paddingVertical.toFloat())
    }

    @Test
    fun `la tete de suite prend 4 dp d air en Script et 8 dp en Focal au dessus de sa rangee`() {
        show(
            Probe("headScript", content("headScript", isFirstInGroup = true), FocalRowDensity.SCRIPT),
            Probe("followScript", content("followScript"), FocalRowDensity.SCRIPT),
            Probe("headFocal", content("headFocal", isFirstInGroup = true), FocalRowDensity.FOCAL),
            Probe("followFocal", content("followFocal"), FocalRowDensity.FOCAL),
        )
        val scriptAir = (text("headScript").top - row("headScript").top) - (text("followScript").top - row("followScript").top)
        val focalAir = (text("headFocal").top - row("headFocal").top) - (text("followFocal").top - row("followFocal").top)
        assertThat(scriptAir.value).isWithin(0.5f).of(FocalRowRhythm.script.groupTopPadding.toFloat())
        assertThat(focalAir.value).isWithin(0.5f).of(FocalRowRhythm.focal.groupTopPadding.toFloat())
    }

    @Test
    fun `l ecart entre l identite et le contenu suit la densite`() {
        show(
            Probe("script", content("script", isFirstInGroup = true, headsGroupIdentity = true), FocalRowDensity.SCRIPT),
            Probe("focal", content("focal", isFirstInGroup = true, headsGroupIdentity = true), FocalRowDensity.FOCAL),
        )
        val scriptGap = text("script").top - inside("script", hasText("Mégane")).getUnclippedBoundsInRoot().bottom
        val focalGap = text("focal").top - inside("focal", hasText("Mégane")).getUnclippedBoundsInRoot().bottom
        val expected = FocalRowRhythm.focal.paddingVertical - FocalRowRhythm.script.paddingVertical
        assertThat((focalGap - scriptGap).value).isWithin(0.5f).of(expected.toFloat())
    }

    // --- La ligne de drapeaux ne mange pas la marge basse : elle reste celle de la densité (iOS, #26618) ---

    @Test
    fun `une rangee fermee par sa ligne de drapeaux garde sa marge basse entiere, 1 dp de plus en Focal qu en Script`() {
        show(
            Probe("script", content("script", translation = inFrench), FocalRowDensity.SCRIPT, withGroupLanguage),
            Probe("focal", content("focal", translation = inFrench), FocalRowDensity.FOCAL, withGroupLanguage),
        )
        inside("script", hasContentDescription(verb)).assertExists()
        inside("focal", hasContentDescription(verb)).assertExists()
        val scriptBelow = row("script").bottom - inside("script", hasContentDescription(verb)).getUnclippedBoundsInRoot().bottom
        val focalBelow = row("focal").bottom - inside("focal", hasContentDescription(verb)).getUnclippedBoundsInRoot().bottom
        val expected = FocalRowRhythm.focal.paddingVertical - FocalRowRhythm.script.paddingVertical
        assertThat((focalBelow - scriptBelow).value).isWithin(0.5f).of(expected.toFloat())
    }

    @Test
    fun `la ligne de drapeaux se monte sous le texte de sa rangee, la ou une rangee nue n a que sa marge`() {
        show(
            Probe("closed", content("closed", translation = inFrench), FocalRowDensity.FOCAL, withGroupLanguage),
            Probe("open", content("open"), FocalRowDensity.FOCAL),
        )
        val closedGapUnderText = row("closed").bottom - text("closed").bottom
        val openGapUnderText = row("open").bottom - text("open").bottom
        assertThat(closedGapUnderText.value).isGreaterThan(openGapUnderText.value)
        assertThat(openGapUnderText.value).isWithin(0.5f).of(FocalRowRhythm.focal.paddingVertical.toFloat())
    }

    // --- Le liseré de mes messages ---

    @Test
    fun `mes messages portent le lisere, ceux des autres et les avis non`() {
        show(
            Probe("mine", content("mine", isOutgoing = true)),
            Probe("theirs", content("theirs", isOutgoing = false)),
            Probe("notice", content("notice", isOutgoing = true, isSystem = true, text = "Vous avez ajouté Awa")),
        )
        stripe("mine").assertExists()
        stripe("theirs").assertDoesNotExist()
        stripe("notice").assertDoesNotExist()
        assertThat((row("notice").bottom - row("notice").top).value).isGreaterThan(0f)
    }

    @Test
    fun `en Script le lisere fait 2,5 dp au bord d attaque et couvre la rangee hors les 4 dp de tete de suite`() {
        assertStripeGeometry(FocalRowDensity.SCRIPT)
    }

    @Test
    fun `en Focal le lisere fait 2,5 dp au bord d attaque et couvre la rangee hors les 8 dp de tete de suite`() {
        assertStripeGeometry(FocalRowDensity.FOCAL)
    }

    private fun assertStripeGeometry(density: FocalRowDensity) {
        show(
            Probe("head", content("head", isOutgoing = true, isFirstInGroup = true, headsGroupIdentity = true), density),
            Probe("follow", content("follow", isOutgoing = true), density),
            Probe("next", content("next", isOutgoing = true, isFirstInGroup = true, headsGroupIdentity = true), density),
        )
        val headRow = row("head")
        val headBar = stripe("head").getUnclippedBoundsInRoot()
        val followRow = row("follow")
        val followBar = stripe("follow").getUnclippedBoundsInRoot()
        val nextBar = stripe("next").getUnclippedBoundsInRoot()
        val groupTop = FocalRowRhythm.of(density).groupTopPadding.toFloat()

        assertThat((headBar.right - headBar.left).value).isWithin(0.6f).of(2.5f)
        assertThat(headBar.left.value).isWithin(0.5f).of(headRow.left.value)

        // La tête : le liseré commence sous l'air de tête de suite, et va jusqu'au bas de la rangée.
        assertThat((headBar.top - headRow.top).value).isWithin(0.5f).of(groupTop)
        assertThat(headBar.bottom.value).isWithin(0.5f).of(headRow.bottom.value)

        // Une suite : il couvre toute la rangée, marges verticales comprises, et prolonge celui de la rangée du dessus.
        assertThat(followBar.top.value).isWithin(0.5f).of(followRow.top.value)
        assertThat(followBar.bottom.value).isWithin(0.5f).of(followRow.bottom.value)
        assertThat(followBar.top.value).isWithin(0.5f).of(headBar.bottom.value)

        // Entre deux suites il s'arrête : l'air de tête de suite le sépare du liseré de la suivante.
        assertThat((nextBar.top - followBar.bottom).value).isWithin(0.5f).of(groupTop)
    }

    @Test
    fun `le lisere est decoratif, il n a ni mot pour la voix ni geste`() {
        show(Probe("mine", content("mine", isOutgoing = true)))
        stripe("mine").assertExists()
        assertStripeLacks(SemanticsProperties.ContentDescription)
        assertStripeLacks(SemanticsProperties.Text)
        assertStripeLacks(SemanticsProperties.Role)
        assertStripeLacks(SemanticsProperties.StateDescription)
        assertStripeLacks(SemanticsActions.OnClick)
        assertStripeLacks(SemanticsActions.OnLongClick)
    }

    @Test
    fun `une rangee de mes messages n a qu un seul lisere`() {
        show(Probe("mine", content("mine", isOutgoing = true, isFirstInGroup = true, headsGroupIdentity = true)))
        compose.onAllNodes(hasTestTag(FLAT_ROW_OWN_STRIPE_TAG), useUnmergedTree = true).assertCountEquals(1)
    }
}
