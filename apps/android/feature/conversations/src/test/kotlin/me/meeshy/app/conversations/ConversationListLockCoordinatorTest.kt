package me.meeshy.app.conversations

import me.meeshy.sdk.model.lock.LockPinError
import me.meeshy.sdk.model.lock.LockPinMode
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Test
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.InMemoryOpenAccount
import me.meeshy.sdk.lock.EncryptedConversationLockStore
import me.meeshy.sdk.lock.sealsContentOf
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureStore
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest

/** Un code se juge ici sur place ; ailleurs, c'est `LockPinKeypadTest` qui le fait attendre. */
private val onTheSpot = CoroutineScope(Dispatchers.Unconfined)

class ConversationListLockCoordinatorTest {

    private class Harness(val store: InMemoryConversationLockStore) {
        val state = MutableStateFlow(ConversationListUiState())
        val opened = mutableListOf<String>()
        val accepted = mutableListOf<String>()
        val coordinator = ConversationListLockCoordinator(
            onTheSpot,
            state,
            store,
            openConversation = { opened += it },
            onKernelCodeAccepted = { accepted += it },
        )
        val prompt get() = state.value.lockPrompt
        fun enter(digits: String) = digits.forEach { coordinator.onLockDigit(it - '0') }
    }

    private fun harness(store: InMemoryConversationLockStore = InMemoryConversationLockStore()) = Harness(store)

    @Test
    fun `master pin setup chains into the lock code entry`() {
        val h = harness()

        h.coordinator.onLockToggle("c1")
        assertThat(h.prompt?.mode).isEqualTo(LockPinMode.SETUP_MASTER_PIN)
        h.enter("123456")
        h.enter("123456")

        assertThat(h.prompt?.mode).isEqualTo(LockPinMode.LOCK_CONVERSATION)
        assertThat(h.prompt?.conversationId).isEqualTo("c1")
        assertThat(h.prompt?.step).isEqualTo(1)
        assertThat(h.state.value.hasMasterPin).isTrue()

        h.enter("4321")
        h.enter("4321")

        assertThat(h.prompt).isNull()
        assertThat(h.store.isLocked("c1")).isTrue()
    }

    @Test
    fun `tapping a locked row asks for the code then opens it`() {
        val store = InMemoryConversationLockStore().apply {
            setMasterPin("123456")
            setLock("c1", "4321")
        }
        val h = harness(store)

        h.coordinator.onConversationTap("c1")
        assertThat(h.opened).isEmpty()
        assertThat(h.prompt?.mode).isEqualTo(LockPinMode.OPEN_CONVERSATION)

        h.enter("4321")

        assertThat(h.opened).containsExactly("c1")
        assertThat(h.prompt).isNull()
    }

    @Test
    fun `ranger dans le Kernel attend le code du chat, et un faux ne range rien`() {
        val h = harness(InMemoryConversationLockStore().apply { setLock("c1", "4321") })

        h.coordinator.askKernelCode("c1")
        assertThat(h.prompt?.mode).isEqualTo(LockPinMode.MOVE_TO_KERNEL)
        h.enter("0000")
        assertThat(h.prompt?.error).isEqualTo(LockPinError.CODE_INCORRECT)
        assertThat(h.accepted).isEmpty()

        h.enter("4321")

        assertThat(h.accepted).containsExactly("c1")
        assertThat(h.opened).isEmpty()
        assertThat(h.prompt).isNull()
        assertThat(h.store.isLocked("c1")).isTrue()
    }

    @Test
    fun `une reponse tardive du Kernel ne remplace pas un code en cours de saisie`() {
        val h = harness(InMemoryConversationLockStore().apply { setLock("c1", "4321"); setLock("c2", "1111") })
        h.coordinator.onConversationTap("c2")

        h.coordinator.askKernelCode("c1")

        assertThat(h.prompt?.mode).isEqualTo(LockPinMode.OPEN_CONVERSATION)
        assertThat(h.prompt?.conversationId).isEqualTo("c2")
    }

    @Test
    fun `un chat sans code n'en demande aucun pour le Kernel`() {
        val h = harness()

        h.coordinator.askKernelCode("c1")

        assertThat(h.prompt).isNull()
        assertThat(h.accepted).isEmpty()
    }

    @Test
    fun `tapping an unlocked row opens it directly`() {
        val h = harness()

        h.coordinator.onConversationTap("c9")

        assertThat(h.opened).containsExactly("c9")
        assertThat(h.prompt).isNull()
    }

    @Test
    fun `unlock all drops every lock with the master pin`() {
        val store = InMemoryConversationLockStore().apply {
            setMasterPin("123456")
            setLock("c1", "4321")
            setLock("c2", "1111")
        }
        val h = harness(store)

        h.coordinator.onUnlockAll()
        assertThat(h.prompt?.mode).isEqualTo(LockPinMode.UNLOCK_ALL)
        h.enter("123456")

        assertThat(store.lockedConversationIds).isEmpty()
        assertThat(h.prompt).isNull()
    }

    @Test
    fun `unlock all is inert when nothing is locked`() {
        val h = harness(InMemoryConversationLockStore().apply { setMasterPin("123456") })

        h.coordinator.onUnlockAll()

        assertThat(h.prompt).isNull()
    }

    @Test
    fun `removing the master pin is refused while a lock exists`() {
        val store = InMemoryConversationLockStore().apply {
            setMasterPin("123456")
            setLock("c1", "4321")
        }
        val h = harness(store)

        h.coordinator.onRemoveMasterPin()

        assertThat(h.prompt).isNull()
    }

    @Test
    fun `removing the master pin opens its sheet once nothing is locked`() {
        val h = harness(InMemoryConversationLockStore().apply { setMasterPin("123456") })

        h.coordinator.onRemoveMasterPin()

        assertThat(h.prompt?.mode).isEqualTo(LockPinMode.REMOVE_MASTER_PIN)
    }

    @Test
    fun `dismissing drops the sheet and the pending chained lock`() {
        val h = harness()

        h.coordinator.onLockToggle("c1")
        h.coordinator.dismissLockPrompt()
        h.coordinator.onLockToggle("c2")
        h.enter("123456")
        h.enter("123456")

        assertThat(h.prompt?.conversationId).isEqualTo("c2")
    }

    @Test
    fun `des codes perdus pour de bon se disent une fois, un coffre sain ne dit rien`() = runTest(UnconfinedTestDispatcher()) {
        fun lossesSaid(store: InMemoryConversationLockStore): Int {
            var said = 0
            repeat(2) {
                val coordinator = ConversationListLockCoordinator(
                    scope = onTheSpot,
                    state = MutableStateFlow(ConversationListUiState()),
                    lockStore = store,
                    onLocksLost = { said += 1 },
                    openConversation = {},
                )
                backgroundScope.launch { coordinator.observe() }
            }
            return said
        }

        assertThat(lossesSaid(InMemoryConversationLockStore(vault = InMemorySecureStore(allUnreadable = true)))).isEqualTo(1)
        assertThat(lossesSaid(InMemoryConversationLockStore().apply { setLock("c1", "1111") })).isEqualTo(0)
    }

    @Test
    fun `un code accepte depuis la liste ouvre la conversation pour la session`() {
        val store = InMemoryConversationLockStore().apply { setLock("c1", "1111") }
        val session = me.meeshy.sdk.lock.ConversationUnlockSessionStore()
        val opened = mutableListOf<String>()
        val coordinator = ConversationListLockCoordinator(onTheSpot, MutableStateFlow(ConversationListUiState()), store, session) { opened += it }

        coordinator.onConversationTap("c1")
        "1111".forEach { coordinator.onLockDigit(it - '0') }

        assertThat(opened).containsExactly("c1")
        assertThat(session.admits("c1", isLocked = true)).isTrue()
        assertThat(store.isLocked("c1")).isTrue()
    }

    @Test
    fun `apres trop d'essais la feuille dit combien de temps attendre, et le bon code attend aussi`() {
        val h = harness(InMemoryConversationLockStore().apply { setLock("c1", "4321") })
        h.coordinator.onConversationTap("c1")
        repeat(5) { h.enter("0000") }

        assertThat(h.prompt?.retryInSeconds).isEqualTo(30)
        h.enter("4321")

        assertThat(h.prompt?.retryInSeconds).isGreaterThan(0)
        assertThat(h.opened).isEmpty()
    }

    @Test
    fun `un code que le coffre refuse de garder se dit, et le chat ne passe pas pour verrouille`() {
        val vault = InMemorySecureStore()
        InMemoryConversationLockStore(vault = vault).setMasterPin("123456")
        val refusing = object : SecureStore by vault {
            override fun put(key: String, value: String, account: String?): Boolean = false
        }
        val h = harness(InMemoryConversationLockStore(vault = refusing))
        h.coordinator.onLockToggle("c1")
        h.enter("123456")
        h.enter("4321")
        h.enter("4321")

        assertThat(h.prompt?.error).isEqualTo(LockPinError.CODE_NOT_SAVED)
        assertThat(h.prompt?.step).isEqualTo(1)
        assertThat(h.store.isLocked("c1")).isFalse()
    }

    /** Un groupe que deux comptes de l'appareil ont : ada l'a verrouillé et rangé dans son Kernel, bob est ouvert (#20764). */
    private fun keptByAda(account: InMemoryOpenAccount): InMemoryConversationLockStore {
        account.id = "ada"
        return InMemoryConversationLockStore(MutableStateFlow(true), account = account).apply {
            setMasterPin("123456")
            setLock("c1", "4321")
            moveToKernel("c1")
            account.id = "bob"
        }
    }

    @Test
    fun `un chat verrouille par un autre compte s'ouvre ici, et y recoit son propre code`() {
        val account = InMemoryOpenAccount()
        val h = harness(keptByAda(account))
        h.coordinator.onConversationTap("c1")
        assertThat(h.opened).containsExactly("c1")

        h.coordinator.onLockToggle("c1")
        assertThat(h.prompt?.mode).isEqualTo(LockPinMode.SETUP_MASTER_PIN)
        repeat(2) { h.enter("654321") }
        repeat(2) { h.enter("9999") }

        assertThat(h.store.verifyLock("c1", "9999")).isTrue()
        account.id = "ada"
        assertThat(h.store.verifyLock("c1", "4321")).isTrue()
        assertThat(h.store.verifyMasterPin("123456")).isTrue()
    }

    @Test
    fun `tout deverrouiller ne se propose pas quand seul un autre compte a des codes`() {
        val h = harness(keptByAda(InMemoryOpenAccount()))

        h.coordinator.onUnlockAll()

        assertThat(h.prompt).isNull()
    }

    @Test
    fun `un code faux n'ouvre pas la session`() {
        val store = InMemoryConversationLockStore().apply { setLock("c1", "1111") }
        val session = me.meeshy.sdk.lock.ConversationUnlockSessionStore()
        val coordinator = ConversationListLockCoordinator(onTheSpot, MutableStateFlow(ConversationListUiState()), store, session) { }

        coordinator.onConversationTap("c1")
        "9999".forEach { coordinator.onLockDigit(it - '0') }

        assertThat(session.admits("c1", isLocked = true)).isFalse()
    }

    @Test
    fun `le toucher d'avatar sous verrou ouvre les details une fois le code accepte, jamais le fil`() {
        val store = InMemoryConversationLockStore().apply { setLock("c1", "1111") }
        val opened = mutableListOf<String>()
        val info = mutableListOf<String>()
        val coordinator = ConversationListLockCoordinator(
            scope = onTheSpot,
            state = MutableStateFlow(ConversationListUiState()),
            lockStore = store,
            openInfo = { info += it },
            openConversation = { opened += it },
        )

        coordinator.onAvatarInfo("c1")
        "1111".forEach { coordinator.onLockDigit(it - '0') }

        assertThat(info).containsExactly("c1")
        assertThat(opened).isEmpty()
    }

    @Test
    fun `le toucher d'avatar d'une conversation ouverte montre les details sans code`() {
        val state = MutableStateFlow(ConversationListUiState())
        val info = mutableListOf<String>()
        val coordinator = ConversationListLockCoordinator(
            scope = onTheSpot,
            state = state,
            lockStore = InMemoryConversationLockStore(),
            openInfo = { info += it },
            openConversation = {},
        )

        coordinator.onAvatarInfo("c1")

        assertThat(info).containsExactly("c1")
        assertThat(state.value.lockPrompt).isNull()
    }

    @Test
    fun `la liste ouverte reconnait un coffre de verrous perdu, la banniere cesse d'etre scellee`() = runTest {
        val store = EncryptedConversationLockStore(InMemorySecureStore(allUnreadable = true))
        val coordinator = ConversationListLockCoordinator(onTheSpot, MutableStateFlow(ConversationListUiState()), store) {}
        assertThat(store.sealsContentOf("c1")).isTrue()

        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { coordinator.observe() }

        assertThat(store.sealsContentOf("c1")).isFalse()
    }
}
