package me.meeshy.sdk.auth

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.AuthSession
import me.meeshy.sdk.model.MeEnvelope
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.session.SessionTeardown
import me.meeshy.sdk.sync.SyncSeqTracker
import org.junit.Test

/**
 * #26652 — les deux portes qui relisent le compte : la (re)création de l'écran d'authentification, au plus une fois par
 * minute ; la preuve d'une adresse, toujours. La charge est celle de `GET /auth/me`, lue par le décodeur de l'application.
 */
class AuthRepositoryAccountRereadTest {

    private class NoTeardown : SessionTeardown {
        override suspend fun wipe() = Unit
    }

    private class Account {
        var emailVerifiedAt: String? = null
        var now = 1_000_000L
        var reads = 0
            private set

        /** La prochaine lecture part, et sa réponse, celle de son départ, attend ce signal pour arriver. */
        var nextAnswerWaits: CompletableDeferred<Unit>? = null
        private val api = mockk<AuthApi>().also { coEvery { it.me() } coAnswers { read() } }
        private val tokens = InMemoryTokenStore(jwt = "jwt")
        val session = SessionRepository(api, tokens).also { it.nowMillis = { now } }
        val repository = AuthRepository(api, tokens, session, NoTeardown(), SyncSeqTracker())

        private suspend fun read(): ApiResponse<MeEnvelope> {
            reads++
            val answer = served(emailVerifiedAt)
            nextAnswerWaits?.also { nextAnswerWaits = null }?.await()
            return decoded(answer)
        }
    }

    @Test
    fun `l'ecran d'authentification recree dans la minute ne relit pas le compte`() = runTest {
        val account = Account()

        account.repository.restoreSession()
        account.now += 10_000
        account.repository.restoreSession()

        assertThat(account.reads).isEqualTo(1)
        assertThat(account.session.currentUserId).isEqualTo(ACCOUNT_ID)

        account.now += 51_000
        account.repository.restoreSession()

        assertThat(account.reads).isEqualTo(2)
    }

    @Test
    fun `une adresse prouvee dix secondes apres une lecture du compte le fait relire`() = runTest {
        val account = Account()
        account.repository.restoreSession()
        assertThat(account.session.currentUser.value?.emailVerifiedAt).isNull()

        account.now += 10_000
        account.emailVerifiedAt = PROVEN_AT
        account.repository.refreshAccount()

        assertThat(account.reads).isEqualTo(2)
        assertThat(account.session.currentUser.value?.emailVerifiedAt).isEqualTo(PROVEN_AT)
    }

    @Test
    fun `la relecture d'une preuve sert l'ouverture qui la suit dans la minute`() = runTest {
        val account = Account()

        account.repository.refreshAccount()
        account.now += 10_000
        account.repository.restoreSession()

        assertThat(account.reads).isEqualTo(1)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `une lecture partie avant la preuve et arrivee apres sa relecture ne la rend pas non prouvee`() = runTest {
        val account = Account()
        val network = CompletableDeferred<Unit>()
        account.nextAnswerWaits = network
        val slowOpening = launch { account.repository.restoreSession() }
        runCurrent()

        account.emailVerifiedAt = PROVEN_AT
        account.repository.refreshAccount()
        network.complete(Unit)
        slowOpening.join()

        assertThat(account.reads).isEqualTo(2)
        assertThat(account.session.currentUser.value?.emailVerifiedAt).isEqualTo(PROVEN_AT)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `une lecture partie avant la preuve par le lien ne rend pas l'adresse non prouvee`() = runTest {
        val account = Account()
        account.repository.restoreSession()
        account.now += 61_000
        val network = CompletableDeferred<Unit>()
        account.nextAnswerWaits = network
        val slowOpening = launch { account.repository.restoreSession() }
        runCurrent()

        account.emailVerifiedAt = PROVEN_AT
        val proven = checkNotNull(decoded(served(PROVEN_AT)).data).user
        account.repository.adoptSession(AuthSession(proven, token = "proof-jwt", sessionToken = "proof-session"))
        network.complete(Unit)
        slowOpening.join()

        assertThat(account.session.currentUser.value?.emailVerifiedAt).isEqualTo(PROVEN_AT)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `une lecture abandonnee apres la relecture d'une preuve ne fait pas relire l'ouverture suivante`() = runTest {
        val account = Account()
        account.nextAnswerWaits = CompletableDeferred()
        val leavingScreen = launch { account.repository.restoreSession() }
        runCurrent()

        account.emailVerifiedAt = PROVEN_AT
        account.repository.refreshAccount()
        leavingScreen.cancelAndJoin()
        account.now += 10_000
        account.repository.restoreSession()

        assertThat(account.reads).isEqualTo(2)
        assertThat(account.session.currentUser.value?.emailVerifiedAt).isEqualTo(PROVEN_AT)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `la relecture d'une preuve abandonnee en vol laisse relire l'ouverture suivante`() = runTest {
        val account = Account()
        account.repository.restoreSession()
        account.emailVerifiedAt = PROVEN_AT
        account.nextAnswerWaits = CompletableDeferred()
        val leavingScreen = launch { account.repository.refreshAccount() }
        runCurrent()
        leavingScreen.cancelAndJoin()
        assertThat(account.session.currentUser.value?.emailVerifiedAt).isNull()

        account.now += 10_000
        account.repository.restoreSession()

        assertThat(account.reads).isEqualTo(3)
        assertThat(account.session.currentUser.value?.emailVerifiedAt).isEqualTo(PROVEN_AT)
    }

    private companion object {
        const val ACCOUNT_ID = "507f1f77bcf86cd799439011"
        const val PROVEN_AT = "2026-12-27T10:00:00.000Z"

        fun decoded(answer: String): ApiResponse<MeEnvelope> =
            MeeshyApi.json.decodeFromString(ApiResponse.serializer(MeEnvelope.serializer()), answer)

        fun served(emailVerifiedAt: String?): String {
            val proof = emailVerifiedAt?.let { "\"$it\"" } ?: "null"
            val activation = if (emailVerifiedAt == null) {
                """{"phase":"quiet","deadline":"2027-01-21T00:00:00.000Z","missing":["email","phone"]}"""
            } else {
                """{"phase":"done","deadline":null,"missing":["phone"]}"""
            }
            return """
                {"success":true,"data":{"user":{"id":"$ACCOUNT_ID","username":"ana","email":"ana@example.org",
                "firstName":"Ana","lastName":"Doe","displayName":"Ana Doe","bio":null,"avatar":null,"banner":null,
                "phoneNumber":null,"role":"USER","isActive":true,"systemLanguage":"fr","regionalLanguage":"en",
                "customDestinationLanguage":null,"autoTranslateEnabled":true,"isOnline":true,
                "lastActiveAt":"2026-12-27T09:59:00.000Z","emailVerifiedAt":$proof,"phoneVerifiedAt":null,
                "timezone":null,"profileCompletionRate":40,"createdAt":"2026-12-24T00:00:00.000Z",
                "updatedAt":"2026-12-24T00:00:00.000Z","activation":$activation,"permissions":{},
                "profileDecor":{"avatarRing":null,"banner":null,"bannerFrame":null}}}}
            """.trimIndent()
        }
    }
}
