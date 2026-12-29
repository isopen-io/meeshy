package me.meeshy.app.profile

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.media.MediaRepository
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.ImageUploadTarget
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.SessionTransitionFlags
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.session.SignedInIdentityStore
import me.meeshy.sdk.user.UserRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * Behavioural coverage of [AvatarBannerUploadViewModel] — the pick → upload → link
 * orchestration for a profile avatar/banner (feature-parity §K). Drives intents and
 * asserts the public `state` + the repository/session collaborators: an invalid pick
 * never touches the network, a valid one uploads then confirms the right endpoint,
 * the returned URL paints optimistically before the confirm and rolls back on
 * failure, and a second pick mid-flight is dropped.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AvatarBannerUploadViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    private fun user(id: String = "u1", avatar: String? = "old-avatar", banner: String? = "old-banner") =
        MeeshyUser(id = id, username = "alice", avatar = avatar, banner = banner)

    private fun item(bytes: ByteArray = ByteArray(1_000), mime: String = "image/jpeg") =
        MediaUploadItem(bytes = bytes, fileName = "pic.jpg", mimeType = mime)

    private fun uploaded(url: String) = UploadedMedia(
        id = "m1",
        url = url,
        mimeType = "image/jpeg",
        fileSize = 1L,
        width = null,
        height = null,
        durationMs = null,
        thumbnailUrl = null,
    )

    private fun failure() = NetworkResult.Failure(ApiError(message = "boom", code = "NETWORK"))

    /** La vraie session, réseau excepté ; [adopts] garde chaque identité que l'envoi y a publiée, dans l'ordre. */
    private class SessionFixture(initial: MeeshyUser?) {
        val adopts = mutableListOf<MeeshyUser>()
        private var recording = false
        private val identities = object : SignedInIdentityStore {
            override suspend fun recall(userId: String): MeeshyUser? = null

            override fun remember(user: MeeshyUser) {
                if (recording) adopts += user
            }
        }
        val repository = SessionRepository(
            authApi = mockk<AuthApi>(),
            tokenStore = InMemoryTokenStore(),
            transition = SessionTransitionFlags(),
            identities = identities,
        )
        val flow: StateFlow<MeeshyUser?> = repository.currentUser

        init {
            switchTo(initial)
        }

        /** Le compte change hors de l'envoi : connexion, bascule ou déconnexion. */
        fun switchTo(user: MeeshyUser?) {
            recording = false
            if (user == null) repository.clear() else repository.adopt(user)
            recording = true
        }
    }

    private fun vm(
        media: MediaRepository,
        userRepo: UserRepository,
        session: SessionRepository,
        fence: AccountFence = AccountFence({ session.currentUser.value?.id }, SessionTransitionFlags()),
    ) = AvatarBannerUploadViewModel(media, userRepo, session, fence)

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    @Test
    fun pickingAnEmptyFile_setsEmptyError_andNeverUploads() = runTest(dispatcher) {
        val media = mockk<MediaRepository>(relaxed = true)
        val vm = vm(media, mockk(relaxed = true), SessionFixture(user()).repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item(bytes = ByteArray(0)))
        advanceUntilIdle()

        assertThat(vm.state.value.error).isEqualTo(ImageUploadError.EMPTY)
        assertThat(vm.state.value.uploading).isNull()
        coVerify(exactly = 0) { media.upload(any()) }
    }

    @Test
    fun pickingAVideo_setsUnsupportedTypeError_andNeverUploads() = runTest(dispatcher) {
        val media = mockk<MediaRepository>(relaxed = true)
        val vm = vm(media, mockk(relaxed = true), SessionFixture(user()).repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item(mime = "video/mp4"))
        advanceUntilIdle()

        assertThat(vm.state.value.error).isEqualTo(ImageUploadError.UNSUPPORTED_TYPE)
        coVerify(exactly = 0) { media.upload(any()) }
    }

    @Test
    fun pickingAnOversizeAvatar_setsTooLargeError_andNeverUploads() = runTest(dispatcher) {
        val media = mockk<MediaRepository>(relaxed = true)
        val vm = vm(media, mockk(relaxed = true), SessionFixture(user()).repository)
        val overCeiling = ByteArray((ImageUploadTarget.AVATAR.maxBytes + 1).toInt())

        vm.onImagePicked(ImageUploadTarget.AVATAR, item(bytes = overCeiling))
        advanceUntilIdle()

        assertThat(vm.state.value.error).isEqualTo(ImageUploadError.TOO_LARGE)
        coVerify(exactly = 0) { media.upload(any()) }
    }

    @Test
    fun pickingAValidAvatar_uploadsThenConfirmsAvatar_andAdoptsTheServerUser() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/a.jpg")))
        val userRepo = mockk<UserRepository>(relaxed = true)
        val serverUser = user(avatar = "https://cdn/a.jpg")
        coEvery { userRepo.updateAvatar(any()) } returns NetworkResult.Success(serverUser)
        val session = SessionFixture(user())
        val vm = vm(media, userRepo, session.repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()

        coVerify(exactly = 1) { media.upload(any()) }
        coVerify(exactly = 1) { userRepo.updateAvatar("https://cdn/a.jpg") }
        coVerify(exactly = 0) { userRepo.updateBanner(any()) }
        assertThat(vm.state.value.uploading).isNull()
        assertThat(vm.state.value.error).isNull()
        assertThat(session.flow.value).isEqualTo(serverUser)
    }

    @Test
    fun pickingAValidBanner_routesToUpdateBanner() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/b.jpg")))
        val userRepo = mockk<UserRepository>(relaxed = true)
        coEvery { userRepo.updateBanner(any()) } returns NetworkResult.Success(user(banner = "https://cdn/b.jpg"))
        val vm = vm(media, userRepo, SessionFixture(user()).repository)

        vm.onImagePicked(ImageUploadTarget.BANNER, item())
        advanceUntilIdle()

        coVerify(exactly = 1) { userRepo.updateBanner("https://cdn/b.jpg") }
        coVerify(exactly = 0) { userRepo.updateAvatar(any()) }
    }

    @Test
    fun theUploadedUrlPaintsOptimistically_beforeTheConfirmedServerUser() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/up.jpg")))
        val userRepo = mockk<UserRepository>(relaxed = true)
        val serverUser = user(avatar = "https://cdn/server.jpg")
        coEvery { userRepo.updateAvatar(any()) } returns NetworkResult.Success(serverUser)
        val session = SessionFixture(user(avatar = "old-avatar"))
        val vm = vm(media, userRepo, session.repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()

        // First adopt is the optimistic paint (upload URL), second is the confirmed server user.
        assertThat(session.adopts).hasSize(2)
        assertThat(session.adopts[0].avatar).isEqualTo("https://cdn/up.jpg")
        assertThat(session.adopts[1]).isEqualTo(serverUser)
    }

    @Test
    fun uploadFailure_setsUploadFailed_andNeverConfirms_andNeverPaints() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns failure()
        val userRepo = mockk<UserRepository>(relaxed = true)
        val session = SessionFixture(user())
        val vm = vm(media, userRepo, session.repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()

        assertThat(vm.state.value.error).isEqualTo(ImageUploadError.UPLOAD_FAILED)
        assertThat(vm.state.value.uploading).isNull()
        coVerify(exactly = 0) { userRepo.updateAvatar(any()) }
        assertThat(session.adopts).isEmpty()
    }

    @Test
    fun uploadReturningNoUsableUrl_setsUploadFailed_andNeverConfirms() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("   ")))
        val userRepo = mockk<UserRepository>(relaxed = true)
        val vm = vm(media, userRepo, SessionFixture(user()).repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()

        assertThat(vm.state.value.error).isEqualTo(ImageUploadError.UPLOAD_FAILED)
        coVerify(exactly = 0) { userRepo.updateAvatar(any()) }
    }

    @Test
    fun confirmFailure_rollsBackToTheSnapshot_andSetsUpdateFailed() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/up.jpg")))
        val userRepo = mockk<UserRepository>()
        coEvery { userRepo.updateAvatar(any()) } returns failure()
        val snapshot = user(avatar = "old-avatar")
        val session = SessionFixture(snapshot)
        val vm = vm(media, userRepo, session.repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()

        assertThat(vm.state.value.error).isEqualTo(ImageUploadError.UPDATE_FAILED)
        assertThat(vm.state.value.uploading).isNull()
        // Painted optimistically, then rolled back to the snapshot.
        assertThat(session.adopts.last()).isEqualTo(snapshot)
        assertThat(session.flow.value?.avatar).isEqualTo("old-avatar")
    }

    @Test
    fun confirmThrowing_rollsBackToTheSnapshot_andSetsUpdateFailed() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/up.jpg")))
        val userRepo = mockk<UserRepository>()
        coEvery { userRepo.updateAvatar(any()) } throws RuntimeException("socket reset")
        val snapshot = user(avatar = "old-avatar")
        val session = SessionFixture(snapshot)
        val vm = vm(media, userRepo, session.repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()

        assertThat(vm.state.value.error).isEqualTo(ImageUploadError.UPDATE_FAILED)
        assertThat(session.flow.value?.avatar).isEqualTo("old-avatar")
    }

    @Test
    fun aSecondPickWhileUploading_isDropped() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/a.jpg")))
        val userRepo = mockk<UserRepository>(relaxed = true)
        coEvery { userRepo.updateAvatar(any()) } returns NetworkResult.Success(user())
        val vm = vm(media, userRepo, SessionFixture(user()).repository)

        // The first pick sets `uploading` synchronously before its coroutine runs;
        // the second must be ignored while the first is still in flight.
        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        vm.onImagePicked(ImageUploadTarget.BANNER, item())
        advanceUntilIdle()

        coVerify(exactly = 1) { media.upload(any()) }
        coVerify(exactly = 0) { userRepo.updateBanner(any()) }
    }

    @Test
    fun dismissError_clearsTheError() = runTest(dispatcher) {
        val vm = vm(mockk(relaxed = true), mockk(relaxed = true), SessionFixture(user()).repository)
        vm.onImagePicked(ImageUploadTarget.AVATAR, item(bytes = ByteArray(0)))
        advanceUntilIdle()
        assertThat(vm.state.value.error).isEqualTo(ImageUploadError.EMPTY)

        vm.dismissError()

        assertThat(vm.state.value.error).isNull()
    }

    @Test
    fun withNoSession_uploadsAndConfirms_withoutOptimisticPaint() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/a.jpg")))
        val userRepo = mockk<UserRepository>(relaxed = true)
        val serverUser = user(avatar = "https://cdn/a.jpg")
        coEvery { userRepo.updateAvatar(any()) } returns NetworkResult.Success(serverUser)
        val session = SessionFixture(initial = null)
        val vm = vm(media, userRepo, session.repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()

        // No snapshot → no optimistic paint; only the confirmed server user is adopted.
        assertThat(session.adopts).containsExactly(serverUser)
        assertThat(vm.state.value.error).isNull()
    }

    @Test
    fun withNoSession_confirmFailure_setsUpdateFailed_withoutRollback() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/a.jpg")))
        val userRepo = mockk<UserRepository>()
        coEvery { userRepo.updateAvatar(any()) } returns failure()
        val session = SessionFixture(initial = null)
        val vm = vm(media, userRepo, session.repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()

        assertThat(vm.state.value.error).isEqualTo(ImageUploadError.UPDATE_FAILED)
        assertThat(session.adopts).isEmpty()
    }

    @Test
    fun logoutDuringTheUpload_neverReadoptsTheAccountThatLeft() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        val uploadDone = CompletableDeferred<NetworkResult<List<UploadedMedia>>>()
        coEvery { media.upload(any()) } coAnswers { uploadDone.await() }
        val userRepo = mockk<UserRepository>()
        coEvery { userRepo.updateAvatar(any()) } returns failure()
        val session = SessionFixture(user(id = "user-a"))
        val vm = vm(media, userRepo, session.repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()
        session.switchTo(null)
        uploadDone.complete(NetworkResult.Success(listOf(uploaded("https://cdn/a.jpg"))))
        advanceUntilIdle()

        assertThat(session.adopts).isEmpty()
        assertThat(session.flow.value).isNull()
    }

    @Test
    fun logoutDuringTheConfirm_neverRollsBackOntoTheAccountThatLeft() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/a.jpg")))
        val confirmDone = CompletableDeferred<NetworkResult<MeeshyUser>>()
        val userRepo = mockk<UserRepository>()
        coEvery { userRepo.updateAvatar(any()) } coAnswers { confirmDone.await() }
        val session = SessionFixture(user(id = "user-a"))
        val vm = vm(media, userRepo, session.repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()
        session.switchTo(user(id = "user-b", avatar = "b-avatar"))
        confirmDone.complete(failure())
        advanceUntilIdle()

        assertThat(session.flow.value?.id).isEqualTo("user-b")
        assertThat(session.adopts.map { it.id }).containsExactly("user-a")
    }

    @Test
    fun aConfirmLandingAfterTheAccountLeft_neverAdoptsItsServerUser() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/a.jpg")))
        val confirmDone = CompletableDeferred<NetworkResult<MeeshyUser>>()
        val userRepo = mockk<UserRepository>()
        coEvery { userRepo.updateAvatar(any()) } coAnswers { confirmDone.await() }
        val session = SessionFixture(user(id = "user-a"))
        val vm = vm(media, userRepo, session.repository)

        vm.onImagePicked(ImageUploadTarget.AVATAR, item())
        advanceUntilIdle()
        session.switchTo(null)
        confirmDone.complete(NetworkResult.Success(user(id = "user-a", avatar = "https://cdn/a.jpg")))
        advanceUntilIdle()

        assertThat(session.flow.value).isNull()
        assertThat(vm.state.value.uploading).isNull()
    }

    @Test
    fun aConfirmedUpload_emitsASucceededEffectForItsTarget() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns NetworkResult.Success(listOf(uploaded("https://cdn/b.jpg")))
        val userRepo = mockk<UserRepository>(relaxed = true)
        coEvery { userRepo.updateBanner(any()) } returns NetworkResult.Success(user(banner = "https://cdn/b.jpg"))
        val vm = vm(media, userRepo, SessionFixture(user()).repository)

        vm.effects.test {
            vm.onImagePicked(ImageUploadTarget.BANNER, item())
            advanceUntilIdle()
            assertThat(awaitItem()).isEqualTo(AvatarBannerUploadEffect.Succeeded(ImageUploadTarget.BANNER))
        }
    }

    @Test
    fun anOfflineUploadFailure_emitsAFailedEffect_andLeavesTheSessionUntouched() = runTest(dispatcher) {
        val media = mockk<MediaRepository>()
        coEvery { media.upload(any()) } returns failure()
        val session = SessionFixture(user())
        val vm = vm(media, mockk(relaxed = true), session.repository)

        vm.effects.test {
            vm.onImagePicked(ImageUploadTarget.AVATAR, item())
            advanceUntilIdle()
            assertThat(awaitItem()).isEqualTo(AvatarBannerUploadEffect.Failed(ImageUploadError.UPLOAD_FAILED))
        }
        assertThat(session.adopts).isEmpty()
    }

    @Test
    fun aRejectedPick_emitsAFailedEffect() = runTest(dispatcher) {
        val vm = vm(mockk(relaxed = true), mockk(relaxed = true), SessionFixture(user()).repository)

        vm.effects.test {
            vm.onImagePicked(ImageUploadTarget.AVATAR, item(mime = "video/mp4"))
            assertThat(awaitItem()).isEqualTo(AvatarBannerUploadEffect.Failed(ImageUploadError.UNSUPPORTED_TYPE))
        }
    }
}
