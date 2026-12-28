package me.meeshy.ui.component.kit

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationAction.State
import me.meeshy.sdk.translation.TranslationRequest.StageKind
import me.meeshy.ui.component.kit.TranslationMarkReading.Tap
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

internal fun frenchMarkWords() = MeeshyTranslationMarkWords(
    translated = "Traduit",
    translatedFrom = { "Traduit $it" },
    original = "Original",
    originalFrom = { "Original $it" },
    showTranslation = "Voir la traduction",
    showOriginal = "Voir l'original",
    valueOriginal = "original affiché",
    valueTranslated = "traduction affichée",
    seeIn = { "Voir en $it" },
    pending = "Traduction en cours…",
    transcribing = "Transcription…",
    voicing = "Traduction de la voix…",
    waiting = "En attente du réseau",
    retry = "Réessayer",
    unavailableIn = { "Indisponible en $it" },
    listenIn = { "Écouter en $it" },
    listenOriginal = "Écouter l'original",
)

/** Ce que la marque dit et fait dans chacun des six états (#26426). Jumeau de `TranslationMarkReadingTests` (iOS). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TranslationActionMarkTest {

    @get:Rule
    val compose = createComposeRule()

    private fun translate(state: State, stage: StageKind? = null, progress: Double? = null) =
        TranslationAction.Translate("fr", state, stage, progress)

    private fun read(action: TranslationAction) = TranslationMarkReading.of(action, frenchMarkWords()) { "français" }

    @Test
    fun `rien a proposer ne se lit pas, et l'original rendu laisse la marque dire son verbe`() {
        assertThat(read(TranslationAction.None)).isNull()
        assertThat(read(TranslationAction.ShowOriginal))
            .isEqualTo(TranslationMarkReading(MeeshyTranslationMarkStatus.Ready, isShowingOriginal = false, tap = Tap.Show(null), verb = null))
    }

    @Test
    fun `chaque etat a son verbe et son toucher`() {
        val said = State.entries.associateWith { state -> read(translate(state))!!.let { it.verb to it.tap } }
        assertThat(said).containsExactly(
            State.READY, "Voir en français" to Tap.Show("fr"),
            State.REQUEST, "Voir en français" to Tap.Show("fr"),
            State.PENDING, "Traduction en cours…" to Tap.Nothing,
            State.WAITING, "En attente du réseau" to Tap.Nothing,
            State.FAILED, "Réessayer" to Tap.Show("fr"),
            State.UNAVAILABLE, "Indisponible en français" to Tap.Explore,
        )
    }

    @Test
    fun `sous un vocal, la marque ecoute, et ce qui court ou echoue garde son mot`() {
        fun listened(action: TranslationAction) = TranslationMarkReading.of(action, frenchMarkWords(), listens = true) { "français" }!!
        assertThat(listened(translate(State.READY)).verb).isEqualTo("Écouter en français")
        assertThat(listened(translate(State.REQUEST)).verb).isEqualTo("Écouter en français")
        assertThat(listened(TranslationAction.ShowOriginal).let { it.verb to it.tap }).isEqualTo("Écouter l'original" to Tap.Show(null))
        listOf(State.PENDING, State.WAITING, State.FAILED, State.UNAVAILABLE).forEach {
            assertThat(listened(translate(it))).isEqualTo(read(translate(it)))
        }
    }

    @Test
    fun `un vocal dit son etape, et la part mesuree arrive a l'anneau`() {
        assertThat(read(translate(State.PENDING, StageKind.TRANSCRIPTION))!!.verb).isEqualTo("Transcription…")
        assertThat(read(translate(State.PENDING, StageKind.VOICE))!!.verb).isEqualTo("Traduction de la voix…")
        assertThat(read(translate(State.PENDING, StageKind.TEXT, progress = 0.5))!!.status).isEqualTo(MeeshyTranslationMarkStatus.Pending(0.5f))
    }

    // --- Dans une conversation, le drapeau (#26779) ---

    private fun flag(action: TranslationAction, originalLanguage: String? = "en") = TranslationMarkFace.Flag(originalLanguage).flagFor(action)

    @Test
    fun `le drapeau est celui de la langue proposee, dans tous les etats`() {
        State.entries.forEach { state -> assertThat(flag(translate(state))).isEqualTo("🇫🇷") }
    }

    @Test
    fun `le retour a l'original montre la langue du message, sans sa region`() {
        assertThat(flag(TranslationAction.ShowOriginal, "es")).isEqualTo("🇪🇸")
        assertThat(flag(TranslationAction.ShowOriginal, "es-MX")).isEqualTo("🇪🇸")
    }

    @Test
    fun `une langue sans drapeau se montre par son code court, une langue inconnue garde la phrase`() {
        assertThat(flag(TranslationAction.ShowOriginal, "xx")).isEqualTo("XX")
        listOf(null, "", "  ").forEach { assertThat(flag(TranslationAction.ShowOriginal, it)).isNull() }
        assertThat(flag(TranslationAction.None)).isNull()
        assertThat(TranslationMarkFace.Verb.flagFor(translate(State.READY))).isNull()
    }

    @Test
    fun `sous un drapeau, la marque dit sa phrase sans l'ecrire, et le toucher comme l'appui long font la meme chose`() {
        compose.setContent {
            MeeshyTheme {
                TranslationActionMark(
                    translate(State.READY), onToggle = { shown += it }, onExplore = { explored++ }, face = TranslationMarkFace.Flag("es"),
                )
            }
        }
        compose.onNodeWithText("See in French", useUnmergedTree = true).assertDoesNotExist()
        val mark = compose.onNodeWithContentDescription("See in French").assertIsDisplayed()
        mark.performClick()
        assertThat(shown).containsExactly("fr")
        mark.performTouchInput { longClick() }
        assertThat(explored).isEqualTo(1)
    }

    private val shown = mutableListOf<String?>()
    private var explored = 0

    private fun show(state: State) = compose.setContent {
        MeeshyTheme { TranslationActionMark(translate(state), onToggle = { shown += it }, onExplore = { explored++ }) }
    }

    @Test
    fun `toucher un echec redemande la langue`() {
        show(State.FAILED)
        compose.onNodeWithText("Try again", useUnmergedTree = true).assertIsDisplayed().performClick()
        assertThat(shown).containsExactly("fr")
    }

    @Test
    fun `toucher une langue indisponible ouvre la feuille`() {
        show(State.UNAVAILABLE)
        compose.onNodeWithText("Unavailable in French", useUnmergedTree = true).performClick()
        assertThat(shown).isEmpty()
        assertThat(explored).isEqualTo(1)
    }

    @Test
    fun `une demande qui attend le reseau ne repart pas d'un toucher, et l'appui long ouvre la feuille`() {
        show(State.WAITING)
        val mark = compose.onNodeWithText("Waiting for network", useUnmergedTree = true)
        mark.performClick()
        assertThat(shown).isEmpty()
        assertThat(explored).isEqualTo(0)
        mark.performTouchInput { longClick() }
        assertThat(explored).isEqualTo(1)
    }
}
