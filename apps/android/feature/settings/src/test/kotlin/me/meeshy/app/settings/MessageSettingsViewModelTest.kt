package me.meeshy.app.settings

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.model.MessagePreferences
import me.meeshy.sdk.model.PreferenceCategory
import me.meeshy.sdk.preferences.CategorySyncRepository
import me.meeshy.sdk.preferences.UserPreferencesManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * « Réponses suggérées » (D4 #22886, #22911) : le réglage vit dans le bloc `message` des préférences de la personne. Il
 * s'écrit par le chemin des préférences (local d'abord, puis la file vers la passerelle) sans toucher aux autres champs
 * du bloc, et l'écran suit ce qu'un autre appareil a choisi.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class MessageSettingsViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() = Dispatchers.resetMain()

    private class Fixture(
        val block: MutableStateFlow<MessagePreferences>,
        val preferences: UserPreferencesManager,
        val sync: CategorySyncRepository,
        val viewModel: MessageSettingsViewModel,
    )

    private fun fixture(initial: MessagePreferences = MessagePreferences()): Fixture {
        val block = MutableStateFlow(initial)
        val preferences = mockk<UserPreferencesManager> {
            every { message } returns block
            coEvery { updateMessage(any()) } coAnswers {
                block.value = firstArg<(MessagePreferences) -> MessagePreferences>().invoke(block.value)
            }
        }
        val sync = mockk<CategorySyncRepository>(relaxed = true)
        return Fixture(block, preferences, sync, MessageSettingsViewModel(preferences, sync))
    }

    @Test
    fun `suggested replies are on by default`() {
        assertThat(fixture().viewModel.suggestedReplies.value).isTrue()
    }

    @Test
    fun `turning them off goes through the message preference path and leaves the other fields alone`() = runTest(dispatcher) {
        val f = fixture(MessagePreferences(linkPreviewEnabled = false))
        advanceUntilIdle()

        f.viewModel.setSuggestedReplies(false)
        advanceUntilIdle()

        assertThat(f.block.value).isEqualTo(MessagePreferences(linkPreviewEnabled = false, suggestedRepliesEnabled = false))
        assertThat(f.viewModel.suggestedReplies.value).isFalse()
        coVerify(exactly = 1) { f.preferences.updateMessage(any()) }
    }

    @Test
    fun `giving back the current value writes nothing`() = runTest(dispatcher) {
        val f = fixture()
        advanceUntilIdle()

        f.viewModel.setSuggestedReplies(true)
        advanceUntilIdle()

        coVerify(exactly = 0) { f.preferences.updateMessage(any()) }
    }

    @Test
    fun `a choice made on another device shows on the switch`() = runTest(dispatcher) {
        val f = fixture()
        advanceUntilIdle()

        f.block.value = MessagePreferences(suggestedRepliesEnabled = false)
        advanceUntilIdle()

        assertThat(f.viewModel.suggestedReplies.value).isFalse()
    }

    @Test
    fun `opening the settings reads the message block again from the gateway`() = runTest(dispatcher) {
        val f = fixture()
        advanceUntilIdle()

        coVerify(exactly = 1) { f.sync.refreshBlock(PreferenceCategory.MESSAGE) }
    }
}
