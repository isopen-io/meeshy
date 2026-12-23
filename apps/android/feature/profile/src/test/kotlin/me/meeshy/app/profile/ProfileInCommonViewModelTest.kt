package me.meeshy.app.profile

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.model.profile.InCommonAccess
import me.meeshy.sdk.model.profile.InCommonDigest
import me.meeshy.sdk.model.profile.InCommonList
import me.meeshy.sdk.model.profile.InCommonMedia
import me.meeshy.sdk.model.profile.InCommonMediaKind
import me.meeshy.sdk.model.profile.InCommonMediaPart
import me.meeshy.sdk.model.profile.UserInCommon
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.user.UserInCommonRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ProfileInCommonViewModelTest {

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private val repository: UserInCommonRepository = mockk()

    private fun viewModel() = ProfileInCommonViewModel(repository, work = Dispatchers.Main)

    private fun inCommon(id: String, communities: Int) = UserInCommon(
        id = id,
        communities = InCommonList(InCommonAccess.Open, communities, emptyList()),
    )

    @Test
    fun `la lecture rangee se peint aussitot sans attendre le reseau`() = runTest {
        val gate = CompletableDeferred<NetworkResult<UserInCommon>>()
        every { repository.cached("u2") } returns inCommon("u2", communities = 1)
        coEvery { repository.fetch("u2") } coAnswers { gate.await() }
        val vm = viewModel()

        vm.load("u2")

        assertThat(vm.state.value.inCommon?.communities?.shownTotal).isEqualTo(1)
    }

    @Test
    fun `la lecture servie remplace la lecture rangee en silence`() = runTest {
        every { repository.cached("u2") } returns inCommon("u2", communities = 1)
        coEvery { repository.fetch("u2") } returns NetworkResult.Success(inCommon("u2", communities = 4))
        val vm = viewModel()

        vm.load("u2")

        assertThat(vm.state.value.inCommon?.communities?.shownTotal).isEqualTo(4)
    }

    @Test
    fun `un echec garde ce qui est a l'ecran`() = runTest {
        every { repository.cached("u2") } returns inCommon("u2", communities = 1)
        coEvery { repository.fetch("u2") } returns NetworkResult.Failure(ApiError(message = "offline"))
        val vm = viewModel()

        vm.load("u2")

        assertThat(vm.state.value.inCommon?.communities?.shownTotal).isEqualTo(1)
    }

    @Test
    fun `sans cache ni reseau il n'y a rien a montrer et pas de faux vide`() = runTest {
        every { repository.cached("u2") } returns null
        coEvery { repository.fetch("u2") } throws IOException("offline")
        val vm = viewModel()

        vm.load("u2")

        assertThat(vm.state.value.inCommon).isNull()
        assertThat(InCommonDigest.resolve(conversations = 0, inCommon = vm.state.value.inCommon)).isNull()
    }

    @Test
    fun `la lecture d'une autre personne n'est jamais montree`() = runTest {
        val gate = CompletableDeferred<NetworkResult<UserInCommon>>()
        every { repository.cached("u2") } returns inCommon("u2", communities = 2)
        every { repository.cached("u3") } returns null
        coEvery { repository.fetch("u2") } returns NetworkResult.Success(inCommon("u2", communities = 2))
        coEvery { repository.fetch("u3") } coAnswers { gate.await() }
        val vm = viewModel()
        vm.load("u2")

        vm.load("u3")

        assertThat(vm.state.value.userId).isEqualTo("u3")
        assertThat(vm.state.value.inCommon).isNull()
    }

    @Test
    fun `recharger la meme fiche ne relit pas le reseau sauf force`() = runTest {
        every { repository.cached("u2") } returns null
        coEvery { repository.fetch("u2") } returns NetworkResult.Success(inCommon("u2", communities = 1))
        val vm = viewModel()

        vm.load("u2")
        vm.load("u2")
        vm.load("u2", force = true)

        coVerify(exactly = 2) { repository.fetch("u2") }
    }

    @Test
    fun `un echec laisse la fiche relisable`() = runTest {
        every { repository.cached("u2") } returns null
        coEvery { repository.fetch("u2") } returnsMany listOf(
            NetworkResult.Failure(ApiError(message = "offline")),
            NetworkResult.Success(inCommon("u2", communities = 3)),
        )
        val vm = viewModel()

        vm.load("u2")
        vm.load("u2")

        assertThat(vm.state.value.inCommon?.communities?.shownTotal).isEqualTo(3)
    }

    @Test
    fun `le filtre choisi n'est garde que s'il est servi`() = runTest {
        val media = InCommonMediaPart(
            InCommonAccess.Open,
            mapOf(InCommonMediaKind.IMAGE to 3, InCommonMediaKind.VIDEO to 1),
            emptyList(),
        )
        val digest = checkNotNull(InCommonDigest.resolve(0, UserInCommon("u2", media = media)))

        assertThat(ProfileInCommonState(filter = null).shownFilter(digest)).isEqualTo(InCommonMediaKind.IMAGE)
        assertThat(ProfileInCommonState(filter = InCommonMediaKind.VIDEO).shownFilter(digest)).isEqualTo(InCommonMediaKind.VIDEO)
        assertThat(ProfileInCommonState(filter = InCommonMediaKind.AUDIO).shownFilter(digest)).isEqualTo(InCommonMediaKind.IMAGE)
    }

    private fun withMedia(id: String, counts: Map<InCommonMediaKind, Int>, items: List<InCommonMedia>) =
        UserInCommon(id = id, media = InCommonMediaPart(InCommonAccess.Open, counts, items))

    private val image = InCommonMedia(id = "i1", kind = InCommonMediaKind.IMAGE)
    private val video = InCommonMedia(id = "v1", kind = InCommonMediaKind.VIDEO)

    @Test
    fun `choisir un type que la premiere page ne couvre pas demande sa page au serveur`() = runTest {
        every { repository.cached("u2") } returns null
        coEvery { repository.fetch("u2") } returns NetworkResult.Success(
            withMedia("u2", mapOf(InCommonMediaKind.IMAGE to 1, InCommonMediaKind.VIDEO to 4), listOf(image)),
        )
        coEvery { repository.fetchMediaPage("u2", InCommonMediaKind.VIDEO) } returns NetworkResult.Success(listOf(video))
        val vm = viewModel()
        vm.load("u2")

        vm.select(InCommonMediaKind.VIDEO)

        val state = vm.state.value
        val digest = checkNotNull(InCommonDigest.resolve(0, state.inCommon))
        assertThat(state.shownFilter(digest)).isEqualTo(InCommonMediaKind.VIDEO)
        assertThat(state.media(InCommonMediaKind.VIDEO, digest)).containsExactly(video)
    }

    @Test
    fun `un type que la premiere page couvre deja ne relit pas le reseau`() = runTest {
        every { repository.cached("u2") } returns null
        coEvery { repository.fetch("u2") } returns NetworkResult.Success(
            withMedia("u2", mapOf(InCommonMediaKind.IMAGE to 1, InCommonMediaKind.VIDEO to 1), listOf(image, video)),
        )
        val vm = viewModel()
        vm.load("u2")

        vm.select(InCommonMediaKind.VIDEO)
        vm.select(InCommonMediaKind.IMAGE)

        coVerify(exactly = 0) { repository.fetchMediaPage(any(), any()) }
        val digest = checkNotNull(InCommonDigest.resolve(0, vm.state.value.inCommon))
        assertThat(vm.state.value.media(InCommonMediaKind.VIDEO, digest)).containsExactly(video)
    }

    @Test
    fun `une page en route ne se redemande pas et un echec garde la premiere page`() = runTest {
        val gate = CompletableDeferred<NetworkResult<List<InCommonMedia>>>()
        every { repository.cached("u2") } returns null
        coEvery { repository.fetch("u2") } returns NetworkResult.Success(
            withMedia("u2", mapOf(InCommonMediaKind.IMAGE to 1, InCommonMediaKind.VIDEO to 4), listOf(image, video)),
        )
        coEvery { repository.fetchMediaPage("u2", InCommonMediaKind.VIDEO) } coAnswers { gate.await() }
        val vm = viewModel()
        vm.load("u2")

        vm.select(InCommonMediaKind.VIDEO)
        vm.select(InCommonMediaKind.VIDEO)
        gate.complete(NetworkResult.Failure(ApiError(message = "offline")))

        coVerify(exactly = 1) { repository.fetchMediaPage("u2", InCommonMediaKind.VIDEO) }
        val digest = checkNotNull(InCommonDigest.resolve(0, vm.state.value.inCommon))
        assertThat(vm.state.value.media(InCommonMediaKind.VIDEO, digest)).containsExactly(video)
    }

    @Test
    fun `la page d'une autre personne n'est jamais montree`() = runTest {
        val gate = CompletableDeferred<NetworkResult<List<InCommonMedia>>>()
        every { repository.cached(any()) } returns null
        coEvery { repository.fetch("u2") } returns NetworkResult.Success(
            withMedia("u2", mapOf(InCommonMediaKind.VIDEO to 4), emptyList()),
        )
        coEvery { repository.fetch("u3") } returns NetworkResult.Success(
            withMedia("u3", mapOf(InCommonMediaKind.VIDEO to 4), emptyList()),
        )
        coEvery { repository.fetchMediaPage("u2", InCommonMediaKind.VIDEO) } coAnswers { gate.await() }
        val vm = viewModel()
        vm.load("u2")
        vm.select(InCommonMediaKind.VIDEO)

        vm.load("u3")
        gate.complete(NetworkResult.Success(listOf(video)))

        val digest = checkNotNull(InCommonDigest.resolve(0, vm.state.value.inCommon))
        assertThat(vm.state.value.userId).isEqualTo("u3")
        assertThat(vm.state.value.media(InCommonMediaKind.VIDEO, digest)).isEmpty()
    }

    @Test
    fun `la lecture servie et sa page de medias se decodent hors du fil principal`() = runTest {
        val worker = java.util.concurrent.Executors.newSingleThreadExecutor { Thread(it, "profil-travail") }
        val readOn = mutableListOf<String>()
        every { repository.cached("u2") } returns null
        coEvery { repository.fetch("u2") } coAnswers {
            readOn += Thread.currentThread().name.substringBefore(" @")
            NetworkResult.Success(
                UserInCommon(
                    id = "u2",
                    media = InCommonMediaPart(InCommonAccess.Open, mapOf(InCommonMediaKind.VIDEO to 2), emptyList()),
                ),
            )
        }
        coEvery { repository.fetchMediaPage("u2", InCommonMediaKind.VIDEO) } coAnswers {
            readOn += Thread.currentThread().name.substringBefore(" @")
            NetworkResult.Success(emptyList())
        }
        val vm = ProfileInCommonViewModel(repository, work = worker.asCoroutineDispatcher())
        try {
            vm.load("u2")
            vm.state.first { it.inCommon != null }
            vm.select(InCommonMediaKind.VIDEO)
            vm.state.first { InCommonMediaKind.VIDEO in it.pages }
            assertThat(readOn).containsExactly("profil-travail", "profil-travail")
        } finally {
            worker.finishWith(vm)
        }
    }
}
