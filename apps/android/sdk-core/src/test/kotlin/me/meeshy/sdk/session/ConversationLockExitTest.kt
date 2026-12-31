package me.meeshy.sdk.session

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.auth.AccountResume
import me.meeshy.sdk.auth.AccountSessions
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.category.InMemoryCategorySnapshotStore
import me.meeshy.sdk.chat.InMemoryConversationDraftStore
import me.meeshy.sdk.friend.BlockCache
import me.meeshy.sdk.friend.FriendshipCache
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelDoor
import me.meeshy.sdk.lock.KnownAccounts
import me.meeshy.sdk.lock.OpenAccount
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.auth.ServerEnvironment
import me.meeshy.sdk.model.lock.ConversationShelter
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.net.EncryptedTokenStore
import me.meeshy.sdk.net.InMemoryServerEnvironmentStore
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.notification.NotificationRepository
import me.meeshy.sdk.story.InMemoryStoryComposerDraftStore
import me.meeshy.sdk.sync.SyncSeqTracker
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #20761, #26829 — quitter un compte n'ouvre jamais ses chats protégés : « Changer de compte », la dernière déconnexion, le
 * dernier compte retiré de l'appareil. À son retour, chaque chat redemande son code. De bout en bout : le vrai
 * [AuthRepository], le vrai [DefaultSessionTeardown] et tout ce qu'il vide des verrous, les vrais coffres en mémoire. Et ce
 * que le compte suivant trouve est vide : chaque compte a ses codes (#20764).
 */
@RunWith(RobolectricTestRunner::class)
class ConversationLockExitTest {

    private lateinit var db: MeeshyDatabase

    private val tokens = InMemoryTokenStore()
    private val accounts = InMemorySavedAccountsStore()
    private val openAccount = object : OpenAccount {
        override val id: String? get() = tokens.userId
        override val ids: Flow<String?> = flowOf(null)
    }
    private val passes = ConversationUnlockSessionStore(openAccount)
    private val locks = InMemoryConversationLockStore(
        kernelServed = MutableStateFlow(true),
        account = openAccount,
        known = KnownAccounts { accounts.accounts.value.mapTo(mutableSetOf()) { it.id } },
    )
    private val api = mockk<AuthApi>().also { coEvery { it.logout(any(), any()) } returns ApiResponse(success = true) }

    private lateinit var teardown: DefaultSessionTeardown
    private lateinit var auth: AuthRepository
    private lateinit var sessions: AccountSessions

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), MeeshyDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        teardown = teardown()
        auth = AuthRepository(api, tokens, SessionRepository(api, tokens), teardown, SyncSeqTracker())
        sessions = AccountSessions(auth, accounts, InMemoryServerEnvironmentStore(), MeeshyConfig()) { 1_000L }
    }

    private fun teardown() =
        DefaultSessionTeardown(
            database = db,
            categorySnapshotStore = InMemoryCategorySnapshotStore(),
            conversationDraftStore = InMemoryConversationDraftStore(),
            storyComposerDraftStore = InMemoryStoryComposerDraftStore(),
            friendshipCache = FriendshipCache(),
            notificationRepository = NotificationRepository(mockk(relaxed = true)),
            blockCache = BlockCache(),
            perAccountCaches = setOf(passes, KernelConversations(locks, passes), KernelDoor()),
        )

    @After
    fun tearDown() {
        db.close()
    }

    private fun signIn(id: String, keepsSession: Boolean = true) {
        tokens.userId = id
        tokens.jwt = "jwt-$id"
        tokens.sessionToken = "s-$id"
        accounts.upsert(
            SavedAccount(
                id = id,
                username = id,
                displayName = null,
                avatarUrl = null,
                lastActiveAtMillis = 1L,
                keepsSession = keepsSession,
                serverOrigin = ServerEnvironment.PRODUCTION.origin,
            ),
        )
    }

    private fun protectChats() {
        locks.setMasterPin(PIN)
        assertThat(locks.setProtectedCode(SEARCH_CODE)).isTrue()
        locks.setLock(SIMPLE_CHAT, CODE)
        locks.setLock(KERNEL_CHAT, CODE)
        assertThat(locks.moveToKernel(KERNEL_CHAT)).isTrue()
        passes.unlock(SIMPLE_CHAT)
        passes.unlock(KERNEL_CHAT)
    }

    private fun assertEveryCodeIsStillAsked() {
        assertThat(locks.verifyMasterPin(PIN)).isTrue()
        assertThat(locks.isProtectedCode(SEARCH_CODE)).isTrue()
        assertThat(locks.isLocked(SIMPLE_CHAT)).isTrue()
        assertThat(locks.verifyLock(SIMPLE_CHAT, CODE)).isTrue()
        assertThat(locks.isLocked(KERNEL_CHAT)).isTrue()
        assertThat(locks.shelter).isEqualTo(ConversationShelter(protectedIds = setOf(SIMPLE_CHAT), kernelIds = setOf(KERNEL_CHAT)))
        assertThat(passes.admits(SIMPLE_CHAT, isLocked = true)).isFalse()
        assertThat(passes.admits(KERNEL_CHAT, isLocked = true)).isFalse()
    }

    private suspend fun reopen(id: String) {
        val account = accounts.accounts.value.first { it.id == id }
        assertThat(sessions.resume(account)).isEqualTo(AccountResume.RESUMED)
        assertThat(tokens.userId).isEqualTo(id)
    }

    @Test
    fun `leaving a kept account then reopening it asks every code again`() = runTest {
        signIn("ada")
        protectChats()

        sessions.leaveActive()
        assertThat(tokens.isAuthenticated).isFalse()
        reopen("ada")

        assertEveryCodeIsStillAsked()
    }

    @Test
    fun `a second account signed in then out in between erases nothing`() = runTest {
        signIn("ada")
        protectChats()

        sessions.leaveActive()
        signIn("bob")
        auth.logout()
        reopen("ada")

        assertEveryCodeIsStillAsked()
    }

    @Test
    fun `a second account without a Kernel gives back none of the first one's chats`() = runTest {
        signIn("ada")
        protectChats()

        sessions.leaveActive()
        signIn("bob")
        assertThat(locks.shelter).isEqualTo(ConversationShelter())
        KernelConversations(locks, passes).release()
        sessions.leaveActive()
        reopen("ada")

        assertEveryCodeIsStillAsked()
    }

    @Test
    fun `a session vault that cannot be read erases no code`() = runTest {
        signIn("ada")
        protectChats()
        tokens.detach()

        val unreadable = EncryptedTokenStore(InMemorySecureStore(allUnreadable = true))
        LaunchPurgeHook(unreadable, teardown).onAppCreate()
        tokens.userId = "ada"

        assertEveryCodeIsStillAsked()
    }

    @Test
    fun `the process that restarts on the sign-in page erases nothing while an account is kept`() = runTest {
        signIn("ada")
        protectChats()

        sessions.leaveActive()
        LaunchPurgeHook(tokens, teardown).onAppCreate()
        reopen("ada")

        assertEveryCodeIsStillAsked()
    }

    @Test
    fun `the last session signed out leaves every code for the next sign-in`() = runTest {
        signIn("ada")
        protectChats()

        auth.logout()
        assertThat(tokens.isAuthenticated).isFalse()
        signIn("ada")

        assertEveryCodeIsStillAsked()
    }

    @Test
    fun `an account left without keeping its session finds every code again`() = runTest {
        signIn("ada", keepsSession = false)
        protectChats()

        sessions.leaveActive()
        signIn("ada", keepsSession = false)

        assertEveryCodeIsStillAsked()
    }

    @Test
    fun `the last sleeping account removed from the sign-in page leaves every code`() = runTest {
        signIn("ada")
        protectChats()
        sessions.leaveActive()

        accounts.remove("ada")
        auth.closeKeptSession("ada", reachesItsServer = false)
        LaunchPurgeHook(tokens, teardown).onAppCreate()
        signIn("ada")

        assertEveryCodeIsStillAsked()
    }

    @Test
    fun `the next account to sign in finds no code, sets its own for the same chat, and the first one keeps its own`() = runTest {
        signIn("ada")
        protectChats()

        auth.logout()
        signIn("bob")

        assertThat(locks.hasMasterPin()).isFalse()
        assertThat(locks.lockedConversationIds).isEmpty()
        assertThat(locks.isProtectedCode(SEARCH_CODE)).isFalse()
        locks.setMasterPin("654321")
        locks.setLock(SIMPLE_CHAT, "2222")
        passes.unlock(SIMPLE_CHAT)
        locks.removeAllLocks()
        locks.forceRemoveMasterPin()

        auth.logout()
        signIn("ada")

        assertEveryCodeIsStillAsked()
    }

    /** Déconnecté, l'appareil porte encore les codes : la sauvegarde des jetons le voit (#26829). */
    @Test
    fun `with nobody signed in every locked chat stays shut and the device still holds codes`() = runTest {
        signIn("ada")
        protectChats()
        auth.logout()
        tokens.userId = null

        assertThat(locks.isLocked(SIMPLE_CHAT)).isTrue()
        assertThat(locks.shelter.isInKernel(KERNEL_CHAT)).isTrue()
        assertThat(locks.verifyLock(SIMPLE_CHAT, CODE)).isFalse()
        assertThat(locks.setLock("other", CODE)).isFalse()
        assertThat(locks.isLocked("other")).isFalse()
        assertThat(locks.holdsCodes).isTrue()
    }

    @Test
    fun `a sleeping account removed erases nothing while another one is kept`() = runTest {
        signIn("bob")
        sessions.leaveActive()
        signIn("ada")
        protectChats()
        sessions.leaveActive()

        accounts.remove("bob")
        auth.closeKeptSession("bob", reachesItsServer = false)
        reopen("ada")

        assertEveryCodeIsStillAsked()
    }

    private companion object {
        const val SIMPLE_CHAT = "c-simple"
        const val KERNEL_CHAT = "c-kernel"
        const val CODE = "1111"
        const val PIN = "123456"
        const val SEARCH_CODE = "4321"
    }
}
