package me.meeshy.app.conversations

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composer
import androidx.compose.runtime.CompositionTracer
import androidx.compose.runtime.InternalComposeTracingApi
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import me.meeshy.sdk.model.ConversationDraft
import me.meeshy.sdk.model.presence.ConversationPeekers
import me.meeshy.sdk.model.search.ListMessageSearchState
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** L'heure de la liste, arrêtée : la vraie recompose toutes les rangées à chaque changement de minute (#26147). */
private const val STOPPED_CLOCK = 1_798_246_800_000L

/** Compte les exécutions du corps de `ConversationRow` : un appel sauté par Compose n'en produit aucune. */
@OptIn(InternalComposeTracingApi::class)
private class RowCompositionCounter : CompositionTracer {
    @Volatile
    var count = 0
        private set

    @Volatile
    var active = true

    override fun isTraceInProgress(): Boolean = active

    override fun traceEventStart(key: Int, dirty1: Int, dirty2: Int, info: String) {
        if (info.startsWith("me.meeshy.app.conversations.ConversationRow (")) count++
    }

    override fun traceEventEnd() = Unit
}

@OptIn(InternalComposeTracingApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h1200dp")
class ConversationRowRecompositionTest {

    @get:Rule
    val compose = createComposeRule()

    private fun mountList(
        counter: RowCompositionCounter,
        count: Int = 6,
        signals: MutableStateFlow<ConversationRowSignals> = MutableStateFlow(ConversationRowSignals()),
    ): MutableState<ConversationListUiState> {
        val holder = mutableStateOf(
            ConversationListUiState(conversations = listBodyConversations(count), showSkeleton = false, currentUserId = "me"),
        )
        val viewModel = mockk<ConversationListViewModel>(relaxed = true) {
            every { state } returns MutableStateFlow(holder.value)
            every { rowSignals } returns signals
            every { rememberedSections } returns MutableStateFlow(null)
            every { messageSearch } returns MutableStateFlow(ListMessageSearchState.Idle)
            every { pullRefreshSucceeded } returns emptyFlow()
        }
        Composer.setTracer(counter)
        compose.setContent {
            MeeshyTheme {
                val state = holder.value
                ConversationListBody(
                    state = state,
                    listState = rememberLazyListState(),
                    viewModel = viewModel,
                    content = ConversationListContent.of(state, messageSectionShown = false),
                    now = { STOPPED_CLOCK },
                )
            }
        }
        compose.waitForIdle()
        return holder
    }

    private fun counted(block: (RowCompositionCounter) -> Unit) {
        val counter = RowCompositionCounter()
        try {
            block(counter)
        } finally {
            counter.active = false
        }
    }

    @Test
    fun `aucune rangee ne se recompose quand un champ voisin de l etat de la liste change`() = counted { counter ->
        val holder = mountList(counter)
        val first = counter.count

        holder.value = holder.value.copy(isSyncing = true, showBackOnline = true, connectionSettled = true)
        compose.waitForIdle()

        assertThat(first).isAtLeast(6)
        assertThat(counter.count).isEqualTo(first)
    }

    @Test
    fun `seule la rangee dont le brouillon change se recompose`() = counted { counter ->
        val holder = mountList(counter)
        val first = counter.count

        holder.value = holder.value.copy(drafts = mapOf("c2" to ConversationDraft(conversationId = "c2", text = "salut")))
        compose.waitForIdle()

        assertThat(counter.count - first).isEqualTo(1)
    }

    @Test
    fun `une conversation reemise a l identique ne recompose pas sa rangee`() = counted { counter ->
        val holder = mountList(counter)
        val first = counter.count

        holder.value = holder.value.copy(conversations = holder.value.conversations.map { it.copy() })
        compose.waitForIdle()

        assertThat(counter.count).isEqualTo(first)
    }

    @Test
    fun `seule la rangee de la conversation epiee se recompose, a l arrivee comme au depart`() = counted { counter ->
        val signals = MutableStateFlow(ConversationRowSignals())
        mountList(counter, signals = signals)
        val first = counter.count

        signals.value = ConversationRowSignals(peekers = ConversationPeekers(mapOf("c2" to setOf("u9"))))
        compose.waitForIdle()
        assertThat(counter.count - first).isEqualTo(1)

        signals.value = ConversationRowSignals()
        compose.waitForIdle()
        assertThat(counter.count - first).isEqualTo(2)
    }
}
