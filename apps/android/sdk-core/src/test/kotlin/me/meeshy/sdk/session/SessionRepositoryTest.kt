package me.meeshy.sdk.session

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.AuthSession
import me.meeshy.sdk.model.LoginRequest
import me.meeshy.sdk.model.MeEnvelope
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.RefreshTokenRequest
import me.meeshy.sdk.model.RegisterRequest
import me.meeshy.sdk.model.RegisterResponse
import me.meeshy.sdk.model.UpdateProfileRequest
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.api.AuthApi
import app.cash.turbine.test
import me.meeshy.sdk.model.auth.SessionOrigin
import org.junit.Test

private class FakeAuthApi(var meResponse: ApiResponse<MeEnvelope>) : AuthApi {
    override suspend fun login(body: LoginRequest) = ApiResponse<me.meeshy.sdk.model.auth.LoginResponse>(success = false)
    override suspend fun register(body: RegisterRequest) = ApiResponse<RegisterResponse>(success = false)
    override suspend fun refresh(body: RefreshTokenRequest) = ApiResponse<AuthSession>(success = false)
    override suspend fun me() = meResponse
    override suspend fun forgotPassword(body: me.meeshy.sdk.net.api.ForgotPasswordRequest) =
        me.meeshy.sdk.model.ApiResponse<Unit>(success = true)
    override suspend fun requestMagicLink(body: me.meeshy.sdk.net.api.MagicLinkRequestBody) =
        me.meeshy.sdk.model.ApiResponse<me.meeshy.sdk.net.api.MagicLinkRequestData>(success = false)
    override suspend fun listSessions() =
        me.meeshy.sdk.model.ApiResponse<me.meeshy.sdk.model.session.UserSessionsPayload>(success = false)
    override suspend fun revokeSession(sessionId: String) =
        me.meeshy.sdk.model.ApiResponse<Unit>(success = true)
    override suspend fun revokeOtherSessions() =
        me.meeshy.sdk.model.ApiResponse<Unit>(success = true)
    override suspend fun validateMagicLink(body: me.meeshy.sdk.net.api.MagicLinkValidateRequest) =
        me.meeshy.sdk.model.ApiResponse<me.meeshy.sdk.model.auth.LoginResponse>(success = false)
    override suspend fun checkAvailability(username: String?, email: String?, phoneNumber: String?) =
        ApiResponse<me.meeshy.sdk.model.AvailabilityResult>(success = false)
    override suspend fun getTwoFactorStatus() =
        me.meeshy.sdk.model.ApiResponse<me.meeshy.sdk.net.api.TwoFactorStatusInfo>(success = false)
    override suspend fun beginTwoFactorSetup() =
        me.meeshy.sdk.model.ApiResponse<me.meeshy.sdk.net.api.TwoFactorSetupInfo>(success = false)
    override suspend fun enableTwoFactor(body: me.meeshy.sdk.net.api.TwoFactorCodeRequest) =
        me.meeshy.sdk.model.ApiResponse<me.meeshy.sdk.net.api.TwoFactorBackupCodesInfo>(success = false)
    override suspend fun disableTwoFactor(body: me.meeshy.sdk.net.api.TwoFactorDisableRequest) =
        me.meeshy.sdk.model.ApiResponse<Unit>(success = true)
    override suspend fun regenerateTwoFactorBackupCodes(body: me.meeshy.sdk.net.api.TwoFactorCodeRequest) =
        me.meeshy.sdk.model.ApiResponse<me.meeshy.sdk.net.api.TwoFactorBackupCodesInfo>(success = false)
    override suspend fun completeLoginWith2FA(body: me.meeshy.sdk.model.auth.TwoFactorLoginRequest) =
        ApiResponse<me.meeshy.sdk.model.auth.LoginResponse>(success = false)
    override suspend fun verifyEmail(body: me.meeshy.sdk.model.auth.EmailVerificationRequest) =
        ApiResponse<me.meeshy.sdk.model.auth.LoginResponse>(success = false)
    override suspend fun resendVerification(body: me.meeshy.sdk.model.auth.ResendVerificationRequest) =
        ApiResponse<Unit>(success = true)
    override suspend fun verificationStatus(body: me.meeshy.sdk.model.auth.VerificationStatusRequest) =
        ApiResponse<me.meeshy.sdk.model.auth.VerificationStatusData>(success = false)
    override suspend fun verifyResetToken(body: me.meeshy.sdk.model.auth.ResetTokenVerificationRequest) =
        ApiResponse<me.meeshy.sdk.model.auth.ResetTokenVerification>(success = false)
    override suspend fun resetPassword(body: me.meeshy.sdk.model.auth.ResetPasswordRequest) =
        ApiResponse<Unit>(success = true)
    override suspend fun phoneRecoveryLookup(body: me.meeshy.sdk.model.auth.PhoneRecoveryLookupRequest) =
        ApiResponse<me.meeshy.sdk.model.auth.PhoneRecoveryLookupData>(success = false)
    override suspend fun phoneRecoveryVerifyIdentity(body: me.meeshy.sdk.model.auth.PhoneRecoveryIdentityRequest) =
        ApiResponse<me.meeshy.sdk.model.auth.PhoneRecoveryIdentityData>(success = false)
    override suspend fun phoneRecoveryVerifyCode(body: me.meeshy.sdk.model.auth.PhoneRecoveryCodeRequest) =
        ApiResponse<me.meeshy.sdk.model.auth.PhoneRecoveryCodeData>(success = false)
    override suspend fun phoneRecoveryResend(body: me.meeshy.sdk.model.auth.PhoneRecoveryResendRequest) =
        ApiResponse<Unit>(success = true)
    override suspend fun sendPhoneCode(body: me.meeshy.sdk.model.auth.SendPhoneCodeRequest) =
        ApiResponse<Unit>(success = true)
    override suspend fun verifyPhone(body: me.meeshy.sdk.model.auth.VerifyPhoneRequest) =
        ApiResponse<me.meeshy.sdk.model.auth.VerifyPhoneData>(success = false)
    override suspend fun logout(authorization: String?, sessionToken: String?) =
        ApiResponse<Unit>(success = true)
    override suspend fun verifyTwoFactor(body: me.meeshy.sdk.net.api.TwoFactorCodeRequest) =
        ApiResponse<me.meeshy.sdk.model.auth.TwoFactorVerifyResult>(success = false)
    override suspend fun cancelTwoFactorSetup() = ApiResponse<Unit>(success = true)
    override suspend fun meSecurity(fields: String, expand: String) =
        ApiResponse<me.meeshy.sdk.model.auth.MeSecurityEnvelope>(success = false)
}

class SessionRepositoryTest {

    private fun user(id: String = "u1", anonymous: Boolean = false) =
        MeeshyUser(id = id, username = "atabeth", isAnonymous = anonymous)

    @Test
    fun `adopt publishes the current user`() {
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), InMemoryTokenStore())

        repo.adopt(user("u1"))

        assertThat(repo.currentUser.value?.id).isEqualTo("u1")
        assertThat(repo.currentUserId).isEqualTo("u1")
    }

    @Test
    fun `clear drops the current user`() {
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), InMemoryTokenStore())
        repo.adopt(user("u1"))

        repo.clear()

        assertThat(repo.currentUser.value).isNull()
    }

    @Test
    fun `refresh without a token clears the session`() = runTest {
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), InMemoryTokenStore())
        repo.adopt(user("stale"))

        repo.refresh()

        assertThat(repo.currentUser.value).isNull()
    }

    @Test
    fun `refresh with a token loads the user from the gateway`() = runTest {
        val api = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u9"))))
        val repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt"))

        repo.refresh()

        assertThat(repo.currentUser.value?.id).isEqualTo("u9")
    }

    @Test
    fun `applyProfileEdit republishes the merged identity`() {
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), InMemoryTokenStore())
        repo.adopt(user("u1").copy(displayName = "Old", bio = "old bio", systemLanguage = "fr"))

        repo.applyProfileEdit(UpdateProfileRequest(displayName = "New", systemLanguage = "de"))

        val published = repo.currentUser.value
        assertThat(published?.displayName).isEqualTo("New")
        assertThat(published?.systemLanguage).isEqualTo("de")
        // an absent field is left untouched
        assertThat(published?.bio).isEqualTo("old bio")
    }

    @Test
    fun `applyProfileEdit is inert when no session is active`() {
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), InMemoryTokenStore())

        repo.applyProfileEdit(UpdateProfileRequest(displayName = "New"))

        assertThat(repo.currentUser.value).isNull()
    }

    @Test
    fun `refresh failure keeps the current user`() = runTest {
        val api = FakeAuthApi(ApiResponse(success = false, error = "offline"))
        val repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt"))
        repo.adopt(user("cached"))

        repo.refresh()

        assertThat(repo.currentUser.value?.id).isEqualTo("cached")
    }

    @Test
    fun `adopt persists the user id in the token store`() {
        val tokenStore = InMemoryTokenStore()
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), tokenStore)

        repo.adopt(user("u1"))

        // The widget process reads TokenStore.userId directly (SessionRepository is
        // in-memory only and unpopulated in a cold widget-update process) — see
        // widget-recent-conversations. adopt() must keep it in lockstep with currentUser.
        assertThat(tokenStore.userId).isEqualTo("u1")
    }

    @Test
    fun `clear wipes the persisted user id`() {
        val tokenStore = InMemoryTokenStore()
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), tokenStore)
        repo.adopt(user("u1"))

        repo.clear()

        assertThat(tokenStore.userId).isNull()
    }

    @Test
    fun `refresh with a token persists the fetched user id`() = runTest {
        val api = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u9"))))
        val tokenStore = InMemoryTokenStore(jwt = "jwt")
        val repo = SessionRepository(api, tokenStore)

        repo.refresh()

        assertThat(tokenStore.userId).isEqualTo("u9")
    }

    @Test
    fun `refresh failure leaves the persisted user id untouched`() = runTest {
        val api = FakeAuthApi(ApiResponse(success = false, error = "offline"))
        val tokenStore = InMemoryTokenStore(jwt = "jwt", userId = "cached")
        val repo = SessionRepository(api, tokenStore)
        repo.adopt(user("cached"))

        repo.refresh()

        assertThat(tokenStore.userId).isEqualTo("cached")
    }

    @Test
    fun `hasResolvedStoredSession passe une seule fois de faux a vrai apres la restauration`() = runTest {
        val api = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u9"))))
        val repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt"))

        repo.hasResolvedStoredSession.test {
            assertThat(awaitItem()).isFalse()
            repo.refresh()
            assertThat(awaitItem()).isTrue()
            repo.refresh()
            expectNoEvents()
        }
    }

    @Test
    fun `hors ligne avec un jeton detenu la session est resolue sans effacer l identite`() = runTest {
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), InMemoryTokenStore(jwt = "jwt"))
        repo.adopt(user("u1"))
        repo.refresh()

        assertThat(repo.hasResolvedStoredSession.value).isTrue()
        assertThat(repo.currentUserId).isEqualTo("u1")
    }

    @Test
    fun `sans jeton la restauration se termine aussi`() = runTest {
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), InMemoryTokenStore())
        repo.refresh()
        assertThat(repo.hasResolvedStoredSession.value).isTrue()
    }

    @Test
    fun `une session restauree porte l origine RESTORED et une connexion LOGIN`() = runTest {
        val api = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u9"))))
        val restored = SessionRepository(api, InMemoryTokenStore(jwt = "jwt"))
        restored.refresh()
        assertThat(restored.sessionOrigin.value).isEqualTo(SessionOrigin.RESTORED)

        val fresh = SessionRepository(api, InMemoryTokenStore())
        fresh.adopt(user("u2"), SessionOrigin.REGISTRATION)
        assertThat(fresh.sessionOrigin.value).isEqualTo(SessionOrigin.REGISTRATION)
        fresh.clear()
        assertThat(fresh.sessionOrigin.value).isNull()
    }

    @Test
    fun `la relecture du profil est limitee a une par minute`() = runTest {
        var calls = 0
        val delegate = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u9"))))
        val api = object : AuthApi by delegate {
            override suspend fun me(): ApiResponse<MeEnvelope> {
                calls++
                return delegate.me()
            }
        }
        val repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt"))
        var now = 1_000_000L
        repo.nowMillis = { now }

        repo.revalidateIfStale()
        now += 59_000
        repo.revalidateIfStale()
        assertThat(calls).isEqualTo(1)
        now += 2_000
        repo.revalidateIfStale()
        assertThat(calls).isEqualTo(2)
    }

    @Test
    fun `une relecture qui echoue n arme pas la fenetre d une minute`() = runTest {
        var calls = 0
        val served = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u9"))))
        val api = object : AuthApi by served {
            override suspend fun me(): ApiResponse<MeEnvelope> {
                calls++
                return if (calls == 1) throw java.io.IOException("hors ligne") else served.me()
            }
        }
        val repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt")).apply { nowMillis = { 1_000_000L } }

        repo.revalidateIfStale()
        repo.revalidateIfStale()
        repo.revalidateIfStale()

        assertThat(calls).isEqualTo(2)
        assertThat(repo.currentUserId).isEqualTo("u9")
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `une relecture abandonnee laisse partir la suivante dans la minute`() = runTest {
        var calls = 0
        val served = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u9"))))
        val api = object : AuthApi by served {
            override suspend fun me(): ApiResponse<MeEnvelope> {
                calls++
                if (calls == 1) awaitCancellation()
                return served.me()
            }
        }
        val repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt")).apply { nowMillis = { 1_000_000L } }
        val leavingScreen = launch { repo.revalidateIfStale() }
        runCurrent()
        leavingScreen.cancelAndJoin()
        assertThat(leavingScreen.isCancelled).isTrue()
        assertThat(repo.currentUserId).isNull()

        repo.revalidateIfStale()
        repo.revalidateIfStale()

        assertThat(calls).isEqualTo(2)
        assertThat(repo.currentUserId).isEqualTo("u9")
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `une relecture retardee par le coffre n arme pas la fenetre apres l echec d une plus recente`() = runTest {
        var calls = 0
        var online = false
        val served = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u9"))))
        val api = object : AuthApi by served {
            override suspend fun me(): ApiResponse<MeEnvelope> {
                calls++
                return if (online) served.me() else throw java.io.IOException("hors ligne")
            }
        }
        val vaultOpens = CompletableDeferred<Unit>()
        var recalls = 0
        val slowVault = object : SignedInIdentityStore {
            override suspend fun recall(userId: String): MeeshyUser? {
                if (++recalls == 1) vaultOpens.await()
                return null
            }

            override fun remember(user: MeeshyUser) = Unit
        }
        val repo = SessionRepository(
            api, InMemoryTokenStore(jwt = "jwt", userId = "u9"), me.meeshy.sdk.net.SessionTransitionFlags(), identities = slowVault,
        ).apply {
            nowMillis = { 1_000_000L }
            restoreOn = StandardTestDispatcher(testScheduler)
        }
        val coldStart = launch { repo.refresh() }
        runCurrent()
        repo.refresh()
        vaultOpens.complete(Unit)
        coldStart.join()
        assertThat(calls).isEqualTo(2)

        online = true
        repo.revalidateIfStale()

        assertThat(calls).isEqualTo(3)
        assertThat(repo.currentUserId).isEqualTo("u9")
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `une relecture abandonnee par le compte quitte ne fait pas relire le suivant`() = runTest {
        var calls = 0
        val served = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u10"))))
        val api = object : AuthApi by served {
            override suspend fun me(): ApiResponse<MeEnvelope> {
                calls++
                if (calls == 1) awaitCancellation()
                return served.me()
            }
        }
        val repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt")).apply { nowMillis = { 1_000_000L } }
        val leavingScreen = launch { repo.revalidateIfStale() }
        runCurrent()
        repo.adopt(user("u10"))
        repo.revalidateIfStale()

        leavingScreen.cancelAndJoin()
        repo.revalidateIfStale()

        assertThat(calls).isEqualTo(2)
        assertThat(repo.currentUserId).isEqualTo("u10")
    }

    @Test
    fun `le compte suivant ne trouve pas la fenetre du precedent`() = runTest {
        var calls = 0
        val served = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u9"))))
        val api = object : AuthApi by served {
            override suspend fun me(): ApiResponse<MeEnvelope> {
                calls++
                return served.me()
            }
        }
        val repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt")).apply { nowMillis = { 1_000_000L } }
        repo.revalidateIfStale()

        repo.adopt(user("u10"))
        repo.revalidateIfStale()

        assertThat(calls).isEqualTo(2)
    }

    @Test
    fun `une reponse tardive d une session remplacee est ecartee`() = runTest {
        lateinit var repo: SessionRepository
        val delegate = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("old"))))
        val api = object : AuthApi by delegate {
            override suspend fun me(): ApiResponse<MeEnvelope> {
                repo.clear()
                repo.adopt(user("new"))
                return delegate.me()
            }
        }
        repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt"))

        repo.refresh()

        assertThat(repo.currentUserId).isEqualTo("new")
    }

    @Test
    fun `a restart before confirmation re-applies the pending profile edit over the server state`() = runTest {
        val server = user("u1").copy(displayName = "Server", bio = "old bio")
        val api = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(server)))
        val pending = PendingProfileEdits { userId, _ ->
            if (userId == "u1") listOf(UpdateProfileRequest(bio = ""), UpdateProfileRequest(displayName = "Pending")) else emptyList()
        }
        val repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt"), me.meeshy.sdk.net.SessionTransitionFlags(), pending)

        repo.refresh()

        assertThat(repo.currentUser.value?.displayName).isEqualTo("Pending")
        assertThat(repo.currentUser.value?.bio).isNull()
    }

    @Test
    fun `an unreadable outbox never blocks the re-read`() = runTest {
        val api = FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(user("u1").copy(displayName = "Server"))))
        val broken = PendingProfileEdits { _, _ -> throw IllegalStateException("db closed") }
        val repo = SessionRepository(api, InMemoryTokenStore(jwt = "jwt"), me.meeshy.sdk.net.SessionTransitionFlags(), broken)

        repo.refresh()

        assertThat(repo.currentUser.value?.displayName).isEqualTo("Server")
    }

    @Test
    fun `restoreProfileSnapshot rolls the optimistic edit back`() {
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), InMemoryTokenStore())
        val snapshot = user("u1").copy(bio = "before")
        repo.adopt(snapshot)
        repo.applyProfileEdit(UpdateProfileRequest(bio = ""))

        repo.restoreProfileSnapshot(snapshot)

        assertThat(repo.currentUser.value).isEqualTo(snapshot)
    }

    @Test
    fun `restoreProfileSnapshot never paints another account`() {
        val repo = SessionRepository(FakeAuthApi(ApiResponse(success = false)), InMemoryTokenStore())
        repo.adopt(user("u2"))

        repo.restoreProfileSnapshot(user("u1"))

        assertThat(repo.currentUserId).isEqualTo("u2")
    }

    private class RecordingIdentityStore(private val stored: Map<String, MeeshyUser> = emptyMap()) : SignedInIdentityStore {
        val remembered = mutableListOf<MeeshyUser>()
        override suspend fun recall(userId: String): MeeshyUser? = stored[userId]
        override fun remember(user: MeeshyUser) {
            remembered += user
        }
    }

    private fun sessionWith(api: FakeAuthApi, tokens: InMemoryTokenStore, identities: SignedInIdentityStore) =
        SessionRepository(api, tokens, me.meeshy.sdk.net.SessionTransitionFlags(), PendingProfileEdits.NONE, identities)

    @Test
    fun `a cold start without network serves the identity remembered for the stored account`() = runTest {
        val remembered = user("u1").copy(displayName = "Atabeth Lune")
        val repo = sessionWith(
            FakeAuthApi(ApiResponse(success = false)),
            InMemoryTokenStore(jwt = "jwt", userId = "u1"),
            RecordingIdentityStore(mapOf("u1" to remembered)),
        )

        repo.refresh()

        assertThat(repo.currentUser.value).isEqualTo(remembered)
        assertThat(repo.hasResolvedStoredSession.value).isTrue()
    }

    @Test
    fun `the remembered identity is published as soon as the vault answers, without waiting for the caller's thread (#22174)`() = runTest {
        val remembered = user("u1")
        val vaultAnswer = kotlinx.coroutines.CompletableDeferred<Unit>()
        val identities = object : SignedInIdentityStore {
            override suspend fun recall(userId: String): MeeshyUser? = remembered.takeIf { vaultAnswer.await() == Unit && userId == "u1" }
            override fun remember(user: MeeshyUser) = Unit
        }
        val repo = sessionWith(
            FakeAuthApi(ApiResponse(success = false)),
            InMemoryTokenStore(jwt = "jwt", userId = "u1"),
            identities,
        ).apply { restoreOn = kotlinx.coroutines.Dispatchers.Unconfined }
        val busyMainThread = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.test.StandardTestDispatcher(testScheduler))
        val restoring = busyMainThread.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { repo.refresh() }

        vaultAnswer.complete(Unit)

        assertThat(repo.currentUser.value).isEqualTo(remembered)
        restoring.cancel()
    }

    @Test
    fun `without an identity store the restore never leaves the caller's dispatcher (#22247)`() = runTest {
        val hops = java.util.concurrent.atomic.AtomicInteger()
        val countingDispatcher = object : kotlinx.coroutines.CoroutineDispatcher() {
            override fun dispatch(context: kotlin.coroutines.CoroutineContext, block: Runnable) {
                hops.incrementAndGet()
                block.run()
            }
        }
        val repo = sessionWith(
            FakeAuthApi(ApiResponse(success = false)),
            InMemoryTokenStore(jwt = "jwt", userId = "u1"),
            SignedInIdentityStore.NONE,
        ).apply { restoreOn = countingDispatcher }

        repo.refresh()

        assertThat(hops.get()).isEqualTo(0)
    }

    @Test
    fun `a logout while the vault answers off the main thread never brings the left identity back (#22174)`() = runTest {
        val vaultAnswer = kotlinx.coroutines.CompletableDeferred<Unit>()
        val identities = object : SignedInIdentityStore {
            override suspend fun recall(userId: String): MeeshyUser? = user("u1").takeIf { vaultAnswer.await() == Unit }
            override fun remember(user: MeeshyUser) = Unit
        }
        val repo = sessionWith(
            FakeAuthApi(ApiResponse(success = false)),
            InMemoryTokenStore(jwt = "jwt", userId = "u1"),
            identities,
        ).apply { restoreOn = kotlinx.coroutines.Dispatchers.Unconfined }
        val busyMainThread = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.test.StandardTestDispatcher(testScheduler))
        val restoring = busyMainThread.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { repo.refresh() }

        repo.clear()
        vaultAnswer.complete(Unit)

        assertThat(repo.currentUser.value).isNull()
        restoring.cancel()
    }

    @Test
    fun `the identity remembered for another account is never served`() = runTest {
        val repo = sessionWith(
            FakeAuthApi(ApiResponse(success = false)),
            InMemoryTokenStore(jwt = "jwt", userId = "u1"),
            RecordingIdentityStore(mapOf("u2" to user("u2"))),
        )

        repo.refresh()

        assertThat(repo.currentUser.value).isNull()
    }

    @Test
    fun `the server identity replaces the remembered one and is remembered in turn`() = runTest {
        val server = user("u1").copy(displayName = "Server")
        val identities = RecordingIdentityStore(mapOf("u1" to user("u1").copy(displayName = "Disk")))
        val repo = sessionWith(
            FakeAuthApi(ApiResponse(success = true, data = MeEnvelope(server))),
            InMemoryTokenStore(jwt = "jwt", userId = "u1"),
            identities,
        )

        repo.refresh()

        assertThat(repo.currentUser.value?.displayName).isEqualTo("Server")
        assertThat(identities.remembered.last()).isEqualTo(repo.currentUser.value)
    }

    @Test
    fun `every identity the session publishes is remembered for the next cold start`() {
        val identities = RecordingIdentityStore()
        val repo = sessionWith(FakeAuthApi(ApiResponse(success = false)), InMemoryTokenStore(), identities)

        repo.adopt(user("u1").copy(displayName = "Old"))
        repo.applyProfileEdit(UpdateProfileRequest(displayName = "New"))

        assertThat(identities.remembered.map { it.displayName }).containsExactly("Old", "New").inOrder()
    }
}
