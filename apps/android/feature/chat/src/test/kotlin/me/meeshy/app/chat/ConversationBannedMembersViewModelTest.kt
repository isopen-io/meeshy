package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.conversation.BannedParticipantsReading
import me.meeshy.sdk.model.BannedParticipant
import me.meeshy.sdk.model.MemberRole
import me.meeshy.sdk.model.MembershipWithheld
import me.meeshy.sdk.model.ParticipantBannedEvent
import me.meeshy.sdk.model.ParticipantUnbanOutcome
import me.meeshy.sdk.model.ParticipantUnbannedEvent
import me.meeshy.sdk.model.UnbanWithheldReason
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.socket.MessageSocketManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/** #23697 — la section « Bannis » de la feuille des membres Android : lue par un modérateur, levée optimiste. */
@OptIn(ExperimentalCoroutinesApi::class)
class ConversationBannedMembersViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun row(id: String, canLift: Boolean = true) =
        BannedParticipant(participantId = id, displayName = "Name $id", canLift = canLift)

    private fun reading(
        list: NetworkResult<List<BannedParticipant>> = NetworkResult.Success(listOf(row("a"), row("b"), row("c"))),
        lift: NetworkResult<ParticipantUnbanOutcome> = NetworkResult.Success(ParticipantUnbanOutcome(membershipRestored = true)),
    ): BannedParticipantsReading = mockk<BannedParticipantsReading>().also {
        coEvery { it.list(any()) } returns list
        coEvery { it.lift(any(), any()) } returns lift
    }

    private fun socket(
        banned: MutableSharedFlow<ParticipantBannedEvent> = MutableSharedFlow(),
        unbanned: MutableSharedFlow<ParticipantUnbannedEvent> = MutableSharedFlow(),
    ): MessageSocketManager = mockk<MessageSocketManager>(relaxed = true).also {
        every { it.participantBanned } returns banned
        every { it.participantUnbanned } returns unbanned
    }

    private fun viewModel(reading: BannedParticipantsReading = reading(), socket: MessageSocketManager = socket()) =
        ConversationBannedMembersViewModel(reading, socket)

    private val failure = NetworkResult.Failure(ApiError(message = "down", code = "HTTP_500", httpStatus = 500))

    @Test
    fun `a moderator reads the served banned list`() = runTest {
        val vm = viewModel()

        vm.bind("c1", MemberRole.MODERATOR)
        advanceUntilIdle()

        assertThat(vm.state.value.banned.map { it.participantId }).containsExactly("a", "b", "c").inOrder()
    }

    @Test
    fun `a plain member never asks for the banned list`() = runTest {
        val reading = reading()
        val vm = viewModel(reading)

        vm.bind("c1", MemberRole.MEMBER)
        advanceUntilIdle()

        assertThat(vm.state.value.banned).isEmpty()
        coVerify(exactly = 0) { reading.list(any()) }
    }

    @Test
    fun `a role learnt late opens the list once, and rebinding the same moderator does not re-read`() = runTest {
        val reading = reading()
        val vm = viewModel(reading)

        vm.bind("c1", MemberRole.MEMBER)
        vm.bind("c1", MemberRole.ADMIN)
        advanceUntilIdle()
        vm.bind("c1", MemberRole.ADMIN)
        advanceUntilIdle()

        assertThat(vm.state.value.banned).hasSize(3)
        coVerify(exactly = 1) { reading.list("c1") }
    }

    @Test
    fun `a failed read keeps the list already on screen, without an alert`() = runTest {
        val reading = reading()
        val vm = viewModel(reading)
        vm.bind("c1", MemberRole.MODERATOR)
        advanceUntilIdle()

        coEvery { reading.list(any()) } returns failure
        vm.reload()
        advanceUntilIdle()

        assertThat(vm.state.value.banned).hasSize(3)
        assertThat(vm.state.value.liftFailed).isFalse()
    }

    @Test
    fun `lifting removes the row at once and sends its participant row`() = runTest {
        val reading = reading()
        val gate = CompletableDeferred<NetworkResult<ParticipantUnbanOutcome>>()
        coEvery { reading.lift("c1", "b") } coAnswers { gate.await() }
        val vm = viewModel(reading)
        vm.bind("c1", MemberRole.MODERATOR)
        advanceUntilIdle()

        vm.lift(row("b"))
        advanceUntilIdle()

        assertThat(vm.state.value.banned.map { it.participantId }).containsExactly("a", "c").inOrder()
        coVerify(exactly = 1) { reading.lift("c1", "b") }
        gate.complete(NetworkResult.Success(ParticipantUnbanOutcome(membershipRestored = true)))
    }

    @Test
    fun `a refused lift puts the row back where it was and says so`() = runTest {
        val reading = reading(lift = failure)
        val vm = viewModel(reading)
        vm.bind("c1", MemberRole.MODERATOR)
        advanceUntilIdle()
        coEvery { reading.list(any()) } returns failure

        vm.lift(row("b"))
        advanceUntilIdle()

        assertThat(vm.state.value.banned.map { it.participantId }).containsExactly("a", "b", "c").inOrder()
        assertThat(vm.state.value.liftFailed).isTrue()
        vm.dismissLiftFailure()
        assertThat(vm.state.value.liftFailed).isFalse()
    }

    @Test
    fun `a row the reader may not lift sends nothing`() = runTest {
        val reading = reading(list = NetworkResult.Success(listOf(row("a", canLift = false))))
        val vm = viewModel(reading)
        vm.bind("c1", MemberRole.MODERATOR)
        advanceUntilIdle()

        vm.lift(row("a", canLift = false))
        advanceUntilIdle()

        assertThat(vm.state.value.banned).hasSize(1)
        coVerify(exactly = 0) { reading.lift(any(), any()) }
    }

    @Test
    fun `a lift that withheld membership tells the moderator why, until dismissed`() = runTest {
        val outcome = ParticipantUnbanOutcome(
            membershipRestored = false,
            membershipWithheld = MembershipWithheld("CONVERSATION_CLOSED", "closed"),
        )
        val vm = viewModel(reading(lift = NetworkResult.Success(outcome)))
        vm.bind("c1", MemberRole.MODERATOR)
        advanceUntilIdle()

        vm.lift(row("a"))
        advanceUntilIdle()

        assertThat(vm.state.value.notice?.reason).isEqualTo(UnbanWithheldReason.CONVERSATION_CLOSED)
        vm.dismissNotice()
        assertThat(vm.state.value.notice).isNull()
    }

    @Test
    fun `a ban or a lift seen live in this conversation re-reads the list, another conversation's does not`() = runTest {
        val reading = reading()
        val banned = MutableSharedFlow<ParticipantBannedEvent>()
        val unbanned = MutableSharedFlow<ParticipantUnbannedEvent>()
        val vm = viewModel(reading, socket(banned, unbanned))
        vm.bind("c1", MemberRole.MODERATOR)
        advanceUntilIdle()

        banned.emit(ParticipantBannedEvent(conversationId = "c2", userId = "u9"))
        advanceUntilIdle()
        banned.emit(ParticipantBannedEvent(conversationId = "c1", userId = "u9"))
        advanceUntilIdle()
        unbanned.emit(ParticipantUnbannedEvent(conversationId = "c1", userId = "u9"))
        advanceUntilIdle()

        coVerify(exactly = 3) { reading.list("c1") }
    }

    @Test
    fun `a moderator who loses the rank no longer sees the banned list`() = runTest {
        val vm = viewModel()
        vm.bind("c1", MemberRole.MODERATOR)
        advanceUntilIdle()

        vm.bind("c1", MemberRole.MEMBER)
        advanceUntilIdle()

        assertThat(vm.state.value.banned).isEmpty()
    }
}
