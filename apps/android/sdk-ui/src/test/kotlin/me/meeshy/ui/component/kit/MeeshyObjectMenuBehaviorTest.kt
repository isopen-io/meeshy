package me.meeshy.ui.component.kit

import androidx.activity.ComponentActivity
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * K18 — le menu d'objet rendu : ce que le lecteur d'écran lit, ce que le doigt déclenche, l'ordre à l'écran, la
 * fermeture par chacun de ses chemins, et que rien ne se rend menu fermé. Miroir des témoins de comportement de
 * `MeeshyObjectMenuTests` (iOS).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-mdpi")
class MeeshyObjectMenuBehaviorTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val items = listOf(
        MeeshyObjectMenuItem(id = "remove", title = "Retirer", role = MeeshyObjectMenuRole.Destructive),
        MeeshyObjectMenuItem(id = "front", title = "Mettre devant"),
        MeeshyObjectMenuItem(id = "lock", title = "Verrouiller", hint = "Fige l'objet"),
    )

    private fun show(reduceMotion: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalReduceMotion provides reduceMotion) { content() }
            }
        }
        compose.waitForIdle()
    }

    /** Un hôte avec son (…) en bas à droite : l'ancre du menu. */
    @Composable
    private fun Scene(
        open: Boolean,
        menuItems: List<MeeshyObjectMenuItem> = items,
        header: String? = null,
        hasAnchor: Boolean = true,
        onSelect: (String) -> Unit = {},
        onDismiss: () -> Unit = {},
    ) {
        val anchor = rememberMeeshyObjectMenuAnchorState()
        Box(Modifier.fillMaxSize()) {
            if (hasAnchor) {
                Box(Modifier.align(Alignment.BottomEnd).padding(16.dp).size(48.dp).meeshyObjectMenuAnchor(anchor))
            }
            MeeshyObjectMenuHost(
                open = open,
                label = "Options du sticker",
                items = menuItems,
                anchor = anchor,
                onSelect = onSelect,
                onDismissRequest = onDismiss,
                header = header,
                dismissLabel = DISMISS,
            )
        }
    }

    private fun top(id: String): Float = compose.onNodeWithTag(MeeshyObjectMenuTags.row(id)).getUnclippedBoundsInRoot().top.value

    // region Ce qu'on voit

    @Test
    fun `ferme, rien n'est dans l'arbre`() {
        show { Scene(open = false) }

        compose.onNodeWithTag(MeeshyObjectMenuTags.MENU).assertDoesNotExist()
        compose.onNodeWithTag(MeeshyObjectMenuTags.SCRIM).assertDoesNotExist()
    }

    @Test
    fun `ouvert, les lignes sont a l'ecran et Retirer est la derniere, quel que soit l'ordre recu`() {
        show { Scene(open = true) }

        compose.onNodeWithText("Mettre devant").assertIsDisplayed()
        assertThat(top("front")).isLessThan(top("lock"))
        assertThat(top("lock")).isLessThan(top("remove"))
    }

    @Test
    fun `le menu se pose au-dessus du controle, dans l'ecran`() {
        show { Scene(open = true) }

        val menu = compose.onNodeWithTag(MeeshyObjectMenuTags.MENU).getUnclippedBoundsInRoot()
        val screen = compose.onNodeWithTag(MeeshyObjectMenuTags.SCRIM).getUnclippedBoundsInRoot()
        val screenHeight = (screen.bottom - screen.top).value

        assertThat(menu.top.value).isAtLeast(0f)
        assertThat(menu.bottom.value).isAtMost(screenHeight)
        assertThat((menu.right - menu.left).value).isEqualTo(MeeshyObjectMenuRecipe.WIDTH)
    }

    @Test
    fun `l'en-tete n'existe que s'il y a un titre`() {
        show { Scene(open = true) }
        compose.onNodeWithTag(MeeshyObjectMenuTags.HEADER).assertDoesNotExist()
    }

    @Test
    fun `avec un titre, l'en-tete est annonce comme titre`() {
        show { Scene(open = true, header = "Fond") }

        compose.onNodeWithText("Fond").assertIsDisplayed()
        assertThat(compose.onNodeWithTag(MeeshyObjectMenuTags.HEADER).fetchSemanticsNode().config.contains(SemanticsProperties.Heading)).isTrue()
    }

    @Test
    fun `la face seule rend ses lignes et remet l'identifiant choisi`() {
        var chosen: String? = null
        show { MeeshyObjectMenu(items = items, onSelect = { chosen = it }) }

        compose.onNodeWithTag(MeeshyObjectMenuTags.row("front")).performClick()

        assertThat(chosen).isEqualTo("front")
    }

    @Test
    fun `une liste vide ne dessine rien`() {
        show { MeeshyObjectMenu(items = emptyList(), onSelect = {}) }

        compose.onNodeWithTag(MeeshyObjectMenuTags.MENU).assertDoesNotExist()
    }

    // endregion

    // region Le nom, le role

    @Test
    fun `l'indication d'une ligne est lue avec son action, et une ligne sans indication n'en porte aucune`() {
        show { Scene(open = true) }

        val lock = compose.onNodeWithTag(MeeshyObjectMenuTags.row("lock")).fetchSemanticsNode().config
        val front = compose.onNodeWithTag(MeeshyObjectMenuTags.row("front")).fetchSemanticsNode().config
        assertThat(lock[SemanticsActions.OnClick].label).isEqualTo("Fige l'objet")
        assertThat(front[SemanticsActions.OnClick].label).isNull()
    }

    @Test
    fun `le menu est nomme par son etiquette et chaque ligne est un bouton`() {
        show { Scene(open = true) }

        compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Options du sticker")).assertExists()
        items.forEach { item ->
            val config = compose.onNodeWithTag(MeeshyObjectMenuTags.row(item.id)).fetchSemanticsNode().config
            assertThat(config[SemanticsProperties.Role]).isEqualTo(Role.Button)
        }
    }

    // endregion

    // region Choisir

    @Test
    fun `toucher une ligne ferme puis remet l'identifiant, une fois chacun`() {
        val calls = mutableListOf<String>()
        show { Scene(open = true, onSelect = { calls += "select:$it" }, onDismiss = { calls += "dismiss" }) }

        compose.onNodeWithTag(MeeshyObjectMenuTags.row("lock")).performClick()
        compose.waitForIdle()

        assertThat(calls).containsExactly("dismiss", "select:lock").inOrder()
    }

    // endregion

    // region Fermer

    @Test
    fun `un toucher dehors ferme une fois, et la zone est un bouton nomme`() {
        var dismissed = 0
        show { Scene(open = true, onDismiss = { dismissed++ }) }

        compose.onNodeWithContentDescription(DISMISS).performClick()
        compose.waitForIdle()

        assertThat(dismissed).isEqualTo(1)
    }

    @Test
    fun `un toucher dehors ne remet aucune ligne`() {
        var selected = 0
        show { Scene(open = true, onSelect = { selected++ }) }

        compose.onNodeWithContentDescription(DISMISS).performClick()
        compose.waitForIdle()

        assertThat(selected).isEqualTo(0)
    }

    @Test
    fun `un toucher dehors est consomme - il n'atteint pas le contenu de l'hote`() {
        var hostTaps = 0
        var dismissed = 0
        show {
            Box(Modifier.fillMaxSize()) {
                Box(Modifier.fillMaxSize().clickable { hostTaps++ })
                Scene(open = true, onDismiss = { dismissed++ })
            }
        }

        compose.onNodeWithContentDescription(DISMISS).performClick()
        compose.waitForIdle()

        assertThat(dismissed).isEqualTo(1)
        assertThat(hostTaps).isEqualTo(0)
    }

    @Test
    fun `l'echappement du lecteur d'ecran ferme une fois, sous le nom de la fermeture`() {
        var dismissed = 0
        show { Scene(open = true, onDismiss = { dismissed++ }) }

        val close = compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Options du sticker"))
            .fetchSemanticsNode().config[SemanticsActions.CustomActions]
            .single { it.label == DISMISS }
        compose.runOnUiThread { close.action() }
        compose.waitForIdle()

        assertThat(dismissed).isEqualTo(1)
    }

    @Test
    fun `Echap ferme le menu ouvert au relache de la touche, et rien d'autre`() {
        assertThat(MeeshyObjectMenuDismissal.escapes(isPresented = true, key = Key.Escape, type = KeyEventType.KeyUp)).isTrue()
        assertThat(MeeshyObjectMenuDismissal.escapes(isPresented = true, key = Key.Escape, type = KeyEventType.KeyDown)).isFalse()
        assertThat(MeeshyObjectMenuDismissal.escapes(isPresented = false, key = Key.Escape, type = KeyEventType.KeyUp)).isFalse()
        assertThat(MeeshyObjectMenuDismissal.escapes(isPresented = true, key = Key.Enter, type = KeyEventType.KeyUp)).isFalse()
    }

    @Test
    fun `le retour materiel ferme le menu ouvert, pas le menu ferme`() {
        var dismissed = 0
        var open by mutableStateOf(true)
        show { Scene(open = open, onDismiss = { dismissed++ }) }

        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        assertThat(dismissed).isEqualTo(1)

        open = false
        compose.waitForIdle()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        assertThat(dismissed).isEqualTo(1)
    }

    @Test
    fun `une liste vide demande la fermeture une fois, sans rien dessiner`() {
        var dismissed = 0
        show { Scene(open = true, menuItems = emptyList(), onDismiss = { dismissed++ }) }

        assertThat(dismissed).isEqualTo(1)
        compose.onNodeWithTag(MeeshyObjectMenuTags.MENU).assertDoesNotExist()
    }

    @Test
    fun `une ancre qui disparait ferme le menu`() {
        var dismissed = 0
        var hasAnchor by mutableStateOf(true)
        show { Scene(open = true, hasAnchor = hasAnchor, onDismiss = { dismissed++ }) }
        assertThat(dismissed).isEqualTo(0)

        hasAnchor = false
        compose.waitForIdle()

        assertThat(dismissed).isEqualTo(1)
    }

    @Test
    fun `sans ancre encore posee, le menu attend et ne se ferme pas`() {
        var dismissed = 0
        show { Scene(open = true, hasAnchor = false, onDismiss = { dismissed++ }) }

        assertThat(dismissed).isEqualTo(0)
        compose.onNodeWithTag(MeeshyObjectMenuTags.MENU).assertDoesNotExist()
    }

    @Test
    fun `une ancre donnee par l'hote pose le menu au-dessus de sa surface, bord de fin 11 au-dela`() {
        val control = Rect(left = 279f, top = 700f, right = 327f, bottom = 748f)
        val surface = Rect(left = 55f, top = 692f, right = 335f, bottom = 756f)
        show {
            val anchor = rememberMeeshyObjectMenuAnchorState()
            LaunchedEffect(anchor) { anchor.anchorAt(MeeshyObjectMenuAnchor(control = control, surface = surface)) }
            Box(Modifier.fillMaxSize()) {
                MeeshyObjectMenuHost(
                    open = true,
                    label = "Options du sticker",
                    items = items,
                    anchor = anchor,
                    onSelect = {},
                    onDismissRequest = {},
                    dismissLabel = DISMISS,
                )
            }
        }

        val menu = compose.onNodeWithTag(MeeshyObjectMenuTags.MENU).getUnclippedBoundsInRoot()
        assertThat(menu.bottom.value).isWithin(1f).of(surface.top - MeeshyObjectMenuRecipe.ANCHOR_GAP)
        assertThat(menu.right.value).isWithin(1f).of(surface.right + MeeshyObjectMenuRecipe.END_OVERHANG)
    }

    // endregion

    // region Monte seulement ouvert

    @Test
    fun `referme, le menu se demonte apres sa sortie`() {
        var open by mutableStateOf(true)
        show { Scene(open = open) }
        compose.onNodeWithTag(MeeshyObjectMenuTags.MENU).assertIsDisplayed()

        open = false
        compose.waitForIdle()

        compose.onNodeWithTag(MeeshyObjectMenuTags.MENU).assertDoesNotExist()
        compose.onNodeWithTag(MeeshyObjectMenuTags.SCRIM).assertDoesNotExist()
    }

    @Test
    fun `avec les animations, le menu entre aussi et reste affiche`() {
        show(reduceMotion = false) { Scene(open = true) }

        compose.onNodeWithText("Mettre devant").assertIsDisplayed()
    }

    // endregion

    private companion object {
        const val DISMISS = "Fermer le menu"
    }
}
