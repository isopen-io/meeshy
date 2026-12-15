package me.meeshy.app.contacts.circles

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La ligne d'état de MA carte (#24046) : une icône et un mot simple — « (œil barré) Personne », « (œil) 3 » — ; la phrase
 * entière reste dite à la voix.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp")
class OwnStatusLineTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(status: OwnCardStatus) {
        compose.setContent {
            MeeshyTheme {
                Column {
                    Text(ownStatusShown(status), Modifier.testTag(SHOWN))
                    Text(ownStatusText(status), Modifier.testTag(SPOKEN))
                }
            }
        }
    }

    @Test
    fun `visible par personne - l oeil barre et Personne, la phrase a la voix`() {
        show(OwnCardStatus.Nobody)

        compose.onNodeWithTag(SHOWN).assertTextEquals("Personne")
        compose.onNodeWithTag(SPOKEN).assertTextEquals("Tu n'es visible par personne")
        assertThat(ownStatusGlyph(OwnCardStatus.Nobody)).isEqualTo(MeeshyIcons.EyeOff)
    }

    @Test
    fun `vu par trois personnes - l oeil et le nombre, la phrase a la voix`() {
        show(OwnCardStatus.SeenBy(3))

        compose.onNodeWithTag(SHOWN).assertTextEquals("3")
        compose.onNodeWithTag(SPOKEN).assertTextEquals("Visible par 3 personnes")
        assertThat(ownStatusGlyph(OwnCardStatus.SeenBy(3))).isEqualTo(MeeshyIcons.Eye)
    }

    @Test
    fun `l etat de l acces garde sa phrase, sans icone`() {
        val refused = OwnCardStatus.Access(OwnMapAccess.REFUSED)
        show(refused)

        val spoken = compose.onNodeWithTag(SPOKEN).fetchSemanticsNode().config
            .getOrNull(androidx.compose.ui.semantics.SemanticsProperties.Text).orEmpty().joinToString { it.text }
        compose.onNodeWithTag(SHOWN).assertTextEquals(spoken)
        assertThat(spoken).isNotEmpty()
        assertThat(ownStatusGlyph(refused)).isNull()
    }

    private companion object {
        const val SHOWN = "shown"
        const val SPOKEN = "spoken"
    }
}
