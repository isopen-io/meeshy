package me.meeshy.app.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.agent.AgentAssistantState
import me.meeshy.sdk.model.agent.AgentQuota
import me.meeshy.sdk.model.agent.AgentSettings
import me.meeshy.sdk.model.agent.AgentSettingsChange
import me.meeshy.sdk.model.agent.AgentTone
import me.meeshy.sdk.model.agent.AgentTopicRule
import me.meeshy.sdk.model.settings.SettingsHubCatalog
import me.meeshy.sdk.model.settings.SettingsHubSectionId
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** L'écran « Agent Meeshy » (#24284) : chaque état dit ce qu'il est, et un réglage n'apparaît que s'il a un effet. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AgentSettingsComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private fun text(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    private fun state(granted: Boolean = false, available: Boolean = true, conversationId: String? = null) = AgentAssistantState(
        available = available, provider = "openai", granted = granted, policyVersion = "v1",
        conversationId = conversationId, quota = AgentQuota(limit = 30, remaining = 7), settings = AgentSettings.DEFAULTS,
    )

    private fun show(ui: AgentSettingsUiState, actions: AgentSettingsActions = AgentSettingsActions()) {
        compose.setContent { MeeshyTheme { Column(Modifier.verticalScroll(rememberScrollState())) { AgentSettingsContent(ui, actions) } } }
        compose.waitForIdle()
    }

    private fun show(agent: AgentAssistantState, actions: AgentSettingsActions = AgentSettingsActions()) =
        show(AgentSettingsUiState(loadState = AgentLoadState.LOADED, served = agent), actions)

    @Test
    fun `the settings row opens the agent screen and tells the screen reader what it is for`() {
        var opened = 0
        val rows = SettingsHubCatalog.sections().first { it.id == SettingsHubSectionId.AGENT }.rows
        compose.setContent { MeeshyTheme { SettingsAgentSection(rows) { opened++ } } }

        val row = compose.onNode(hasClickAction())
        assertThat(row.fetchSemanticsNode().config[SemanticsActions.OnClick].label).isEqualTo(text(R.string.agent_a11y_row_hint))
        row.performClick()

        assertThat(opened).isEqualTo(1)
    }

    @Test
    fun `an agent that is off names who would read the messages and offers no setting without effect`() {
        show(state())

        compose.onNodeWithText(text(R.string.agent_switch_off)).assertExists()
        compose.onNodeWithText(text(R.string.agent_data_sent, "OpenAI")).assertExists()
        compose.onNodeWithText(text(R.string.agent_tone_title)).assertDoesNotExist()
        compose.onNodeWithText(text(R.string.agent_write)).assertDoesNotExist()
        compose.onNodeWithText(text(R.string.agent_forget_action)).assertDoesNotExist()
    }

    @Test
    fun `an agent that is on says what is left today, writes and forgets`() {
        val gestures = mutableListOf<String>()
        show(state(granted = true, conversationId = "c1"), AgentSettingsActions(onWrite = { gestures += "write" }, onForget = { gestures += "forget" }))

        compose.onNodeWithText(text(R.string.agent_quota, 7, 30)).assertExists()
        compose.onNodeWithText(text(R.string.agent_write)).performScrollTo().performClick()
        compose.onNodeWithText(text(R.string.agent_forget_action)).performScrollTo().performClick()

        assertThat(gestures).containsExactly("write", "forget").inOrder()
    }

    @Test
    fun `an agent that cannot reply says so without claiming it is off`() {
        show(state(granted = true, available = false))

        compose.onNodeWithText(text(R.string.agent_unavailable_on)).assertExists()
        compose.onNodeWithText(text(R.string.agent_unavailable_off)).assertDoesNotExist()
    }

    @Test
    fun `an agent that is not open yet cannot be turned on`() {
        val asked = mutableListOf<Boolean>()
        show(state(available = false), AgentSettingsActions(onToggle = { asked += it }))

        compose.onNodeWithText(text(R.string.agent_unavailable_off)).assertExists()
        compose.onNode(isToggleable()).assertIsNotEnabled().performClick()

        assertThat(asked).isEmpty()
    }

    @Test
    fun `a failed reading says it and tries again`() {
        var retried = 0
        show(AgentSettingsUiState(loadState = AgentLoadState.UNAVAILABLE), AgentSettingsActions(onRetry = { retried++ }))

        compose.onNodeWithText(text(R.string.agent_load_failed)).assertExists()
        compose.onNodeWithText(text(R.string.agent_load_retry)).performClick()

        assertThat(retried).isEqualTo(1)
    }

    @Test
    fun `choosing a tone sends that setting alone`() {
        val changes = mutableListOf<AgentSettingsChange>()
        show(state(granted = true), AgentSettingsActions(onChange = { changes += it }))

        compose.onNodeWithText(text(R.string.agent_tone_friendly)).performScrollTo().performClick()
        compose.onNodeWithText(text(R.string.agent_tone_funny)).performClick()

        assertThat(changes).containsExactly(AgentSettingsChange.Tone(AgentTone.FUNNY))
    }

    @Test
    fun `a topic is added by its button and removed by its cross`() {
        val saved = mutableListOf<List<String>>()
        topics(listOf("voyages")) { saved += it }

        compose.onNode(hasSetTextAction()).performTextInput("cuisine")
        compose.onNodeWithContentDescription(text(R.string.agent_topic_add)).assertIsEnabled().performClick()
        compose.onNodeWithContentDescription(text(R.string.agent_topic_remove, "voyages")).performClick()

        assertThat(saved).containsExactly(listOf("voyages", "cuisine"), emptyList<String>()).inOrder()
    }

    @Test
    fun `a topic the gateway would refuse does not leave and the rule is read`() {
        topics(emptyList()) { throw AssertionError("rien ne doit partir") }
        compose.onNodeWithText(text(R.string.agent_topic_limits)).assertDoesNotExist()

        compose.onNode(hasSetTextAction()).performTextInput("a".repeat(AgentTopicRule.MAX_LENGTH + 1))

        compose.onNodeWithText(text(R.string.agent_topic_limits)).assertExists()
        compose.onNodeWithContentDescription(text(R.string.agent_topic_add)).assertIsNotEnabled()
    }

    @Test
    fun `ten topics leave no field to add another`() {
        topics(List(AgentTopicRule.MAX_COUNT) { "sujet $it" }) {}

        compose.onNodeWithContentDescription(text(R.string.agent_topic_add)).assertDoesNotExist()
    }

    @Test
    fun `the consent names the provider before the agreement and refuses as easily as it accepts`() {
        val answers = mutableListOf<String>()
        compose.setContent {
            MeeshyTheme { AgentConsentContent("anthropic", onAccept = { answers += "accept" }, onCancel = { answers += "cancel" }) }
        }

        compose.onNodeWithText(text(R.string.agent_data_sent, "Anthropic")).assertExists()
        compose.onNodeWithText(text(R.string.agent_consent_cancel)).assertIsDisplayed().performClick()
        compose.onNodeWithText(text(R.string.agent_consent_accept)).assertIsDisplayed().performClick()

        assertThat(answers).containsExactly("cancel", "accept").inOrder()
    }

    @Test
    fun `an unknown provider is said to be one, never left blank`() {
        compose.setContent { MeeshyTheme { AgentConsentContent(null, onAccept = {}, onCancel = {}) } }

        compose.onNodeWithText(text(R.string.agent_data_sent, text(R.string.agent_provider_unknown))).assertExists()
    }

    @Test
    fun `forgetting asks before it erases`() {
        val answers = mutableListOf<String>()
        compose.setContent { MeeshyTheme { AgentForgetConfirmation(onConfirm = { answers += "erase" }, onDismiss = { answers += "keep" }) } }

        compose.onNodeWithText(text(R.string.agent_forget_message)).assertExists()
        compose.onNodeWithText(text(R.string.agent_forget_cancel)).performClick()
        compose.onNodeWithText(text(R.string.agent_forget_confirm)).performClick()

        assertThat(answers).containsExactly("keep", "erase").inOrder()
    }

    private fun topics(topics: List<String>, onSave: (List<String>) -> Unit) {
        compose.setContent {
            MeeshyTheme {
                AgentTopicsCard("Interests", "Cooking", MeeshyIcons.HeartFilled, MeeshyPalette.Success, topics, onSave)
            }
        }
        compose.waitForIdle()
    }
}
