package me.meeshy.sdk.lock

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.SharedPrefsSavedAccountsStore
import me.meeshy.sdk.e2ee.SharedPrefsEndToEndRegimeLedger
import me.meeshy.sdk.model.AuthSession
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.net.EncryptedTokenStore
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.onboarding.SharedPreferencesOnboardingSettledStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.session.SessionTeardown
import me.meeshy.sdk.sync.SyncAccountProvider
import me.meeshy.sdk.sync.SyncSeqTracker
import org.junit.Test

/**
 * #20764 : qui hérite des codes communs, avec les vrais registres de l'appareil. Un lancement de l'app se rejoue sur les mêmes
 * préférences et les mêmes coffres.
 */
class SharedLockHeirsTest {

    private val device = DevicePreferences()
    private val tokens = InMemorySecureStore()
    private val codes = InMemorySecureStore().apply {
        EncryptedConversationLockStore(this, MutableStateFlow(true), iterations = 1).run {
            setMasterPin("123456")
            setLock("c1", "1111")
        }
    }

    private inner class Launch {
        val tokenStore = EncryptedTokenStore(tokens)
        val saved = SharedPrefsSavedAccountsStore(device.context, Json)
        val session = SessionRepository(mockk<AuthApi>(), tokenStore)
        val open = SessionOpenAccount({ session }, { tokenStore })
        val onboarding = SharedPreferencesOnboardingSettledStore(device.context)
        val regimes = SharedPrefsEndToEndRegimeLedger(device.context, SyncAccountProvider { tokenStore.userId })
        val locks = AccountConversationLockStore(
            codes,
            MutableStateFlow(true),
            open,
            DeviceKnownAccounts(tokenStore, saved),
            SharedPrefsLockHeirs(device.context),
            DeviceAccountTraces(onboarding, regimes),
            iterations = 1,
        )
        private val auth = AuthRepository(
            mockk(),
            tokenStore,
            session,
            object : SessionTeardown {
                override suspend fun wipe() = Unit
            },
            SyncSeqTracker(),
            locks = locks,
        )

        fun signIn(id: String) {
            auth.adoptSession(AuthSession(MeeshyUser(id = id, username = id), token = "jwt-$id", sessionToken = "s-$id"))
            remember(id)
        }

        fun remember(id: String) =
            saved.upsert(SavedAccount(id, id, displayName = null, avatarUrl = null, lastActiveAtMillis = 1L))

        suspend fun retire(id: String) {
            auth.logout()
            saved.remove(id)
        }
    }

    private fun ConversationLockStore.holdsEverything() = verifyMasterPin("123456") && verifyLock("c1", "1111")
    private fun ConversationLockStore.holdsNothing() = !hasMasterPin() && !isLocked("c1") && lockedConversationIds.isEmpty()

    /** L'app d'avant : Ada s'y connecte, puis son compte quitte le téléphone. */
    private suspend fun adaWasHere(leavesATrace: (Launch) -> Unit) = Launch().run {
        tokenStore.jwt = "jwt-ada"
        tokenStore.userId = "ada"
        remember("ada")
        leavesATrace(this)
        retire("ada")
    }

    @Test
    fun `an account gone before the update finds its codes again when it comes back, a newcomer finds none`() = runTest {
        adaWasHere { it.onboarding.markSettled("ada") }

        val updated = Launch()
        assertThat(updated.locks.handOverSharedCodes()).isTrue()
        updated.signIn("eve")
        assertThat(updated.locks.holdsNothing()).isTrue()

        updated.retire("eve")
        updated.signIn("ada")
        assertThat(updated.locks.holdsEverything()).isTrue()
    }

    @Test
    fun `the conversations it once loaded name it as well`() = runTest {
        adaWasHere { it.regimes.confirmClear(listOf("c1")) }

        val updated = Launch()

        assertThat(updated.locks.handOverSharedCodes()).isTrue()
        assertThat(updated.locks.forAccount("ada").holdsEverything()).isTrue()
    }

    @Test
    fun `gone without a trace, its codes wait and belong to nobody, not even to it`() = runTest {
        adaWasHere {}

        val updated = Launch()
        assertThat(updated.locks.handOverSharedCodes()).isFalse()
        updated.signIn("eve")

        assertThat(updated.locks.holdsNothing()).isTrue()
        assertThat(Launch().locks.handOverSharedCodes()).isFalse()
        assertThat(Launch().locks.holdsNothing()).isTrue()
        assertThat(codes.keys()).containsExactly("master_pin", "lock_c1")
    }

    @Test
    fun `a sign-in that comes before the count does not enter it`() = runTest {
        Launch().remember("ada")

        val updated = Launch()
        updated.signIn("eve")
        assertThat(updated.locks.holdsNothing()).isTrue()

        assertThat(updated.locks.handOverSharedCodes()).isTrue()
        assertThat(updated.locks.holdsNothing()).isTrue()
        assertThat(codes.accounts()).containsExactly("ada")
    }

    @Test
    fun `counted once, the same accounts are served at the next launch, whatever happened to the list`() = runTest {
        Launch().run {
            remember("ada")
            remember("bob")
        }
        Launch().locks.countHeirs()

        Launch().run {
            saved.remove("bob")
            signIn("eve")
        }

        assertThat(Launch().locks.handOverSharedCodes()).isTrue()
        assertThat(codes.accounts()).containsExactly("ada", "bob")
    }

    @Test
    fun `once over, nothing is left to remember and nobody is counted again`() = runTest {
        Launch().remember("ada")
        Launch().locks.handOverSharedCodes()
        val file = device.file("meeshy_shared_lock_heirs")
        assertThat(file.all).isEmpty()

        val later = Launch()
        assertThat(later.locks.handOverSharedCodes()).isTrue()
        later.signIn("eve")

        assertThat(file.all).isEmpty()
    }

    // La liste des comptes

    @Test
    fun `a token renewed in the background, before anything reads the list, takes nobody out of it`() {
        Launch().run {
            remember("ada")
            remember("bob")
            signIn("ada")
        }

        Launch().tokenStore.run {
            jwt = "renewed"
            sessionToken = "renewed"
        }

        assertThat(Launch().saved.accounts.value.map { it.id }).containsExactly("ada", "bob")
    }

    @Test
    fun `an account written first at a launch joins the others`() {
        Launch().remember("ada")

        Launch().remember("bob")

        assertThat(Launch().saved.accounts.value.map { it.id }).containsExactly("ada", "bob")
    }

    @Test
    fun `a damaged list counts nobody, and the open account keeps its locks`() = runTest {
        Launch().run {
            remember("ada")
            tokenStore.jwt = "jwt-ada"
            tokenStore.userId = "ada"
        }
        device.file("meeshy_saved_accounts").edit().putString("items", "[damaged").apply()

        val updated = Launch()

        assertThat(updated.locks.handOverSharedCodes()).isFalse()
        assertThat(updated.locks.holdsEverything()).isTrue()
        assertThat(device.file("meeshy_shared_lock_heirs").all).isEmpty()
    }
}
