package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.game.GameGroupChallengeServiceProviding
import me.meeshy.sdk.game.GroupChallengeLiveProviding
import me.meeshy.sdk.game.GroupChallengeOutcome
import me.meeshy.sdk.game.InMemoryGameDevicePrefsStore
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.conversationinfo.ConversationTypeKind
import me.meeshy.sdk.model.game.GroupChallengeChoiceFailure
import me.meeshy.sdk.model.game.GroupChallengeOffer
import me.meeshy.sdk.model.game.GroupChallengeProgress
import me.meeshy.sdk.model.game.GroupChallengeProgressView
import me.meeshy.sdk.model.game.GroupChallengeRefusal
import me.meeshy.sdk.model.game.GroupChallengeView
import me.meeshy.sdk.model.game.GroupChallengeWeek
import me.meeshy.sdk.model.game.pages.GameDevicePrefs
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.session.SessionRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

/** La section « Défi du groupe » de la fiche Conversation sur Android (#21074), iso de `ConversationGroupChallengeModel` iOS. */
class ConversationGroupChallengeViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() = Dispatchers.resetMain()

    private val messages = GroupChallengeOffer("group-messages", partTarget = 20, commonTarget = 60)
    private val voice = GroupChallengeOffer("group-voice", partTarget = 3, commonTarget = 9)
    private val open = GroupChallengeWeek("2026-11-30", eligible = true, proposals = listOf(messages, voice), chosen = null)

    private class FakeService(
        var week: GroupChallengeOutcome,
        var choice: suspend () -> GroupChallengeOutcome = { GroupChallengeOutcome.Failed },
    ) : GameGroupChallengeServiceProviding {
        var fetches = 0
        val chosen = mutableListOf<String>()

        override suspend fun fetchGroupChallengeWeek(conversationId: String): GroupChallengeOutcome {
            fetches += 1
            return week
        }

        override suspend fun chooseGroupChallenge(conversationId: String, templateKey: String, requestId: String): GroupChallengeOutcome {
            chosen += templateKey
            return choice()
        }
    }

    private class FakeLive : GroupChallengeLiveProviding {
        override val progressed = MutableSharedFlow<String>(extraBufferCapacity = 8)
        override val reconnected = MutableSharedFlow<Unit>(extraBufferCapacity = 8)
    }

    private class Fixture(
        val vm: ConversationGroupChallengeViewModel,
        val service: FakeService,
        val network: InMemoryNetworkMonitor,
        val prefs: InMemoryGameDevicePrefsStore,
        val live: FakeLive,
    )

    private fun fixture(
        service: FakeService = FakeService(GroupChallengeOutcome.Done(open)),
        memory: GroupChallengeWeekMemory = GroupChallengeWeekMemory(),
        hidden: Boolean = false,
        user: MeeshyUser? = MeeshyUser(id = "me", username = "me", isAnonymous = false),
    ): Fixture {
        val session = mockk<SessionRepository>(relaxed = true)
        every { session.currentUser } returns MutableStateFlow(user)
        val prefs = InMemoryGameDevicePrefsStore(GameDevicePrefs(hidden = hidden))
        val network = InMemoryNetworkMonitor()
        val live = FakeLive()
        return Fixture(ConversationGroupChallengeViewModel(service, prefs, session, network, memory, live), service, network, prefs, live)
    }

    @Test
    fun `un membre d'un groupe voit les defis proposes de la semaine`() = runTest(dispatcher) {
        val f = fixture()

        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()

        assertThat(f.vm.state.value.view).isEqualTo(GroupChallengeView.Choose(listOf(messages, voice)))
    }

    @Test
    fun `rien n'est demande hors d'un groupe, sous Jeu masque, ni sans compte`() = runTest(dispatcher) {
        listOf(
            fixture() to ConversationTypeKind.DIRECT,
            fixture(hidden = true) to ConversationTypeKind.GROUP,
            fixture(user = null) to ConversationTypeKind.GROUP,
            fixture(user = MeeshyUser(id = "guest", username = "guest", isAnonymous = true)) to ConversationTypeKind.GROUP,
        ).forEach { (f, kind) ->
            f.vm.start("c1", kind)
            advanceUntilIdle()

            assertThat(f.vm.state.value.view).isEqualTo(GroupChallengeView.Hidden)
            assertThat(f.service.fetches).isEqualTo(0)
        }
    }

    @Test
    fun `masquer le jeu retire la section aussitot`() = runTest(dispatcher) {
        val f = fixture()
        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()

        f.prefs.set(hidden = true)
        advanceUntilIdle()

        assertThat(f.vm.state.value.view).isEqualTo(GroupChallengeView.Hidden)
    }

    @Test
    fun `une semaine deja lue se peint avant la reponse, puis se revalide`() = runTest(dispatcher) {
        val memory = GroupChallengeWeekMemory()
        fixture(memory = memory).also { it.vm.start("c1", ConversationTypeKind.GROUP) }
        advanceUntilIdle()

        val pending = CompletableDeferred<GroupChallengeOutcome>()
        val slow = object : GameGroupChallengeServiceProviding {
            override suspend fun fetchGroupChallengeWeek(conversationId: String) = pending.await()
            override suspend fun chooseGroupChallenge(conversationId: String, templateKey: String, requestId: String) =
                GroupChallengeOutcome.Failed
        }
        val session = mockk<SessionRepository>(relaxed = true)
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me"))
        val vm = ConversationGroupChallengeViewModel(slow, InMemoryGameDevicePrefsStore(), session, InMemoryNetworkMonitor(), memory, FakeLive())

        vm.start("c1", ConversationTypeKind.GROUP)
        runCurrent()
        assertThat(vm.state.value.view).isEqualTo(GroupChallengeView.Choose(listOf(messages, voice)))

        pending.complete(GroupChallengeOutcome.Done(open.copy(chosen = voice)))
        advanceUntilIdle()
        assertThat(vm.state.value.view).isEqualTo(GroupChallengeView.Chosen(voice))
    }

    @Test
    fun `le choix parait aussitot, puis la semaine servie le confirme`() = runTest(dispatcher) {
        val answer = CompletableDeferred<GroupChallengeOutcome>()
        val f = fixture(FakeService(GroupChallengeOutcome.Done(open), choice = { answer.await() }))
        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()

        f.vm.choose("group-voice")
        runCurrent()
        assertThat(f.vm.state.value.view).isEqualTo(
            GroupChallengeView.Chosen(
                voice,
                GroupChallengeProgressView(total = 0, commonTarget = 9, mine = 0, partTarget = 3, ratio = 0.0, done = false, sign = false),
            ),
        )
        assertThat(f.vm.state.value.busy).isTrue()

        answer.complete(GroupChallengeOutcome.Done(open.copy(proposals = emptyList(), chosen = voice)))
        advanceUntilIdle()
        assertThat(f.vm.state.value.view).isEqualTo(GroupChallengeView.Chosen(voice))
        assertThat(f.vm.state.value.busy).isFalse()
        assertThat(f.service.chosen).containsExactly("group-voice")
    }

    @Test
    fun `un refus remet la semaine d'avant et dit sa raison`() = runTest(dispatcher) {
        val f = fixture(FakeService(GroupChallengeOutcome.Done(open), choice = { GroupChallengeOutcome.Refused(GroupChallengeRefusal.NOT_OFFERED) }))
        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()

        f.vm.choose("group-voice")
        advanceUntilIdle()

        assertThat(f.vm.state.value.view).isEqualTo(GroupChallengeView.Choose(listOf(messages, voice)))
        assertThat(f.vm.state.value.feedback).isEqualTo(GroupChallengeChoiceFailure.Refused(GroupChallengeRefusal.NOT_OFFERED))
    }

    @Test
    fun `deja choisi relit la semaine pour montrer le defi retenu`() = runTest(dispatcher) {
        val service = FakeService(GroupChallengeOutcome.Done(open), choice = { GroupChallengeOutcome.Refused(GroupChallengeRefusal.ALREADY_CHOSEN) })
        val f = fixture(service)
        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()
        service.week = GroupChallengeOutcome.Done(open.copy(chosen = messages))

        f.vm.choose("group-voice")
        advanceUntilIdle()

        assertThat(f.vm.state.value.view).isEqualTo(GroupChallengeView.Chosen(messages))
        assertThat(f.vm.state.value.feedback).isEqualTo(GroupChallengeChoiceFailure.Refused(GroupChallengeRefusal.ALREADY_CHOSEN))
    }

    @Test
    fun `un echec qui n'est pas un refus dit de reessayer`() = runTest(dispatcher) {
        val f = fixture(FakeService(GroupChallengeOutcome.Done(open), choice = { GroupChallengeOutcome.Offline }))
        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()

        f.vm.choose("group-voice")
        advanceUntilIdle()

        assertThat(f.vm.state.value.week).isEqualTo(open)
        assertThat(f.vm.state.value.feedback).isEqualTo(GroupChallengeChoiceFailure.Other)
    }

    @Test
    fun `hors ligne, rien ne part`() = runTest(dispatcher) {
        val f = fixture()
        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()
        f.network.simulateOffline()
        advanceUntilIdle()

        f.vm.choose("group-voice")
        advanceUntilIdle()

        assertThat(f.vm.state.value.online).isFalse()
        assertThat(f.service.chosen).isEmpty()
        assertThat(f.vm.state.value.view).isEqualTo(GroupChallengeView.Choose(listOf(messages, voice)))
    }
    private val chosenWeek = open.copy(
        chosen = voice,
        progress = GroupChallengeProgress(total = 4, mine = 1, commonTarget = 9, done = false, sign = false),
    )

    @Test
    fun `l'avancee annoncee de cette conversation se relit dans la fiche ouverte`() = runTest(dispatcher) {
        val f = fixture(service = FakeService(GroupChallengeOutcome.Done(chosenWeek)))
        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()
        val moved = chosenWeek.copy(progress = chosenWeek.progress!!.copy(total = 9, done = true))
        f.service.week = GroupChallengeOutcome.Done(moved)

        f.live.progressed.emit("c1")
        advanceUntilIdle()

        assertThat(f.service.fetches).isEqualTo(2)
        assertThat(f.vm.state.value.week).isEqualTo(moved)
    }

    @Test
    fun `l'avancee d'une autre conversation ne relit rien`() = runTest(dispatcher) {
        val f = fixture()
        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()

        f.live.progressed.emit("c2")
        advanceUntilIdle()

        assertThat(f.service.fetches).isEqualTo(1)
    }

    @Test
    fun `sous Jeu masque ou hors d'un groupe, une avancee annoncee ne relit rien`() = runTest(dispatcher) {
        listOf(
            fixture(hidden = true) to ConversationTypeKind.GROUP,
            fixture() to ConversationTypeKind.DIRECT,
        ).forEach { (f, kind) ->
            f.vm.start("c1", kind)
            advanceUntilIdle()

            f.live.progressed.emit("c1")
            f.live.reconnected.emit(Unit)
            advanceUntilIdle()

            assertThat(f.service.fetches).isEqualTo(0)
        }
    }

    @Test
    fun `une reconnexion rattrape l'avancee faite pendant la coupure`() = runTest(dispatcher) {
        val f = fixture(service = FakeService(GroupChallengeOutcome.Done(chosenWeek)))
        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()
        val moved = chosenWeek.copy(progress = chosenWeek.progress!!.copy(total = 6))
        f.service.week = GroupChallengeOutcome.Done(moved)

        f.live.reconnected.emit(Unit)
        advanceUntilIdle()

        assertThat(f.vm.state.value.week).isEqualTo(moved)
    }

    @Test
    fun `un choix en cours n'est pas ecrase par une avancee annoncee`() = runTest(dispatcher) {
        val answer = CompletableDeferred<GroupChallengeOutcome>()
        val f = fixture(service = FakeService(GroupChallengeOutcome.Done(open), choice = { answer.await() }))
        f.vm.start("c1", ConversationTypeKind.GROUP)
        advanceUntilIdle()
        f.vm.choose("group-voice")
        runCurrent()

        f.live.progressed.emit("c1")
        advanceUntilIdle()

        assertThat(f.service.fetches).isEqualTo(1)
        assertThat(f.vm.state.value.week?.chosen).isEqualTo(voice)
        answer.complete(GroupChallengeOutcome.Done(chosenWeek))
        advanceUntilIdle()
        assertThat(f.vm.state.value.week).isEqualTo(chosenWeek)
    }
}
