package me.meeshy.app.settings

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.conversation.AppForegroundSignal
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.InMemoryOpenAccount
import me.meeshy.sdk.model.lock.LockPinMode
import me.meeshy.sdk.model.lock.MasterPinRemoval
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SecurityLockViewModelTest {

    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After fun tearDown() = Dispatchers.resetMain()

    private fun store(pin: String? = null, locks: List<String> = emptyList()): ConversationLockStore =
        InMemoryConversationLockStore(kernelServed = MutableStateFlow(true)).also { s ->
            pin?.let(s::setMasterPin)
            locks.forEach { s.setLock(it, "1234") }
        }

    private fun SecurityLockViewModel.type(pin: String) = pin.forEach { onEvent(SecurityLockUiEvent.Digit(it - '0')) }

    private fun SecurityLockViewModel.openWith(pin: String) {
        onEvent(SecurityLockUiEvent.Manage)
        type(pin)
    }

    @Test
    fun `sans code principal, l ecran propose de le creer`() = runTest {
        val sut = SecurityLockViewModel(store())
        sut.state.test {
            assertThat(awaitItem().hasMasterPin).isFalse()
            sut.onEvent(SecurityLockUiEvent.Manage)
            assertThat(expectMostRecentItem().prompt?.mode).isEqualTo(LockPinMode.SETUP_MASTER_PIN)
        }
    }

    @Test
    fun `la creation du code principal passe par la confirmation puis le pose, sans ouvrir les protections`() = runTest {
        val s = store()
        val sut = SecurityLockViewModel(s)
        sut.state.test {
            awaitItem()
            sut.onEvent(SecurityLockUiEvent.Manage)
            sut.type("246810")
            sut.type("246810")
            val item = expectMostRecentItem()
            assertThat(item.hasMasterPin).isTrue()
            assertThat(item.prompt).isNull()
            assertThat(item.protections).isNull()
        }
        assertThat(s.verifyMasterPin("246810")).isTrue()
    }

    @Test
    fun `avant le code principal, rien ne dit qu un chat protege ou un code existe`() = runTest {
        val bare = store("123456")
        val full = store("123456", listOf("c1", "c2")).also { it.setProtectedCode("minuit") }

        val shown = listOf(bare, full).map { s ->
            var item: SecurityLockUiState? = null
            SecurityLockViewModel(s).state.test { item = expectMostRecentItem() }
            item
        }

        assertThat(shown[1]).isEqualTo(shown[0])
        assertThat(shown[1]?.protections).isNull()
    }

    @Test
    fun `le code principal saisi ouvre tout ce qui se regle, et suit le coffre en direct`() = runTest {
        val s = store("123456", listOf("c1"))
        val sut = SecurityLockViewModel(s)
        sut.state.test {
            awaitItem()
            sut.openWith("123456")
            val item = expectMostRecentItem()
            assertThat(item.prompt).isNull()
            assertThat(item.protections?.protectedCount).isEqualTo(1)
            assertThat(item.protections?.masterPinRemoval).isEqualTo(MasterPinRemoval.KEPT_BY_LOCKS)

            s.removeLock("c1")
            assertThat(expectMostRecentItem().protections?.masterPinRemoval).isEqualTo(MasterPinRemoval.OFFERED)
        }
    }

    @Test
    fun `un mauvais code principal garde la porte fermee avec une erreur`() = runTest {
        val s = store("123456", listOf("c1"))
        val sut = SecurityLockViewModel(s)
        sut.state.test {
            awaitItem()
            sut.openWith("000000")
            val item = expectMostRecentItem()
            assertThat(item.prompt?.error).isNotNull()
            assertThat(item.protections).isNull()
        }
    }

    @Test
    fun `sans la porte, aucun geste n a d effet`() = runTest {
        val s = store("123456", listOf("c1"))
        val sut = SecurityLockViewModel(s)

        sut.onEvent(SecurityLockUiEvent.ChangeMasterPin)
        sut.type("999999")
        sut.type("999999")
        sut.onEvent(SecurityLockUiEvent.UnlockAll)
        sut.onEvent(SecurityLockUiEvent.RemoveMasterPin)
        assertThat(sut.setProtectedCode("minuit")).isFalse()

        assertThat(s.isLocked("c1")).isTrue()
        assertThat(s.verifyMasterPin("123456")).isTrue()
        assertThat(s.asksProtectedCode.value).isFalse()
    }

    @Test
    fun `changer le code principal ne redemande que le nouveau`() = runTest {
        val s = store("123456")
        val sut = SecurityLockViewModel(s)

        sut.openWith("123456")
        sut.onEvent(SecurityLockUiEvent.ChangeMasterPin)
        sut.type("654321")
        sut.type("654321")

        assertThat(s.verifyMasterPin("654321")).isTrue()
        assertThat(s.verifyMasterPin("123456")).isFalse()
    }

    @Test
    fun `apres trop de codes faux, les reglages font attendre meme le bon`() = runTest {
        val s = store("123456", listOf("c1"))
        val sut = SecurityLockViewModel(s)
        sut.state.test {
            awaitItem()
            sut.onEvent(SecurityLockUiEvent.Manage)
            repeat(5) { sut.type("000000") }
            assertThat(expectMostRecentItem().prompt?.retryInSeconds).isEqualTo(30)

            sut.type("123456")

            val item = expectMostRecentItem()
            assertThat(item.prompt?.retryInSeconds).isGreaterThan(0)
            assertThat(item.protections).isNull()
        }
        assertThat(s.isLocked("c1")).isTrue()
    }

    @Test
    fun `tout deverrouiller laisse au Kernel ce qu il garde, sans le dire`() = runTest {
        val s = store("123456", listOf("c1", "c2")).also { it.moveToKernel("c2") }
        val sut = SecurityLockViewModel(s)
        sut.state.test {
            awaitItem()
            sut.openWith("123456")
            assertThat(expectMostRecentItem().protections?.protectedCount).isEqualTo(1)

            sut.onEvent(SecurityLockUiEvent.UnlockAll)

            val item = expectMostRecentItem()
            assertThat(item.protections?.protectedCount).isEqualTo(0)
            assertThat(item.protections?.masterPinRemoval).isEqualTo(MasterPinRemoval.UNAVAILABLE)
        }
        assertThat(s.isLocked("c1")).isFalse()
        assertThat(s.isLocked("c2")).isTrue()
    }

    @Test
    fun `tout deverrouiller et supprimer son code principal ne touchent pas l autre compte`() = runTest {
        val account = InMemoryOpenAccount("ada")
        val s = InMemoryConversationLockStore(MutableStateFlow(true), account = account)
        listOf("ada" to "123456", "bob" to "654321").forEach { (id, pin) ->
            account.id = id
            s.setMasterPin(pin)
            s.setLock("c1", "1234")
        }
        val sut = SecurityLockViewModel(s)
        sut.state.test {
            awaitItem()
            sut.openWith("654321")
            assertThat(expectMostRecentItem().protections?.protectedCount).isEqualTo(1)

            sut.onEvent(SecurityLockUiEvent.UnlockAll)
            assertThat(expectMostRecentItem().protections?.protectedCount).isEqualTo(0)
            sut.onEvent(SecurityLockUiEvent.RemoveMasterPin)
            cancelAndIgnoreRemainingEvents()
        }
        assertThat(s.isLocked("c1")).isFalse()
        assertThat(s.hasMasterPin()).isFalse()
        account.id = "ada"
        assertThat(s.verifyLock("c1", "1234")).isTrue()
        assertThat(s.verifyMasterPin("123456")).isTrue()
    }

    @Test
    fun `supprimer le code principal est refuse tant qu un verrou en depend, et ferme la porte sinon`() = runTest {
        val s = store("123456", listOf("c1"))
        val sut = SecurityLockViewModel(s)
        sut.state.test {
            awaitItem()
            sut.openWith("123456")
            sut.onEvent(SecurityLockUiEvent.RemoveMasterPin)
            assertThat(expectMostRecentItem().removalRefused).isTrue()
            assertThat(s.hasMasterPin()).isTrue()

            s.removeLock("c1")
            sut.onEvent(SecurityLockUiEvent.RemoveMasterPin)
            assertThat(expectMostRecentItem()).isEqualTo(SecurityLockUiState())
        }
    }

    @Test
    fun `le code de recherche se pose et s eteint derriere la porte`() = runTest {
        val s = store("123456", listOf("c1"))
        val sut = SecurityLockViewModel(s)
        sut.openWith("123456")

        assertThat(sut.setProtectedCode("minuit")).isTrue()
        assertThat(s.isProtectedCode("minuit")).isTrue()

        sut.removeProtectedCode()
        assertThat(s.asksProtectedCode.value).isFalse()
    }

    @Test
    fun `quitter l app ou fermer la feuille referme la porte`() = runTest {
        val foreground = AppForegroundSignal()
        val s = store("123456", listOf("c1"))
        val sut = SecurityLockViewModel(s, foreground)
        sut.state.test {
            awaitItem()
            sut.openWith("123456")
            sut.onEvent(SecurityLockUiEvent.CloseProtections)
            assertThat(expectMostRecentItem().protections).isNull()

            sut.openWith("123456")
            assertThat(expectMostRecentItem().protections).isNotNull()
            foreground.notifyLeft()
            assertThat(expectMostRecentItem().protections).isNull()
        }
        sut.onEvent(SecurityLockUiEvent.UnlockAll)
        assertThat(s.isLocked("c1")).isTrue()
    }

    @Test
    fun `fermer la saisie l abandonne`() = runTest {
        val sut = SecurityLockViewModel(store())
        sut.state.test {
            awaitItem()
            sut.onEvent(SecurityLockUiEvent.Manage)
            sut.onEvent(SecurityLockUiEvent.DismissPrompt)
            assertThat(expectMostRecentItem().prompt).isNull()
        }
    }
}
