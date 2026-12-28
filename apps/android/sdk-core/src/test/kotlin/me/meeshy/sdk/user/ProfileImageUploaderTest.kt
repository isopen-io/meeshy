package me.meeshy.sdk.user

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.media.MediaRepository
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.ImageUploadTarget
import me.meeshy.sdk.model.MeEnvelope
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.UpdateProfileRequest
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.model.auth.SessionOrigin
import me.meeshy.sdk.model.profile.ProfileUpdatedEvent
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.SessionTransitionFlags
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.SessionRepository
import org.junit.Test

/**
 * Ce qu'une photo laisse intact sur la vraie session (#26652) : l'image peinte, confirmée ou refusée n'emporte jamais
 * ce qu'une lecture du compte ou une autre écriture a publié pendant l'envoi.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ProfileImageUploaderTest {

    private class Rig {
        val accountRead = CompletableDeferred<MeeshyUser>()
        val confirmation = CompletableDeferred<NetworkResult<MeeshyUser>>()
        private val transition = SessionTransitionFlags()
        private val api = mockk<AuthApi>().also {
            coEvery { it.me() } coAnswers { ApiResponse(success = true, data = MeEnvelope(accountRead.await())) }
        }
        val session = SessionRepository(api, InMemoryTokenStore(jwt = "jwt", userId = "u1"), transition)
        private val media = mockk<MediaRepository>().also {
            coEvery { it.upload(any()) } returns NetworkResult.Success(listOf(uploaded()))
        }
        private val users = mockk<UserRepository>().also {
            coEvery { it.updateAvatar(SENT) } coAnswers { confirmation.await() }
        }
        val uploader = ProfileImageUploader(media, users, session, AccountFence({ session.currentUserId }, transition))
        val user: MeeshyUser? get() = session.currentUser.value

        init {
            session.adopt(user(), SessionOrigin.REGISTRATION)
        }
    }

    private companion object {
        const val BEFORE = "https://cdn.example/before.jpg"
        const val SENT = "https://cdn.example/sent.jpg"
        const val ELSEWHERE = "https://cdn.example/elsewhere.jpg"
        const val LATEST = "https://cdn.example/latest.jpg"
        const val PROVEN_AT = "2026-12-27T10:00:00.000Z"

        fun user(
            avatar: String = BEFORE,
            emailVerifiedAt: String? = null,
            updatedAt: String = "2026-12-15T00:00:00.000Z",
        ) = MeeshyUser(
            id = "u1", username = "ana", avatar = avatar, emailVerifiedAt = emailVerifiedAt, updatedAt = updatedAt,
        )

        fun uploaded() = UploadedMedia(
            id = "m1", url = SENT, mimeType = "image/jpeg", fileSize = 1L,
            width = null, height = null, durationMs = null, thumbnailUrl = null,
        )

        fun photo() = MediaUploadItem(bytes = ByteArray(1_000), fileName = "photo.jpg", mimeType = "image/jpeg")

        val refused = NetworkResult.Failure(ApiError(message = "refused", httpStatus = 500))
    }

    @Test
    fun `une photo envoyee pendant la relecture du compte garde la preuve que celle-ci rapporte`() = runTest {
        val rig = Rig()
        launch { rig.session.refresh() }
        advanceUntilIdle()
        val outcome = async { rig.uploader.upload(ImageUploadTarget.AVATAR, photo()) }
        advanceUntilIdle()
        assertThat(rig.user?.avatar).isEqualTo(SENT)

        rig.accountRead.complete(user(emailVerifiedAt = PROVEN_AT))
        advanceUntilIdle()

        assertThat(rig.user?.emailVerifiedAt).isEqualTo(PROVEN_AT)
        assertThat(rig.user?.avatar).isEqualTo(SENT)

        val served = user(avatar = SENT, emailVerifiedAt = PROVEN_AT, updatedAt = "2026-12-27T10:00:05.000Z")
        rig.confirmation.complete(NetworkResult.Success(served))
        assertThat(outcome.await()).isEqualTo(ProfileImageUploadOutcome.Applied(SENT))
        assertThat(rig.user).isEqualTo(served)
    }

    @Test
    fun `une photo confirmee reste en place quand une lecture partie avant elle repond ensuite`() = runTest {
        val rig = Rig()
        val outcome = async { rig.uploader.upload(ImageUploadTarget.AVATAR, photo()) }
        advanceUntilIdle()
        launch { rig.session.refresh() }
        advanceUntilIdle()
        rig.confirmation.complete(NetworkResult.Success(user(avatar = SENT, updatedAt = "2026-12-27T10:00:05.000Z")))
        outcome.await()

        rig.accountRead.complete(user())
        advanceUntilIdle()

        assertThat(rig.user?.avatar).isEqualTo(SENT)
    }

    @Test
    fun `une photo recue d'un autre appareil pendant la lecture cede a la plus recente que celle-ci rapporte`() = runTest {
        val rig = Rig()
        launch { rig.session.refresh() }
        advanceUntilIdle()
        val changedElsewhere = MeeshyApi.json.decodeFromString<ProfileUpdatedEvent>(
            """{"userId":"u1","updatedAt":"2026-12-27T10:00:05.000Z","profile":{"systemLanguage":"fr","regionalLanguage":null,
            "customDestinationLanguage":null,"displayName":null,"firstName":null,"lastName":null,"username":"ana",
            "avatar":"$ELSEWHERE","banner":null}}""",
        )
        assertThat(rig.session.applyOwnProfile(changedElsewhere)).isTrue()
        assertThat(rig.user?.avatar).isEqualTo(ELSEWHERE)

        rig.accountRead.complete(user(avatar = LATEST, updatedAt = "2026-12-27T10:00:09.000Z"))
        advanceUntilIdle()

        assertThat(rig.user?.avatar).isEqualTo(LATEST)
    }

    @Test
    fun `une photo refusee remet la precedente et rien d'autre`() = runTest {
        val rig = Rig()
        launch { rig.session.refresh() }
        advanceUntilIdle()
        val outcome = async { rig.uploader.upload(ImageUploadTarget.AVATAR, photo()) }
        advanceUntilIdle()
        rig.accountRead.complete(user(emailVerifiedAt = PROVEN_AT))
        advanceUntilIdle()
        rig.session.applyProfileEdit(UpdateProfileRequest(bio = "nouvelle bio"))

        rig.confirmation.complete(refused)

        assertThat(outcome.await()).isEqualTo(ProfileImageUploadOutcome.UpdateFailed)
        assertThat(rig.user).isEqualTo(user(emailVerifiedAt = PROVEN_AT).copy(bio = "nouvelle bio"))
    }

    @Test
    fun `une photo refusee ne remplace pas celle qu'un autre appareil a posee entre-temps`() = runTest {
        val rig = Rig()
        val outcome = async { rig.uploader.upload(ImageUploadTarget.AVATAR, photo()) }
        advanceUntilIdle()
        rig.session.adoptMerging(user(avatar = ELSEWHERE, updatedAt = "2026-12-27T10:00:05.000Z"))

        rig.confirmation.complete(refused)

        assertThat(outcome.await()).isEqualTo(ProfileImageUploadOutcome.UpdateFailed)
        assertThat(rig.user?.avatar).isEqualTo(ELSEWHERE)
    }

    @Test
    fun `une photo choisie a l'accueil laisse a la session son origine`() = runTest {
        val rig = Rig()
        rig.confirmation.complete(NetworkResult.Success(user(avatar = SENT)))

        rig.uploader.upload(ImageUploadTarget.AVATAR, photo())

        assertThat(rig.user?.avatar).isEqualTo(SENT)
        assertThat(rig.session.sessionOrigin.value).isEqualTo(SessionOrigin.REGISTRATION)
    }
}
