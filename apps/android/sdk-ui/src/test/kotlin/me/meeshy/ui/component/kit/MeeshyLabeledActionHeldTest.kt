package me.meeshy.ui.component.kit

import androidx.activity.ComponentActivity
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Une action libellée dont le geste est TENU par l'hôte (la tuile Talkie, #22546) : l'appui arrive jusqu'à l'hôte. Et la
 * taille dense des fiches de la carte (#26590) : la pastille se pose sur le disque et se dit par son libellé, la cible garde
 * ses 48 × 56 dp.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyLabeledActionHeldTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `sans onClick, l appui maintenu arrive au geste de l hote`() {
        val presses = mutableListOf<Unit>()
        compose.setContent {
            MeeshyTheme {
                MeeshyLabeledAction(
                    title = "Talkie",
                    icon = MeeshyIcons.Mic,
                    onClick = null,
                    modifier = Modifier.pointerInput(Unit) { detectTapGestures(onPress = { presses += Unit }) },
                )
            }
        }

        compose.onNodeWithContentDescription("Talkie").performTouchInput {
            down(center)
            advanceEventTime(600)
            up()
        }

        assertThat(presses).hasSize(1)
    }

    @Test
    fun `sans onClick, l action reste un bouton actif pour TalkBack`() {
        compose.setContent {
            MeeshyTheme { MeeshyLabeledAction(title = "Talkie", icon = MeeshyIcons.Mic, onClick = null) }
        }

        compose.onNodeWithContentDescription("Talkie")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
            .assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Disabled))
    }

    @Test
    fun `une pastille se pose sur le disque et se dit par son libelle, apres l attente et la valeur`() {
        compose.setContent {
            MeeshyTheme {
                MeeshyLabeledAction(
                    title = "Bring",
                    icon = MeeshyIcons.BellFilled,
                    onClick = {},
                    size = MeeshyLabeledActionSize.S36,
                    value = "Épuisé",
                    isPending = true,
                    pendingLabel = "En cours",
                    badge = "1",
                    badgeLabel = "Un Bring restant",
                )
            }
        }

        val badges = compose.onAllNodesWithTag(MEESHY_LABELED_ACTION_BADGE_TAG, useUnmergedTree = true).fetchSemanticsNodes()
        assertThat(badges).hasSize(1)
        val said = compose.onNodeWithContentDescription("Bring").fetchSemanticsNode().config.getOrNull(SemanticsProperties.StateDescription)
        assertThat(said).isEqualTo("En cours, Épuisé, Un Bring restant")
    }

    @Test
    fun `sans pastille, aucun noeud de pastille et rien de dit`() {
        compose.setContent {
            MeeshyTheme { MeeshyLabeledAction(title = "Écrire", icon = MeeshyIcons.Chat, onClick = {}, size = MeeshyLabeledActionSize.S36, badgeLabel = "ignoré") }
        }

        assertThat(compose.onAllNodesWithTag(MEESHY_LABELED_ACTION_BADGE_TAG, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
        val said = compose.onNodeWithContentDescription("Écrire").fetchSemanticsNode().config.getOrNull(SemanticsProperties.StateDescription)
        assertThat(said).isNull()
    }

    @Test
    fun `dense, le dessin rapetisse mais la cible garde 48 sur 56 dp`() {
        compose.setContent {
            MeeshyTheme { MeeshyLabeledAction(title = "Appeler", icon = MeeshyIcons.Call, onClick = {}, size = MeeshyLabeledActionSize.S36) }
        }

        compose.onNodeWithContentDescription("Appeler").assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(56.dp)
    }
}
