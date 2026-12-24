package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import org.junit.Test

private const val START = 1_000_000L

/** Un seul réveil pour toutes les durées de vie, borné, recalculé au retour au premier plan (#26334). */
@OptIn(ExperimentalCoroutinesApi::class)
class MessageLifetimeKeeperTest {

    private fun TestScope.keeper(
        deadlines: Flow<List<Long>>,
        foregrounds: Flow<Unit> = MutableSharedFlow(),
        sweep: suspend (Long) -> Unit,
    ) = MessageLifetimeKeeper(
        sweep = sweep,
        nextDeadline = { after -> deadlines.map { all -> all.filter { it > after }.minOrNull() } },
        foregrounds = foregrounds,
        clock = object : CacheClock {
            override fun nowMillis(): Long = START + testScheduler.currentTime
        },
        dispatcher = StandardTestDispatcher(testScheduler),
    )

    private fun TestScope.passes(millis: Long) {
        advanceTimeBy(millis)
        runCurrent()
    }

    @Test
    fun `le balayage attend la prochaine echeance, puis la suivante`() = runTest {
        val swept = mutableListOf<Long>()
        val keeper = keeper(MutableStateFlow(listOf(START + 10_000L, START + 30_000L))) { swept += it }

        keeper.attach()
        runCurrent()
        assertThat(swept).containsExactly(START)

        passes(9_999L)
        assertThat(swept).hasSize(1)

        passes(1L)
        passes(20_000L)
        assertThat(swept).containsExactly(START, START + 10_000L, START + 30_000L).inOrder()
        keeper.detach()
    }

    @Test
    fun `une echeance plus proche avance le reveil`() = runTest {
        val swept = mutableListOf<Long>()
        val deadlines = MutableStateFlow(listOf(START + 600_000L))
        val keeper = keeper(deadlines) { swept += it }
        keeper.attach()
        runCurrent()

        deadlines.value = listOf(START + 5_000L, START + 600_000L)
        passes(5_000L)

        assertThat(swept).containsExactly(START, START + 5_000L).inOrder()
        keeper.detach()
    }

    @Test
    fun `une echeance a cinq ans n'arme qu'une attente bornee`() = runTest {
        val swept = mutableListOf<Long>()
        val fiveYears = 5L * 365 * 24 * 60 * 60 * 1_000
        val keeper = keeper(MutableStateFlow(listOf(START + fiveYears))) { swept += it }
        keeper.attach()
        runCurrent()

        passes(MessageLifetimeKeeper.MAX_WAIT_MILLIS)

        assertThat(swept).containsExactly(START, START + MessageLifetimeKeeper.MAX_WAIT_MILLIS).inOrder()
        keeper.detach()
    }

    @Test
    fun `sans echeance rien ne se reveille, le retour au premier plan recalcule`() = runTest {
        val swept = mutableListOf<Long>()
        val foregrounds = MutableSharedFlow<Unit>()
        val keeper = keeper(MutableStateFlow(emptyList()), foregrounds) { swept += it }
        keeper.attach()
        runCurrent()

        passes(MessageLifetimeKeeper.MAX_WAIT_MILLIS * 3)
        assertThat(swept).containsExactly(START)

        foregrounds.emit(Unit)
        runCurrent()
        assertThat(swept).containsExactly(START, START + MessageLifetimeKeeper.MAX_WAIT_MILLIS * 3).inOrder()
        keeper.detach()
    }

    @Test
    fun `un balayage en echec se rejoue plus tard sans tourner en boucle`() = runTest {
        var tries = 0
        val keeper = keeper(MutableStateFlow(emptyList())) {
            tries += 1
            if (tries == 1) throw IOException("disque")
        }
        keeper.attach()
        runCurrent()
        assertThat(tries).isEqualTo(1)

        passes(MessageLifetimeKeeper.RETRY_MILLIS)

        assertThat(tries).isEqualTo(2)
        keeper.detach()
    }

    @Test
    fun `deconnecte, plus rien ne balaie`() = runTest {
        val swept = mutableListOf<Long>()
        val keeper = keeper(MutableStateFlow(listOf(START + 1_000L))) { swept += it }
        keeper.attach()
        runCurrent()

        keeper.detach()
        passes(10_000L)

        assertThat(swept).containsExactly(START)
    }
}
