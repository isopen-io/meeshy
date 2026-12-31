package me.meeshy.app.contacts

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.ConversationEngagementSnapshot
import org.junit.After
import org.junit.Before
import org.junit.Test

/** La flamme d'une ligne d'ami dit qu'on s'écrit chaque jour : pour un chat à code, elle se tait (#26785). */
@OptIn(ExperimentalCoroutinesApi::class)
class FriendRowSignalsViewModelTest {

    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After fun tearDown() = Dispatchers.resetMain()

    private val today = "2026-12-30"
    private val locks = InMemoryConversationLockStore()

    private fun snapshot(id: String, days: Int) =
        ConversationEngagementSnapshot(conversationId = id, totalPoints = 40, todayPoints = 0, streakDays = days, day = today)

    private fun direct(id: String, peer: String) = ApiConversation(
        id = id,
        type = "direct",
        participants = listOf(ApiParticipant(id = "p-me", userId = "me"), ApiParticipant(id = "p-$peer", userId = peer)),
        viewerEngagement = snapshot(id, days = 12),
    )

    private val viewModel by lazy {
        FriendRowSignalsViewModel(
            FriendRowSignalSources(
                cachedLinks = { null },
                refreshedLinks = { null },
                conversations = flowOf(listOf(direct("c1", "ines"), direct("c2", "karim"))),
                held = MutableStateFlow(mapOf("c1" to snapshot("c1", days = 13))),
                locks = locks,
                readerId = { "me" },
                today = { today },
            ),
        )
    }

    @Test
    fun `the streak of a protected chat leaves the friend's row, and returns with the code removed`() = runTest {
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { viewModel.signals.collect {} }
        assertThat(viewModel.signals.value.flameDays("ines")).isEqualTo(13)

        locks.setLock("c1", "1234")

        assertThat(viewModel.signals.value.flameDays("ines")).isNull()
        assertThat(viewModel.signals.value.flameDays("karim")).isEqualTo(12)

        locks.removeLock("c1")

        assertThat(viewModel.signals.value.flameDays("ines")).isEqualTo(13)
    }
}
