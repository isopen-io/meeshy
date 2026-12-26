package me.meeshy.app.settings

import androidx.lifecycle.viewModelScope
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.agent.AgentAssistantCache
import me.meeshy.sdk.agent.AgentAssistantProviding
import me.meeshy.sdk.cache.SystemCacheClock
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.agent.AgentAssistantState
import me.meeshy.sdk.model.agent.AgentGestureOutcome
import me.meeshy.sdk.model.agent.AgentGestureOutcome.Saved
import me.meeshy.sdk.model.agent.AgentQuota
import me.meeshy.sdk.model.agent.AgentReplyLength
import me.meeshy.sdk.model.agent.AgentSettings
import me.meeshy.sdk.model.agent.AgentSettingsChange
import me.meeshy.sdk.model.agent.AgentSettingsChange.Length
import me.meeshy.sdk.model.agent.AgentSettingsChange.Tone
import me.meeshy.sdk.model.agent.AgentTone
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.outbox.OutboxOwnerSource
import me.meeshy.sdk.preferences.InMemoryPreferenceSnapshotStore
import me.meeshy.sdk.session.AccountFence
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * « Agent Meeshy » dans les Réglages (#24284) : l'accord lu avant d'activer, couper qui gagne toujours, les réglages posés
 * tout de suite puis rendus un par un s'ils sont refusés, l'oubli de l'échange, et rien qui déborde sur le compte suivant.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AgentSettingsViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    /** La passerelle : rend les réponses posées, dans l'ordre, et retient un appel tant qu'on ne le relâche pas. */
    private class FakeAgent(var served: AgentAssistantState?) : AgentAssistantProviding {
        val calls = mutableListOf<String>()
        val answers = mutableMapOf<String, MutableList<AgentGestureOutcome>>()
        private val held = mutableMapOf<String, CompletableDeferred<Unit>>()

        fun answer(call: String, vararg outcomes: AgentGestureOutcome) {
            answers.getOrPut(call) { mutableListOf() } += outcomes
        }

        fun hold(call: String) {
            held[call] = CompletableDeferred()
        }

        fun release(call: String) {
            held.remove(call)?.complete(Unit)
        }

        override suspend fun state(): AgentAssistantState? {
            val answer = served
            calls += "state"
            held["state"]?.await()
            return answer
        }

        override suspend fun activate(policyVersion: String) = gesture("activate", policyVersion)
        override suspend fun deactivate(policyVersion: String) = gesture("deactivate", policyVersion)
        override suspend fun update(change: AgentSettingsChange) = gesture("update", change.toString())
        override suspend fun forgetExchange() = gesture("forget", "")

        private suspend fun gesture(call: String, detail: String): AgentGestureOutcome {
            val answer = answers[call]?.removeFirstOrNull() ?: AgentGestureOutcome.Failed
            calls += "$call $detail".trim()
            held[call]?.await()
            return answer
        }
    }

    /** Note ce qui est DIT : le toast porte le nom de l'avis. */
    private class SpokenNotices : AgentNoticeStrings {
        val said = mutableListOf<AgentNotice>()
        override fun text(notice: AgentNotice): String = notice.name.also { said += notice }
    }

    private inner class Harness(
        val agent: FakeAgent,
        online: Boolean = true,
        store: InMemoryPreferenceSnapshotStore = InMemoryPreferenceSnapshotStore(),
        var account: String? = "u1",
    ) {
        val spoken = SpokenNotices()
        val toasts = FeedbackToastCenter()
        val opened = mutableListOf<String>()
        val fence = AccountFence(OutboxOwnerSource { account })
        val network = InMemoryNetworkMonitor(initialOnline = online)
        val vm = AgentSettingsViewModel(agent, network, AgentAssistantCache(store, SystemCacheClock), fence, toasts, spoken)
        val screen get() = vm.state.value
        val shown get() = screen.agent
    }

    private fun TestScope.open(
        served: AgentAssistantState? = agentState(),
        online: Boolean = true,
        store: InMemoryPreferenceSnapshotStore = InMemoryPreferenceSnapshotStore(),
        account: String? = "u1",
        prepare: FakeAgent.() -> Unit = {},
    ): Harness {
        val harness = Harness(FakeAgent(served).apply(prepare), online, store, account)
        backgroundScope.launch { harness.vm.openConversation.collect { harness.opened += it } }
        runCurrent()
        return harness
    }

    /** Un geste, puis tout ce qui peut avancer sans que la passerelle ne relâche ce qu'elle retient. */
    private fun TestScope.after(harness: Harness, gesture: AgentSettingsViewModel.() -> Unit) {
        harness.vm.gesture()
        runCurrent()
    }

    private fun check(body: suspend TestScope.() -> Unit) = runTest(dispatcher) { body() }

    private fun agentState(
        granted: Boolean = false,
        available: Boolean = true,
        policyVersion: String = "v1",
        conversationId: String? = null,
        settings: AgentSettings = AgentSettings.DEFAULTS,
    ) = AgentAssistantState(
        available = available, provider = "openai", granted = granted, policyVersion = policyVersion,
        conversationId = conversationId, quota = AgentQuota(limit = 30, remaining = 30), settings = settings,
    )

    // Lire

    @Test
    fun `the first opening goes from loading to loaded`() = check {
        val h = open { hold("state") }
        assertThat(h.screen.loadState).isEqualTo(AgentLoadState.LOADING)
        assertThat(h.screen.canSwitch).isFalse()

        h.agent.release("state")
        runCurrent()

        assertThat(h.screen.loadState).isEqualTo(AgentLoadState.LOADED)
        assertThat(h.shown).isEqualTo(agentState())
    }

    @Test
    fun `a failed read with nothing in memory says so and can be retried`() = check {
        val h = open(served = null)
        assertThat(h.screen.loadState).isEqualTo(AgentLoadState.UNAVAILABLE)

        h.agent.served = agentState()
        after(h) { load() }

        assertThat(h.screen.loadState).isEqualTo(AgentLoadState.LOADED)
    }

    @Test
    fun `the last known state shows before the network answers and survives its failure`() = check {
        val store = InMemoryPreferenceSnapshotStore()
        open(served = agentState(granted = true), store = store)

        val reopened = open(served = null, store = store) { hold("state") }
        assertThat(reopened.screen.loadState).isEqualTo(AgentLoadState.LOADED)
        assertThat(reopened.shown?.granted).isTrue()
        reopened.agent.release("state")
        runCurrent()

        assertThat(reopened.screen.loadState).isEqualTo(AgentLoadState.LOADED)
        assertThat(reopened.shown?.granted).isTrue()
    }

    @Test
    fun `another account never sees the state of the previous one`() = check {
        val store = InMemoryPreferenceSnapshotStore()
        open(served = agentState(granted = true), store = store, account = "u1")

        assertThat(open(served = null, store = store, account = "u2").shown).isNull()
        assertThat(open(served = null, store = store, account = null).shown).isNull()
    }

    @Test
    fun `a read that left before a gesture does not overwrite it`() = check {
        val store = InMemoryPreferenceSnapshotStore()
        open(served = agentState(granted = true), store = store)
        val h = open(served = agentState(granted = true), store = store) {
            hold("state")
            answer("deactivate", Saved(agentState()))
        }

        after(h) { toggle(false) }
        h.agent.release("state")
        runCurrent()

        assertThat(h.shown?.granted).isFalse()
    }

    // Activer

    @Test
    fun `turning on opens the consent text and sends nothing`() = check {
        val h = open()

        after(h) { toggle(true) }

        assertThat(h.screen.isConsentPresented).isTrue()
        assertThat(h.shown?.granted).isFalse()
        assertThat(h.agent.calls).containsExactly("state")
    }

    @Test
    fun `closing the consent text is not an agreement`() = check {
        val h = open()
        after(h) { toggle(true) }

        after(h) { dismissConsent() }

        assertThat(h.screen.isConsentPresented).isFalse()
        assertThat(h.shown?.granted).isFalse()
        assertThat(h.agent.calls).containsExactly("state")
    }

    @Test
    fun `accepting activates on the version that was read`() = check {
        val h = open(served = agentState(policyVersion = "v7")) {
            answer("activate", Saved(agentState(granted = true, policyVersion = "v7", conversationId = "c1")))
        }

        after(h) { toggle(true) }
        after(h) { acceptConsent() }

        assertThat(h.agent.calls).containsExactly("state", "activate v7").inOrder()
        assertThat(h.shown?.granted).isTrue()
        assertThat(h.shown?.conversationId).isEqualTo("c1")
        assertThat(h.screen.isConsentPresented).isFalse()
        assertThat(h.spoken.said).isEmpty()
        assertThat(h.opened).isEmpty()
    }

    @Test
    fun `an agent that cannot reply is not turned on and the reason is said`() = check {
        val h = open { answer("activate", AgentGestureOutcome.Unavailable) }

        after(h) { acceptConsent() }

        assertThat(h.shown?.granted).isFalse()
        assertThat(h.spoken.said).containsExactly(AgentNotice.NOT_ACTIVATED)
        assertThat(h.toasts.current.value?.message).isEqualTo(AgentNotice.NOT_ACTIVATED.name)
        assertThat(h.toasts.current.value?.kind).isEqualTo(FeedbackToastKind.ERROR)
    }

    @Test
    fun `a consent text that changed is shown again and the agreement bears on the new one`() = check {
        val h = open(served = agentState(policyVersion = "v1")) {
            answer("activate", AgentGestureOutcome.PolicyChanged, Saved(agentState(granted = true, policyVersion = "v2", conversationId = "c1")))
        }
        h.agent.served = agentState(policyVersion = "v2")

        after(h) { acceptConsent() }
        assertThat(h.screen.isConsentPresented).isTrue()
        assertThat(h.shown?.granted).isFalse()
        assertThat(h.spoken.said).containsExactly(AgentNotice.POLICY_CHANGED)
        after(h) { acceptConsent() }

        assertThat(h.agent.calls).containsExactly("state", "activate v1", "state", "activate v2").inOrder()
        assertThat(h.shown?.granted).isTrue()
    }

    @Test
    fun `offline nothing leaves and it is said`() = check {
        val h = open(served = agentState(granted = true, conversationId = "c1"), online = false)

        after(h) { toggle(false) }
        after(h) { change(Tone(AgentTone.CALM)) }
        after(h) { forgetExchange() }

        assertThat(h.agent.calls).containsExactly("state")
        assertThat(h.shown).isEqualTo(agentState(granted = true, conversationId = "c1"))
        assertThat(h.spoken.said.toSet()).containsExactly(AgentNotice.OFFLINE)
    }

    @Test
    fun `turning on needs an agent that can reply, turning off never does`() = check {
        assertThat(open(served = null).screen.canSwitch).isFalse()
        assertThat(open(served = agentState(available = false)).screen.canSwitch).isFalse()
        assertThat(open(served = agentState(available = false, granted = true)).screen.canSwitch).isTrue()
        assertThat(open().screen.canSwitch).isTrue()
    }

    // Couper

    @Test
    fun `turning off does not ask`() = check {
        val h = open(served = agentState(granted = true, conversationId = "c1")) { answer("deactivate", Saved(agentState(conversationId = "c1"))) }

        after(h) { toggle(false) }

        assertThat(h.agent.calls).containsExactly("state", "deactivate v1").inOrder()
        assertThat(h.shown?.granted).isFalse()
        assertThat(h.screen.isConsentPresented).isFalse()
    }

    @Test
    fun `turning off while another gesture runs tries again once, never twice`() = check {
        val done = open(served = agentState(granted = true)) { answer("deactivate", AgentGestureOutcome.Busy, Saved(agentState())) }
        after(done) { toggle(false) }
        assertThat(done.agent.calls).containsExactly("state", "deactivate v1", "deactivate v1").inOrder()
        assertThat(done.shown?.granted).isFalse()
        assertThat(done.spoken.said).isEmpty()

        val stuck = open(served = agentState(granted = true)) {
            answer("deactivate", AgentGestureOutcome.Busy, AgentGestureOutcome.Busy, Saved(agentState()))
        }
        after(stuck) { toggle(false) }
        assertThat(stuck.agent.calls.count { it == "deactivate v1" }).isEqualTo(2)
        assertThat(stuck.spoken.said).containsExactly(AgentNotice.NOT_TURNED_OFF)
    }

    @Test
    fun `a refused turn off shows the truth`() = check {
        val h = open(served = agentState(granted = true)) { answer("deactivate", AgentGestureOutcome.Failed) }

        after(h) { toggle(false) }

        assertThat(h.shown?.granted).isTrue()
        assertThat(h.spoken.said).containsExactly(AgentNotice.NOT_TURNED_OFF)
    }

    @Test
    fun `turning off during a slow activation wins, even when the activation answers last`() = check {
        val h = open {
            hold("activate")
            answer("activate", Saved(agentState(granted = true, conversationId = "c1")))
            answer("deactivate", Saved(agentState(conversationId = "c1")))
        }

        after(h) { acceptConsent() }
        assertThat(h.shown?.granted).isTrue()
        after(h) { toggle(false) }
        assertThat(h.shown?.granted).isFalse()
        h.agent.release("activate")
        runCurrent()

        assertThat(h.shown?.granted).isFalse()
        assertThat(h.screen.requestedSwitch).isNull()
    }

    // Régler

    @Test
    fun `a setting shows at once and keeps what the gateway served`() = check {
        val funny = AgentSettings.DEFAULTS.applying(Tone(AgentTone.FUNNY))
        val h = open(served = agentState(granted = true)) {
            hold("update")
            answer("update", Saved(agentState(granted = true, settings = funny)))
        }

        after(h) { change(Tone(AgentTone.FUNNY)) }
        assertThat(h.shown?.settings?.tone).isEqualTo(AgentTone.FUNNY)
        h.agent.release("update")
        runCurrent()

        assertThat(h.shown?.settings).isEqualTo(funny)
        assertThat(h.screen.pendingChanges).isEmpty()
        assertThat(h.agent.calls).containsExactly("state", "update ${Tone(AgentTone.FUNNY)}").inOrder()
    }

    @Test
    fun `a refused setting is undone alone and the cause is said`() = check {
        val long = AgentSettings.DEFAULTS.applying(Length(AgentReplyLength.LONG))
        val causes = mapOf(
            AgentGestureOutcome.TooManyRequests to AgentNotice.TOO_MANY,
            AgentGestureOutcome.Busy to AgentNotice.BUSY,
            AgentGestureOutcome.Unavailable to AgentNotice.NOT_SAVED,
            AgentGestureOutcome.Failed to AgentNotice.NOT_SAVED,
        )

        causes.forEach { (refusal, notice) ->
            val h = open(served = agentState(granted = true, settings = long)) { answer("update", refusal) }
            after(h) { change(Tone(AgentTone.CALM)) }
            assertThat(h.shown?.settings).isEqualTo(long)
            assertThat(h.spoken.said).containsExactly(notice)
        }
    }

    @Test
    fun `the value already in place sends nothing`() = check {
        val h = open(served = agentState(granted = true))

        after(h) { change(Tone(AgentTone.FRIENDLY)) }

        assertThat(h.agent.calls).containsExactly("state")
    }

    @Test
    fun `several settings in a row go one by one and only the last of each is sent`() = check {
        val afterFirst = AgentSettings.DEFAULTS.applying(Tone(AgentTone.FUNNY))
        val afterLength = afterFirst.applying(Length(AgentReplyLength.LONG))
        val afterTone = afterLength.applying(Tone(AgentTone.DIRECT))
        val h = open(served = agentState(granted = true)) {
            hold("update")
            listOf(afterFirst, afterLength, afterTone).forEach { answer("update", Saved(agentState(granted = true, settings = it))) }
        }

        after(h) { change(Tone(AgentTone.FUNNY)) }
        after(h) { change(Tone(AgentTone.CALM)) }
        after(h) { change(Length(AgentReplyLength.LONG)) }
        after(h) { change(Tone(AgentTone.DIRECT)) }
        assertThat(h.shown?.settings).isEqualTo(afterTone)
        h.agent.release("update")
        runCurrent()

        assertThat(h.agent.calls).containsExactly(
            "state", "update ${Tone(AgentTone.FUNNY)}", "update ${Length(AgentReplyLength.LONG)}", "update ${Tone(AgentTone.DIRECT)}",
        ).inOrder()
        assertThat(h.shown?.settings).isEqualTo(afterTone)
    }

    @Test
    fun `a setting answered while turning off does not turn the agent back on`() = check {
        val h = open(served = agentState(granted = true)) {
            hold("update")
            answer("update", Saved(agentState(granted = true, settings = AgentSettings.DEFAULTS.applying(Tone(AgentTone.CALM)))))
            answer("deactivate", Saved(agentState()))
        }

        after(h) { change(Tone(AgentTone.CALM)) }
        after(h) { toggle(false) }
        h.agent.release("update")
        runCurrent()

        assertThat(h.shown?.granted).isFalse()
        assertThat(h.shown?.settings?.tone).isEqualTo(AgentTone.CALM)
    }

    // Écrire, oublier

    @Test
    fun `writing opens the conversation`() = check {
        val h = open(served = agentState(granted = true, conversationId = "c1"))

        after(h) { write() }

        assertThat(h.opened).containsExactly("c1")
        assertThat(h.agent.calls).containsExactly("state")
    }

    @Test
    fun `writing after forgetting opens a new conversation first`() = check {
        val h = open(served = agentState(granted = true)) { answer("activate", Saved(agentState(granted = true, conversationId = "c2"))) }

        after(h) { write() }

        assertThat(h.agent.calls).containsExactly("state", "activate v1").inOrder()
        assertThat(h.opened).containsExactly("c2")
    }

    @Test
    fun `writing to an agent that is off does nothing`() = check {
        val h = open(served = agentState(conversationId = "c1"))

        after(h) { write() }

        assertThat(h.screen.canWrite).isFalse()
        assertThat(h.opened).isEmpty()
        assertThat(h.agent.calls).containsExactly("state")
    }

    @Test
    fun `forgetting drops the conversation and keeps the consent and the settings`() = check {
        val calm = AgentSettings.DEFAULTS.applying(Tone(AgentTone.CALM))
        val h = open(served = agentState(granted = true, conversationId = "c1", settings = calm)) {
            hold("forget")
            answer("forget", Saved(agentState(granted = true, settings = calm)))
        }

        after(h) { forgetExchange() }
        after(h) { forgetExchange() }
        assertThat(h.screen.isForgetting).isTrue()
        assertThat(h.screen.canWrite).isFalse()
        h.agent.release("forget")
        runCurrent()

        assertThat(h.agent.calls).containsExactly("state", "forget").inOrder()
        assertThat(h.shown).isEqualTo(agentState(granted = true, settings = calm))
        assertThat(h.screen.isForgetting).isFalse()
        assertThat(h.spoken.said).containsExactly(AgentNotice.FORGOTTEN)
        assertThat(h.toasts.current.value?.kind).isEqualTo(FeedbackToastKind.SUCCESS)
    }

    @Test
    fun `a refused forgetting never claims the exchange is forgotten`() = check {
        val h = open(served = agentState(granted = true, conversationId = "c1")) { answer("forget", AgentGestureOutcome.Failed) }

        after(h) { forgetExchange() }

        assertThat(h.shown?.conversationId).isEqualTo("c1")
        assertThat(h.screen.isForgetting).isFalse()
        assertThat(h.spoken.said).containsExactly(AgentNotice.NOT_FORGOTTEN)
    }

    // L'écran et le compte se ferment

    @Test
    fun `a gesture made before leaving the screen still ends and is remembered`() = check {
        val store = InMemoryPreferenceSnapshotStore()
        val h = open(served = agentState(granted = true), store = store) {
            hold("deactivate")
            answer("deactivate", AgentGestureOutcome.Busy, Saved(agentState()))
        }

        after(h) { toggle(false) }
        h.vm.viewModelScope.cancel()
        h.agent.release("deactivate")
        runCurrent()

        assertThat(h.agent.calls.count { it == "deactivate v1" }).isEqualTo(2)
        assertThat(open(served = null, store = store).shown?.granted).isFalse()
    }

    @Test
    fun `an answer that lands after the account closed is neither said nor kept`() = check {
        val store = InMemoryPreferenceSnapshotStore()
        val h = open(served = agentState(granted = true, conversationId = "c1"), store = store) {
            hold("forget")
            answer("forget", Saved(agentState(granted = true)))
        }
        after(h) { forgetExchange() }

        h.fence.close { store.clearAll() }
        h.account = "u2"
        h.agent.release("forget")
        runCurrent()

        assertThat(h.spoken.said).isEmpty()
        assertThat(h.toasts.current.value).isNull()
        assertThat(open(served = null, store = store, account = "u1").shown).isNull()
        assertThat(open(served = null, store = store, account = "u2").shown).isNull()
    }
}
