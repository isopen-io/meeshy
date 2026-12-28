package me.meeshy.ui.component.kit

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.translation.TranslationDisplay.Setting
import me.meeshy.sdk.translation.TranslationEngineDecision
import me.meeshy.sdk.translation.TranslationRequest
import me.meeshy.sdk.translation.TranslationSheetLaw
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale

/** K58 — la feuille de traduction rendue (#26313) : ce qu'elle montre, ce que ses gestes demandent. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h2400dp")
class MeeshyTranslationSheetTest {

    @get:Rule
    val compose = createComposeRule()

    private val calls = mutableListOf<String>()

    private fun input(
        displayed: String? = null,
        available: List<String> = emptyList(),
        requests: List<TranslationSheetLaw.Request> = emptyList(),
        engine: TranslationEngineDecision = TranslationEngineDecision.Meeshy,
        transcript: TranslationSheetLaw.Transcript = TranslationSheetLaw.Transcript.NONE,
        setting: TranslationSheetLaw.SettingContext? = null,
    ) = TranslationSheetLaw.Input(
        originalLanguage = "es",
        displayedLanguage = displayed,
        availableLanguages = available,
        requests = requests,
        interfaceLanguage = "fr",
        profileLanguages = listOf("fr", "en"),
        supportedLanguages = listOf("fr", "en", "es", "de", "ar"),
        engine = engine,
        transcript = transcript,
        setting = setting,
    )

    private fun show(input: TranslationSheetLaw.Input?) = compose.setContent {
        MeeshyTheme(darkTheme = false) {
            MeeshyTranslationSheetContent(
                law = input?.let(TranslationSheetLaw::resolve),
                actions = MeeshyTranslationSheetActions(
                    display = { calls += "montrer ${it ?: "original"}" },
                    request = { calls += "demander $it" },
                    transcribe = { calls += "transcrire" },
                    report = { calls += "signaler" },
                    changeSetting = { calls += "régler ${it.writes}" },
                ),
            )
        }
    }

    private fun press(description: String) = compose.onNodeWithContentDescription(description).performSemanticsAction(SemanticsActions.OnClick)

    @Test
    fun `#26428 sous un message, l'interrupteur traduit toute la conversation d'un toucher`() {
        show(input(setting = TranslationSheetLaw.SettingContext.Conversation(Setting.UNSET, Setting.UNSET, hasAccount = true)))
        press("Toujours traduire cette conversation")
        assertThat(calls).containsExactly("régler translated")
    }

    @Test
    fun `#26428 sous un post, l'interrupteur nomme la langue et s'eteint d'un toucher`() {
        show(input(setting = TranslationSheetLaw.SettingContext.Account(Setting.TRANSLATED, hasAccount = true)))
        press("Traduire automatiquement en français")
        assertThat(calls).containsExactly("régler original")
    }

    @Test
    fun `#26428 sans compte, rien ne se regle`() {
        show(input(setting = TranslationSheetLaw.SettingContext.Conversation(Setting.UNSET, Setting.UNSET, hasAccount = false)))
        compose.onNodeWithContentDescription("Toujours traduire cette conversation").assertDoesNotExist()
    }

    @Test
    fun `une langue proposee se demande, sans titre vide`() {
        show(input())
        compose.onAllNodesWithText("Disponibles").assertCountEquals(0)
        compose.onAllNodesWithText("Transcrire").assertCountEquals(0)
        compose.onAllNodesWithText("Traduction incorrecte").assertCountEquals(0)
        press("Traduire en Français")
        assertThat(calls).containsExactly("demander fr")
    }

    @Test
    fun `une version prete se montre, l'original revient d'un geste`() {
        show(input(displayed = "fr", available = listOf("fr")))
        compose.onNode(isSelected()).assertExists()
        press("Français")
        press("Espagnol")
        assertThat(calls).containsExactly("montrer fr", "montrer original").inOrder()
        compose.onNodeWithText("Traduction incorrecte").assertExists()
    }

    @Test
    fun `un echec dit sa raison et se relance sur sa rangee`() {
        show(input(requests = listOf(TranslationSheetLaw.Request("fr", TranslationRequest.State.FAILED, emptyList(), TranslationRequest.Failure.TIMEOUT))))
        compose.onNodeWithText("La traduction a pris trop de temps.").assertExists()
        press("Réessayer en Français")
        assertThat(calls).containsExactly("demander fr")
    }

    @Test
    fun `une demande en cours dit son etape, sans geste`() {
        val stage = TranslationRequest.Stage(TranslationRequest.StageKind.TEXT, TranslationRequest.StageState.RUNNING, progress = 0.42)
        show(input(requests = listOf(TranslationSheetLaw.Request("fr", TranslationRequest.State.RUNNING, listOf(stage), null))))
        compose.onNode(
            SemanticsMatcher("dit l'étape et 42") { node ->
                node.config.getOrElse(SemanticsProperties.Text) { emptyList() }.any { "Traduction du texte · 42" in it.text } &&
                    SemanticsActions.OnClick !in node.config
            },
        ).assertExists()
    }

    @Test
    fun `hors ligne, la raison est dite et rien ne se demande`() {
        show(input(available = listOf("fr"), engine = TranslationEngineDecision.None(TranslationEngineDecision.Refusal.OFFLINE)))
        compose.onAllNodesWithText("Traduire en").assertCountEquals(0)
        compose.onAllNodes(hasSetTextAction()).assertCountEquals(0)
        compose.onNodeWithText("Vous êtes hors ligne. Les versions déjà prêtes restent disponibles.").assertExists()
    }

    @Test
    fun `la recherche trouve sans accent, et dit quand rien ne correspond`() {
        show(input())
        compose.onNode(hasSetTextAction()).performTextInput("ALLEM")
        compose.onNodeWithContentDescription("Traduire en Allemand").assertExists()
        compose.onNodeWithContentDescription("Traduire en Arabe").assertDoesNotExist()
        compose.onNode(hasSetTextAction()).performTextInput("zzz")
        compose.onNodeWithText("Aucune langue ne correspond.").assertExists()
    }

    @Test
    fun `une voix sans texte propose de transcrire`() {
        show(input(transcript = TranslationSheetLaw.Transcript.ABSENT))
        compose.onNodeWithText("Transcrire").performSemanticsAction(SemanticsActions.OnClick)
        assertThat(calls).containsExactly("transcrire")
    }

    @Test
    fun `les langues arrivent, une attente dite`() {
        show(null)
        compose.onNodeWithContentDescription("Chargement des langues").assertExists()
    }

    @Test
    fun `la recherche ignore la casse, les accents et accepte le code`() {
        val french = TranslationSheetLaw.Row("fr", TranslationSheetLaw.RowState.OFFERED)
        listOf("", "  ", "FRANCAIS", "çais", "fr").forEach {
            assertThat(MeeshyTranslationSheetMetrics.matches(french, it, "Français")).isTrue()
        }
        assertThat(MeeshyTranslationSheetMetrics.matches(french, "klingon", "Français")).isFalse()
        assertThat(MeeshyTranslationSheetMetrics.languageName("es", Locale.FRENCH)).isEqualTo("Espagnol")
    }
}
