package me.meeshy.app.conversations

import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #22604 — iOS `LongPressPeekConcealment` : la barre de recherche flottante s'efface sous l'aperçu ouvert d'une
 * rangée, sinon elle recouvre le bas du menu (fenêtre du dialogue bornée au-dessus de la barre de navigation, S8).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp")
class LongPressPeekConcealmentTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `une surface flottante est invisible tant que l'apercu est ouvert`() {
        assertThat(LongPressPeekConcealment.alpha(peekIsOpen = true)).isEqualTo(0f)
        assertThat(LongPressPeekConcealment.alpha(peekIsOpen = false)).isEqualTo(1f)
    }

    @Test
    fun `la presence compte les apercus ouverts et ne descend jamais sous zero`() {
        val presence = LongPressPeekPresence()
        assertThat(presence.isOpen).isFalse()

        presence.open()
        presence.open()
        presence.close()
        assertThat(presence.isOpen).isTrue()

        presence.close()
        presence.close()
        assertThat(presence.isOpen).isFalse()
        presence.open()
        assertThat(presence.isOpen).isTrue()
    }

    @Test
    fun `l'apercu d'une rangee se declare ouvert le temps qu'il est monte`() {
        val presence = LongPressPeekPresence()
        var shown by mutableStateOf(true)
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalLongPressPeekPresence provides presence) {
                MeeshyTheme {
                    if (shown) {
                        ConversationLongPressPeek(
                            onDismiss = { shown = false },
                            cardLabel = "Conversation avec Équipe",
                            cardBody = { Text("Dernier message") },
                            quickActions = { Text("Épingler") },
                            allActions = { Text("Détails") },
                        )
                    }
                }
            }
        }
        compose.waitForIdle()
        assertThat(presence.isOpen).isTrue()

        shown = false
        compose.waitForIdle()
        assertThat(presence.isOpen).isFalse()
    }
}
