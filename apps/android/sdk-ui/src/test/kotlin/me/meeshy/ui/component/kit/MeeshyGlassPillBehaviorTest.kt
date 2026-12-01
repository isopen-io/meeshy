package me.meeshy.ui.component.kit

import androidx.activity.ComponentActivity
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Sous horloge suspendue, un état posé n'est vu qu'une fois la boucle principale vidée : chaque changement de présence est
 * suivi de `waitForIdle()` AVANT d'avancer l'horloge.
 *
 * Les emplacements de l'échantillon sont des fonctions de FICHIER, pas des membres de la classe : une lambda composable qui
 * ne capture rien n'est jamais recréée, donc la rangée ne se recompose pas quand l'hôte se recompose (c'est ce que le
 * témoin de recomposition mesure).
 */
@Composable
private fun Buttons(names: List<String>, size: MeeshyGlassButtonSize) {
    names.forEach { name -> MeeshyGlassButton(icon = MeeshyIcons.Photo, label = name, onClick = {}, size = size) }
}

@Composable
private fun Primary(title: String = "Publier") {
    Text(text = title, modifier = Modifier.width(PRIMARY_WIDTH.dp))
}

private const val PRIMARY_WIDTH = 120

private object RowCounter {
    var compositions = 0
}

/**
 * K10 — la pilule de verre rendue : ce que le lecteur d'écran lit, la taille que la loi d'ajustement fait retenir aux
 * boutons, la largeur, le retrait (grâce du fondu, rappel d'un toucher), et ce que la pilule ne recompose pas. Miroir des
 * témoins de comportement de `MeeshyGlassPillTests` (iOS). Les lois pures vivent dans `MeeshyGlassPillTest`.
 *
 * L'écran de test fait 1000 dp à 1 px par dp : les largeurs de la planche (390, 820) tiennent. La pilule déborde de 8 dp invisibles (le toucher de bord) : la place du verre est la largeur donnée moins 16.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w1000dp-h800dp-mdpi")
class MeeshyGlassPillBehaviorTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    /** L'horloge monotone du retrait suit l'horloge VIRTUELLE du témoin : la grâce du fondu se rejoue à l'identique. */
    private val monotoneNanos: () -> Long = { compose.mainClock.currentTime * NANOS_PER_MILLI }

    private val tools = listOf("Photo", "Texte", "Son", "Sticker", "Plus")

    private fun show(
        place: Int = PLACE,
        direction: LayoutDirection = LayoutDirection.Ltr,
        reduceMotion: Boolean = false,
        content: @Composable () -> Unit,
    ) {
        compose.mainClock.autoAdvance = true
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(
                    LocalLayoutDirection provides direction,
                    LocalReduceMotion provides reduceMotion,
                    LocalMeeshyGlassPillClock provides monotoneNanos,
                ) {
                    Box(Modifier.width((place + 2 * OVERFLOW).dp).testTag(HOST), contentAlignment = Alignment.BottomCenter) { content() }
                }
            }
        }
        compose.waitForIdle()
    }

    // region Le nom, le role et l'ordre

    @Test
    fun `la pilule est un groupe de parcours nomme, et chaque bouton garde son nom`() {
        show { MeeshyGlassPill(label = "Pilule du composer", primary = { Primary() }) { Buttons(tools, it) } }

        compose.onNode(hasContentDescription("Pilule du composer"))
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.IsTraversalGroup, true))
            .assertIsDisplayed()
        tools.forEach { compose.onNodeWithContentDescription(it).assertIsDisplayed() }
    }

    @Test
    fun `ordre de lecture - le dessus, la rangee du debut a la fin, l'action principale en dernier`() {
        show(place = WIDE_PLACE) {
            MeeshyGlassPill(
                label = "Options",
                above = { Text("Dessus") },
                primary = { Primary("Fin") },
            ) { Buttons(listOf("Un", "Deux"), it) }
        }

        compose.onNode(hasText("Dessus")).assertIsDisplayed()
        val aboveTop = compose.onNode(hasText("Dessus")).getBoundsInRoot().top
        val first = compose.onNodeWithContentDescription("Un").getBoundsInRoot()
        val second = compose.onNodeWithContentDescription("Deux").getBoundsInRoot()
        val last = compose.onNode(hasText("Fin")).getBoundsInRoot()
        assertThat(aboveTop).isLessThan(first.top)
        assertThat(first.left).isLessThan(second.left)
        assertThat(second.left).isLessThan(last.left)
    }

    @Test
    fun `RTL - la rangee se retourne, l'action principale reste a la fin`() {
        show(direction = LayoutDirection.Rtl) {
            MeeshyGlassPill(label = "Pilule", primary = { Primary("Fin") }) { Buttons(listOf("Un", "Deux"), it) }
        }

        val first = compose.onNodeWithContentDescription("Un").getBoundsInRoot()
        val second = compose.onNodeWithContentDescription("Deux").getBoundsInRoot()
        val last = compose.onNode(hasText("Fin")).getBoundsInRoot()
        assertThat(first.left).isGreaterThan(second.left)
        assertThat(second.left).isGreaterThan(last.left)
    }

    // endregion

    // region La loi 13

    @Test
    fun `sans bouton, sans action principale ni dessus, la pilule ne rend rien`() {
        show { MeeshyGlassPill(label = "Vide") }

        compose.onNodeWithContentDescription("Vide").assertDoesNotExist()
    }

    @Test
    fun `une rangee sans element et sans action principale ne porte rien - ni bande, ni nom lu, ni debord qui prend le toucher`() {
        show { MeeshyGlassPill(label = "Rangee vide") { } }

        compose.onNodeWithContentDescription("Rangee vide").assertDoesNotExist()
        compose.onNodeWithTag(HOST).assertHeightIsEqualTo(0.dp)
    }

    // endregion

    // region Le debord

    @Test
    fun `un toucher a moins de 8 du bord reste a la pilule et ne traverse pas vers la scene - plus loin, la scene le recoit`() {
        var sceneTouches = 0
        var density = Density(1f)
        compose.mainClock.autoAdvance = true
        compose.setContent {
            density = LocalDensity.current
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.width((PLACE + 2 * OVERFLOW).dp).testTag(HOST), contentAlignment = Alignment.BottomCenter) {
                    Box(Modifier.matchParentSize().clickable { sceneTouches++ })
                    MeeshyGlassPill(label = "Pilule") { Buttons(listOf("Un", "Deux", "Trois"), it) }
                }
            }
        }
        compose.waitForIdle()
        val pill = compose.onNodeWithContentDescription("Pilule").getBoundsInRoot()
        val middle = with(density) { ((pill.top + pill.bottom) / 2).toPx() }
        val inRing = Offset(with(density) { (pill.left + (OVERFLOW / 2).dp).toPx() }, middle)
        val outside = Offset(with(density) { (pill.left - (OVERFLOW / 2).dp).toPx() }, middle)
        val host = compose.onNodeWithTag(HOST)

        host.performTouchInput { click(inRing) }
        assertThat(sceneTouches).isEqualTo(0)

        host.performTouchInput { click(outside) }
        assertThat(sceneTouches).isEqualTo(1)
    }

    // endregion

    // region La loi d'ajustement

    @Test
    fun `sept outils - 44 dans la place d'un 390, 40 dans celle d'un 360`() {
        val seven = List(7) { "Outil $it" }
        show(place = 366) { MeeshyGlassPill(label = "Outils") { Buttons(seven, it) } }
        seven.forEach { compose.onNodeWithContentDescription(it).assertHeightIsEqualTo(44.dp) }
    }

    @Test
    fun `sept outils a 360 - 40, sans defiler`() {
        val seven = List(7) { "Outil $it" }
        show(place = 336) { MeeshyGlassPill(label = "Outils") { Buttons(seven, it) } }
        seven.forEach { compose.onNodeWithContentDescription(it).assertHeightIsEqualTo(40.dp).assertIsDisplayed() }
    }

    @Test
    fun `trois outils - 48 des que la place le permet`() {
        show { MeeshyGlassPill(label = "Outils") { Buttons(listOf("Un", "Deux", "Trois"), it) } }

        listOf("Un", "Deux", "Trois").forEach { compose.onNodeWithContentDescription(it).assertHeightIsEqualTo(48.dp) }
    }

    @Test
    fun `plus de boutons que de place en 40 - la rangee defile et l'action principale reste visible`() {
        val many = List(8) { "Outil $it" }
        show(place = 296) { MeeshyGlassPill(label = "Outils", primary = { Primary("Fin") }) { Buttons(many, it) } }

        compose.onNode(hasText("Fin")).assertIsDisplayed()
        compose.onNodeWithContentDescription("Outil 0").assertHeightIsEqualTo(40.dp)
    }

    // endregion

    // region La largeur

    @Test
    fun `hug - le verre suit son contenu, sous la place`() {
        show { MeeshyGlassPill(label = "Pilule") { Buttons(listOf("Un", "Deux", "Trois"), it) } }

        val required = MeeshyGlassPillFit.requiredWidth(3, 48f, null)
        compose.onNodeWithContentDescription("Pilule").assertWidthIsEqualTo((required + 2 * OVERFLOW).dp)
    }

    @Test
    fun `spread - repartie a largeur egale sous son plafond de 440`() {
        show(place = WIDE_PLACE) {
            MeeshyGlassPill(label = "Appel", layout = MeeshyGlassPillLayout.Spread()) { Buttons(listOf("Un", "Deux", "Trois"), it) }
        }

        compose.onNodeWithContentDescription("Appel").assertWidthIsEqualTo((MeeshyGlassPillRecipe.SPREAD_MAX_WIDTH + 2 * OVERFLOW).dp)
        val one = compose.onNodeWithContentDescription("Un").getBoundsInRoot()
        val two = compose.onNodeWithContentDescription("Deux").getBoundsInRoot()
        val three = compose.onNodeWithContentDescription("Trois").getBoundsInRoot()
        assertThat((two.left - one.right).value).isWithin(1f).of((three.left - two.right).value)
    }

    @Test
    fun `un dessus passe la largeur au plafond de 560`() {
        show(place = WIDE_PLACE) {
            MeeshyGlassPill(label = "Etendue", above = { Text("Dessus") }) { Buttons(listOf("Un"), it) }
        }

        compose.onNodeWithContentDescription("Etendue").assertWidthIsEqualTo((MeeshyGlassPillRecipe.EXPANDED_MAX_WIDTH + 2 * OVERFLOW).dp)
    }

    @Test
    fun `sans rangee - le dessus reste et la rangee se retire, le verre se resserre`() {
        var presence by mutableStateOf(MeeshyGlassPillPresence.Shown)
        show(place = WIDE_PLACE) {
            MeeshyGlassPill(label = "Etendue", presence = presence, above = { Text("Dessus") }) { Buttons(listOf("Un"), it) }
        }
        val full = compose.onNodeWithContentDescription("Etendue").getBoundsInRoot().height

        compose.runOnUiThread { presence = MeeshyGlassPillPresence.WithoutRow }
        compose.waitForIdle()

        compose.onNode(hasText("Dessus")).assertIsDisplayed()
        compose.onNodeWithContentDescription("Un").assertDoesNotExist()
        assertThat(compose.onNodeWithContentDescription("Etendue").getBoundsInRoot().height).isLessThan(full)
    }

    @Test
    fun `sans rangee - le dessus ne saute pas de la hauteur de la rangee, il suit le bord du verre qui se resserre`() {
        var presence by mutableStateOf(MeeshyGlassPillPresence.Shown)
        show(place = WIDE_PLACE) {
            MeeshyGlassPill(label = "Etendue", presence = presence, above = { Text("Dessus") }) { Buttons(listOf("Un"), it) }
        }
        fun aboveFromPillBottom() = compose.onNodeWithTag(HOST).getBoundsInRoot().bottom - compose.onNode(hasText("Dessus")).getBoundsInRoot().top
        val before = aboveFromPillBottom()

        compose.mainClock.autoAdvance = false
        compose.runOnUiThread { presence = MeeshyGlassPillPresence.WithoutRow }
        compose.waitForIdle()
        compose.mainClock.advanceTimeByFrame()
        val firstFrame = aboveFromPillBottom()

        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        val settled = aboveFromPillBottom()

        assertThat(firstFrame.value).isWithin(JUMP_TOLERANCE).of(before.value)
        assertThat(settled).isLessThan(before)
    }

    // endregion

    // region Le retrait

    @Test
    fun `nee rangee, la pilule n'est ni lue ni touchable`() {
        show { MeeshyGlassPill(label = "Pilule", presence = MeeshyGlassPillPresence.Stowed) { Buttons(tools, it) } }

        compose.onNodeWithContentDescription("Pilule").assertDoesNotExist()
        compose.onNodeWithContentDescription("Photo").assertDoesNotExist()
    }

    @Test
    fun `rangee, elle n'est plus lue des le debut du retrait - et son contenu part au terme du fondu`() {
        var presence by mutableStateOf(MeeshyGlassPillPresence.Shown)
        show(reduceMotion = true) { MeeshyGlassPill(label = "Pilule", presence = presence) { Buttons(tools, it) } }
        compose.onNodeWithContentDescription("Photo").assertIsDisplayed()

        compose.mainClock.autoAdvance = false
        compose.runOnUiThread { presence = MeeshyGlassPillPresence.Stowed }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(DURING_STOW)
        compose.onNodeWithContentDescription("Photo").assertDoesNotExist()
        compose.onNodeWithContentDescription("Pilule").assertDoesNotExist()

        compose.mainClock.advanceTimeBy(AFTER_REDUCED_STOW)
        compose.onNodeWithContentDescription("Photo").assertDoesNotExist()

        compose.runOnUiThread { presence = MeeshyGlassPillPresence.Shown }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Photo").assertIsDisplayed()
    }

    @Test
    fun `un toucher recu pendant le retrait rappelle la pilule, une fois, et plus apres le terme du fondu`() {
        var presence by mutableStateOf(MeeshyGlassPillPresence.Shown)
        var revived = 0
        var density = Density(1f)
        compose.mainClock.autoAdvance = true
        compose.setContent {
            density = LocalDensity.current
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(
                    LocalReduceMotion provides true,
                    LocalMeeshyGlassPillClock provides monotoneNanos,
                ) {
                    Box(Modifier.width((PLACE + 2 * OVERFLOW).dp).testTag(HOST), contentAlignment = Alignment.BottomCenter) {
                        MeeshyGlassPill(label = "Pilule", presence = presence, onRevive = { revived++ }) { Buttons(tools, it) }
                    }
                }
            }
        }
        compose.waitForIdle()
        val inside = Offset(with(density) { (PLACE / 2f + OVERFLOW).dp.toPx() }, with(density) { 40.dp.toPx() })

        compose.mainClock.autoAdvance = false
        compose.runOnUiThread { presence = MeeshyGlassPillPresence.Stowed }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(DURING_STOW)
        val host = compose.onNodeWithTag(HOST)
        val bottom = host.getBoundsInRoot().height
        val touchAt = Offset(inside.x, with(density) { (bottom - 40.dp).toPx() })

        host.performTouchInput { down(touchAt); up() }

        assertThat(revived).isEqualTo(1)

        compose.mainClock.advanceTimeBy(AFTER_REDUCED_STOW)
        host.performTouchInput { down(touchAt); up() }
        assertThat(revived).isEqualTo(1)
    }

    // endregion

    // region Ce que la pilule ne recompose pas

    @Test
    fun `la rangee ne se recompose pas quand l'hote change le nom, le ton ou range la pilule`() {
        var label by mutableStateOf("Pilule")
        var tone by mutableStateOf(MeeshyGlassTone.OnLight)
        var presence by mutableStateOf(MeeshyGlassPillPresence.Shown)
        RowCounter.compositions = 0
        show(place = WIDE_PLACE, reduceMotion = true) {
            MeeshyGlassPill(label = label, presence = presence, tone = tone, above = { Text("Dessus") }) { size ->
                SideEffect { RowCounter.compositions++ }
                Buttons(listOf("Un"), size)
            }
        }
        val first = RowCounter.compositions

        compose.runOnUiThread { label = "Autre nom" }
        compose.waitForIdle()
        compose.runOnUiThread { tone = MeeshyGlassTone.Deep }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false
        compose.runOnUiThread { presence = MeeshyGlassPillPresence.Stowed }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(DURING_STOW)

        assertThat(first).isAtLeast(1)
        assertThat(RowCounter.compositions).isEqualTo(first)
    }

    // endregion

    private companion object {
        const val HOST = "host"
        const val PLACE = 366
        const val WIDE_PLACE = 796
        const val OVERFLOW = 8
        const val NANOS_PER_MILLI = 1_000_000L
        const val DURING_STOW = 50L
        const val AFTER_REDUCED_STOW = 200L
        const val JUMP_TOLERANCE = 4f
    }
}
