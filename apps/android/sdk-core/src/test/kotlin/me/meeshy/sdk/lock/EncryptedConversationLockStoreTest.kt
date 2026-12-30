package me.meeshy.sdk.lock

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.lock.ConversationShelter
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureRead
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.model.security.VaultCondition
import org.junit.Test

class EncryptedConversationLockStoreTest {

    private fun store(vault: InMemorySecureStore = InMemorySecureStore()) = EncryptedConversationLockStore(vault)

    @Test
    fun `PIN maitre pose verifie et retire`() {
        val sut = store()
        assertThat(sut.hasMasterPin()).isFalse()
        sut.setMasterPin("123456")
        assertThat(sut.hasMasterPin()).isTrue()
        assertThat(sut.verifyMasterPin("123456")).isTrue()
        assertThat(sut.verifyMasterPin("000000")).isFalse()
        sut.removeMasterPin()
        assertThat(sut.hasMasterPin()).isFalse()
    }

    @Test
    fun `removeMasterPin est sans effet tant qu'une conversation est verrouillee`() {
        val sut = store()
        sut.setMasterPin("123456")
        sut.setLock("c1", "1111")
        sut.removeMasterPin()
        assertThat(sut.hasMasterPin()).isTrue()
        sut.forceRemoveMasterPin()
        assertThat(sut.hasMasterPin()).isFalse()
    }

    @Test
    fun `verrous isoles par conversation et flux a jour`() {
        val sut = store()
        assertThat(sut.lockedConversationIdsFlow.value).isEmpty()
        sut.setLock("c1", "1111")
        sut.setLock("c2", "2222")
        assertThat(sut.verifyLock("c1", "2222")).isFalse()
        assertThat(sut.verifyLock("c1", "1111")).isTrue()
        assertThat(sut.lockedConversationIdsFlow.value).containsExactly("c1", "c2")
        sut.removeLock("c1")
        assertThat(sut.isLocked("c1")).isFalse()
        assertThat(sut.lockedConversationIdsFlow.value).containsExactly("c2")
        sut.removeAllLocks()
        assertThat(sut.lockedConversationIds).isEmpty()
        assertThat(sut.lockedConversationIdsFlow.value).isEmpty()
    }

    @Test
    fun `resetForLogout efface PIN maitre et verrous`() {
        val sut = store()
        sut.setMasterPin("123456")
        sut.setLock("c1", "1111")
        sut.resetForLogout()
        assertThat(sut.hasMasterPin()).isFalse()
        assertThat(sut.lockedConversationIds).isEmpty()
    }

    @Test
    fun `les PIN deja ranges sous les cles historiques restent valides`() {
        val vault = InMemorySecureStore()
        store(vault).apply {
            setMasterPin("123456")
            setLock("c1", "1111")
        }
        val reopened = store(vault)
        assertThat(reopened.verifyMasterPin("123456")).isTrue()
        assertThat(reopened.verifyLock("c1", "1111")).isTrue()
        assertThat(reopened.lockedConversationIdsFlow.value).containsExactly("c1")
        assertThat(vault.keys()).containsExactly("master_pin", "lock_c1")
    }

    @Test
    fun `un coffre illisible scelle le contenu poussé mais n'invente aucun verrou pour la porte du routeur`() {
        val sut = store(InMemorySecureStore(allUnreadable = true))

        assertThat(sut.sealsContentOf("c1")).isTrue()
        assertThat(sut.isLocked("c1")).isFalse()
    }

    @Test
    fun `un coffre lisible ne scelle que la conversation verrouillee`() {
        val sut = store().apply { setLock("c1", "1111") }

        assertThat(sut.sealsContentOf("c1")).isTrue()
        assertThat(sut.sealsContentOf("c2")).isFalse()
    }

    @Test
    fun `un coffre recree que l'app a reconnu perdu ne scelle plus`() {
        val sut = store(InMemorySecureStore(allUnreadable = true))

        sut.acknowledgeLostLocks()

        assertThat(sut.sealsContentOf("c1")).isFalse()
    }

    // Un coffre qui ne s'ouvre pas n'est pas un coffre perdu

    /** Le fichier est intact, le Keystore ne répond pas ; [answers] le rend à lui-même, dans le même lancement. */
    private class ShutVault(private val behind: InMemorySecureStore) : SecureStore by behind {
        var answers = false
        var acknowledged = 0
        var erased = 0

        override fun get(key: String, account: String?): String? = if (answers) behind.get(key, account) else null
        override fun read(key: String, account: String?): SecureRead = if (answers) behind.read(key, account) else SecureRead.Unreadable
        override fun readableKeys(account: String?): Set<String>? = if (answers) behind.readableKeys(account) else null
        override fun condition(account: String?): VaultCondition = if (answers) behind.condition(account) else VaultCondition.SHUT
        override fun put(key: String, value: String, account: String?): Boolean = answers && behind.put(key, value, account)
        override fun remove(key: String, account: String?) {
            if (answers) behind.remove(key, account)
        }

        override fun acknowledgeRecovery(account: String?) {
            acknowledged++
        }

        override fun clearAll() {
            erased++
            behind.clearAll()
        }
    }

    @Test
    fun `une perte durable se dit une fois, puis plus jamais`() {
        val sut = store(InMemorySecureStore(allUnreadable = true))

        assertThat(sut.acknowledgeLostLocks()).isTrue()
        assertThat(sut.acknowledgeLostLocks()).isFalse()
    }

    @Test
    fun `un coffre sain ou ferme pour cette fois n'annonce aucune perte et n'en acquitte aucune`() {
        val vault = ShutVault(InMemorySecureStore())
        val sut = EncryptedConversationLockStore(vault)

        assertThat(store().acknowledgeLostLocks()).isFalse()
        assertThat(sut.acknowledgeLostLocks()).isFalse()

        assertThat(vault.acknowledged).isEqualTo(0)
        assertThat(sut.sealsContentOf("c1")).isTrue()
    }

    @Test
    fun `un coffre qui repond enfin rend ses verrous et son Kernel dans le meme lancement`() = runTest {
        val behind = InMemorySecureStore()
        kernelStore(behind).apply {
            moveToKernel("c1")
            setProtectedCode("nuage")
        }
        val vault = ShutVault(behind)
        val sut = EncryptedConversationLockStore(vault, served)

        sut.shelterFlow.test {
            assertThat(awaitItem()).isEqualTo(ConversationShelter())
            assertThat(sut.shelterFor(listOf("c1", "c2"))).isEqualTo(ConversationShelter())

            vault.answers = true

            assertThat(sut.isLocked("c2")).isTrue()
            var followed = awaitItem()
            while (followed != sut.shelter) followed = awaitItem()
            assertThat(followed).isEqualTo(ConversationShelter(protectedIds = setOf("c2"), kernelIds = setOf("c1")))
            cancelAndIgnoreRemainingEvents()
        }
        assertThat(sut.verifyLock("c2", "2222")).isTrue()
        assertThat(sut.lockCount.value).isEqualTo(2)
        assertThat(sut.masterPinConfigured.value).isTrue()
    }

    @Test
    fun `la derniere deconnexion efface aussi un coffre qui ne s'ouvre pas`() {
        val behind = InMemorySecureStore()
        kernelStore(behind).setProtectedCode("nuage")
        val vault = ShutVault(behind)
        val sut = EncryptedConversationLockStore(vault, served)

        sut.resetForLogout()

        assertThat(vault.erased).isEqualTo(1)
        assertThat(behind.keys()).isEmpty()
        assertThat(sut.masterPinConfigured.value).isFalse()
        assertThat(sut.asksProtectedCode.value).isFalse()
    }

    // Les chats rangés dans le Kernel (#26785)

    private val served = MutableStateFlow(true)

    private fun kernelStore(vault: InMemorySecureStore = InMemorySecureStore()) =
        EncryptedConversationLockStore(vault, served).apply {
            setMasterPin("123456")
            setLock("c1", "1111")
            setLock("c2", "2222")
        }

    @Test
    fun `seul un chat protege se range dans le Kernel, et il garde son verrou`() {
        val sut = kernelStore()

        assertThat(sut.moveToKernel("libre")).isFalse()
        assertThat(sut.moveToKernel("c1")).isTrue()
        assertThat(sut.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("c2"), kernelIds = setOf("c1")))
        assertThat(sut.isLocked("c1")).isTrue()
        assertThat(sut.lockedConversationIds).containsExactly("c1", "c2")
    }

    @Test
    fun `un rangement que le coffre refuse n'a pas eu lieu`() {
        val vault = InMemorySecureStore()
        kernelStore(vault)
        val refusing = EncryptedConversationLockStore(
            object : SecureStore by vault {
                override fun put(key: String, value: String, account: String?): Boolean = false
            },
            served,
        )

        assertThat(refusing.moveToKernel("c1")).isFalse()
        assertThat(refusing.shelter.protectedIds).containsExactly("c1", "c2")
    }

    @Test
    fun `le rangement survit au lancement suivant`() {
        val vault = InMemorySecureStore()
        kernelStore(vault).moveToKernel("c1")

        assertThat(EncryptedConversationLockStore(vault, served).shelter.kernelIds).containsExactly("c1")
    }

    @Test
    fun `un Kernel que le serveur ne sert plus rend ses chats aux chats proteges, en direct`() = runTest {
        val sut = kernelStore().apply { moveToKernel("c1") }

        sut.shelterFlow.test {
            assertThat(awaitItem().kernelIds).containsExactly("c1")
            served.value = false
            assertThat(awaitItem()).isEqualTo(ConversationShelter(protectedIds = setOf("c1", "c2")))
        }
        assertThat(sut.verifyLock("c1", "1111")).isTrue()
    }

    @Test
    fun `lever le verrou d'un chat le sort aussi du Kernel`() {
        val sut = kernelStore().apply { moveToKernel("c1") }

        sut.removeLock("c1")
        sut.setLock("c1", "3333")

        assertThat(sut.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("c1", "c2")))
    }

    @Test
    fun `tout deverrouiller ne sort rien du Kernel`() {
        val sut = kernelStore().apply { moveToKernel("c1") }

        sut.removeLocksOutsideKernel()

        assertThat(sut.shelter).isEqualTo(ConversationShelter(kernelIds = setOf("c1")))
        assertThat(sut.isLocked("c2")).isFalse()
        sut.removeMasterPin()
        assertThat(sut.hasMasterPin()).isTrue()
    }

    @Test
    fun `un Kernel detruit rend tout ce qu'il rangeait`() {
        val sut = kernelStore().apply { moveToKernel("c1") }

        sut.releaseKernelConversations()

        assertThat(sut.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("c1", "c2")))
    }

    @Test
    fun `la deconnexion efface le rangement et le code des chats proteges`() {
        val vault = InMemorySecureStore()
        val sut = kernelStore(vault).apply {
            moveToKernel("c1")
            setProtectedCode("nuage")
        }

        sut.resetForLogout()

        assertThat(vault.keys()).isEmpty()
        assertThat(sut.shelter).isEqualTo(ConversationShelter())
        assertThat(sut.asksProtectedCode.value).isFalse()
    }

    // Chaque compte de l'appareil a son Kernel (#20761)

    private val account = InMemoryOpenAccount("ada")

    private fun sharedStore(vault: InMemorySecureStore = InMemorySecureStore()) =
        EncryptedConversationLockStore(vault, served, account).apply {
            setMasterPin("123456")
            setLock("d'ada", "1111")
            setLock("de-bob", "2222")
            setLock("simple", "3333")
            moveToKernel("d'ada")
            account.id = "bob"
            moveToKernel("de-bob")
        }

    @Test
    fun `un chat range par un autre compte est ici un simple chat protege, derriere son code a lui`() {
        val sut = sharedStore()

        assertThat(sut.shelter).isEqualTo(
            ConversationShelter(protectedIds = setOf("d'ada", "simple"), kernelIds = setOf("de-bob"), keptByOthersIds = setOf("d'ada")),
        )
        assertThat(sut.isInKernel("d'ada")).isFalse()
        assertThat(sut.verifyLock("d'ada", "1111")).isTrue()
    }

    @Test
    fun `sans Kernel sous un compte, celui de l'autre garde ses chats`() {
        val vault = InMemorySecureStore()
        val sut = sharedStore(vault)

        sut.releaseKernelConversations()
        assertThat(sut.shelter.kernelIds).isEmpty()

        account.id = "ada"
        assertThat(sut.shelter.kernelIds).containsExactly("d'ada")
        assertThat(sut.shelter.keptByOthersIds).isEmpty()
        assertThat(EncryptedConversationLockStore(vault, served, account).shelter).isEqualTo(sut.shelter)
    }

    @Test
    fun `un compte ne sort pas du Kernel le chat d'un autre`() {
        val sut = sharedStore()

        sut.removeFromKernel("d'ada")
        account.id = "ada"

        assertThat(sut.shelter.kernelIds).containsExactly("d'ada")
    }

    @Test
    fun `personne de connecte, tout chat range le reste`() {
        val sut = sharedStore()

        account.id = null

        assertThat(sut.shelter.kernelIds).containsExactly("d'ada", "de-bob")
    }

    @Test
    fun `tout deverrouiller n'enleve le code d'aucun chat range, quel que soit le compte`() {
        val sut = sharedStore()

        sut.removeLocksOutsideKernel()

        assertThat(sut.lockedConversationIds).containsExactly("d'ada", "de-bob")
        assertThat(sut.verifyLock("d'ada", "1111")).isTrue()
    }

    @Test
    fun `un chat range avant que le compte ne se retienne revient au premier compte ouvert qui le lit`() {
        val vault = InMemorySecureStore()
        kernelStore(vault).moveToKernel("c1")
        assertThat(vault.get("kernel_c1")).isEqualTo("1")

        assertThat(EncryptedConversationLockStore(vault, served, account).shelter.kernelIds).containsExactly("c1")
        account.id = "bob"
        val relaunched = EncryptedConversationLockStore(vault, served, account)
        assertThat(relaunched.shelter).isEqualTo(
            ConversationShelter(protectedIds = setOf("c1", "c2"), keptByOthersIds = setOf("c1")),
        )
        relaunched.releaseKernelConversations()

        account.id = "ada"
        assertThat(relaunched.shelter.kernelIds).containsExactly("c1")
        relaunched.releaseKernelConversations()
        assertThat(relaunched.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("c1", "c2")))
    }

    @Test
    fun `personne de connecte n'adopte rien, et le compte ouvert ensuite adopte en direct`() = runTest {
        val vault = InMemorySecureStore()
        kernelStore(vault).moveToKernel("c1")
        account.id = null
        val sut = EncryptedConversationLockStore(vault, served, account)

        sut.shelterFlow.test {
            assertThat(awaitItem().kernelIds).containsExactly("c1")
            assertThat(vault.get("kernel_c1")).isEqualTo("1")
            account.id = "ada"
            account.id = "bob"
            assertThat(expectMostRecentItem().kernelIds).isEmpty()
        }
        account.id = "ada"
        assertThat(sut.shelter.kernelIds).containsExactly("c1")
    }

    @Test
    fun `un rangement qui ne se lit pas ne change pas de compte et ne s'efface pas tout seul`() {
        val vault = InMemorySecureStore()
        sharedStore(vault)
        val damaged = object : SecureStore by vault {
            override fun get(key: String, account: String?): String? = if (key == "kernel_d'ada") null else vault.get(key, account)
            override fun read(key: String, account: String?): SecureRead =
                if (key == "kernel_d'ada") SecureRead.Unreadable else vault.read(key, account)
        }

        val sut = EncryptedConversationLockStore(damaged, served, account)
        assertThat(sut.shelter.kernelIds).containsExactly("d'ada", "de-bob")
        sut.releaseKernelConversations()

        account.id = "ada"
        assertThat(EncryptedConversationLockStore(vault, served, account).shelter.kernelIds).containsExactly("d'ada")
    }

    @Test
    fun `un chat range par les deux comptes reste range pour l'un quand le Kernel de l'autre disparait`() {
        val sut = sharedStore()
        assertThat(sut.moveToKernel("d'ada")).isTrue()

        sut.releaseKernelConversations()

        assertThat(sut.shelter.kernelIds).isEmpty()
        account.id = "ada"
        assertThat(sut.shelter.kernelIds).containsExactly("d'ada")
    }

    /** Son code retiré sous un autre compte, le premier l'aurait retrouvé sans aucun code. */
    @Test
    fun `le code d'un chat ne se retire pas tant qu'un autre compte le range`() {
        val sut = sharedStore()

        assertThat(sut.removeLock("d'ada")).isFalse()
        assertThat(sut.moveToKernel("d'ada")).isTrue()
        assertThat(sut.removeLock("d'ada")).isFalse()
        sut.removeFromKernel("d'ada")
        assertThat(sut.removeLock("d'ada")).isFalse()
        assertThat(sut.verifyLock("d'ada", "1111")).isTrue()
        assertThat(sut.removeLock("de-bob")).isTrue()

        account.id = "ada"
        assertThat(sut.shelter.kernelIds).containsExactly("d'ada")
        assertThat(sut.removeLock("d'ada")).isTrue()
        assertThat(sut.isLocked("d'ada")).isFalse()
    }

    /** Retiré de l'appareil, il n'y rouvre plus rien sans mot de passe : son rangement bloquerait le code pour toujours. */
    @Test
    fun `un compte retire de l'appareil ne retient plus aucun code`() {
        val vault = InMemorySecureStore()
        sharedStore(vault)
        var kept: Set<String>? = null
        val sut = EncryptedConversationLockStore(vault, served, account, keptSessions = { kept })
        assertThat(sut.shelter.liftableIds).containsExactly("simple")

        kept = setOf("ada", "bob")
        assertThat(sut.removeLock("d'ada")).isFalse()

        kept = setOf("bob")
        assertThat(sut.shelter.liftableIds).containsExactly("d'ada", "simple")
        assertThat(sut.removeLock("d'ada")).isTrue()
        assertThat(sut.isLocked("d'ada")).isFalse()
    }

    /** Production et staging mêlés : le serveur du compte ouvert ne connaît pas le Kernel, celui de l'autre si. */
    @Test
    fun `tout deverrouiller sans Kernel servi laisse le code d'un chat que les deux comptes rangent`() {
        val sut = sharedStore()
        sut.moveToKernel("d'ada")
        served.value = false

        assertThat(sut.shelter.liftableIds).containsExactly("de-bob", "simple")
        sut.removeLocksOutsideKernel()
        assertThat(sut.lockedConversationIds).containsExactly("d'ada")

        served.value = true
        account.id = "ada"
        assertThat(sut.shelter.kernelIds).containsExactly("d'ada")
        assertThat(sut.verifyLock("d'ada", "1111")).isTrue()
    }

    @Test
    fun `un chat range par les deux comptes ne quitte que le Kernel de celui qui l'en sort`() {
        val sut = sharedStore()
        assertThat(sut.moveToKernel("d'ada")).isTrue()
        assertThat(sut.shelter.kernelIds).containsExactly("d'ada", "de-bob")

        sut.removeFromKernel("d'ada")

        assertThat(sut.shelter.kernelIds).containsExactly("de-bob")
        account.id = "ada"
        assertThat(sut.shelter.kernelIds).containsExactly("d'ada")
    }

    @Test
    fun `ce qu'un ecran lit du Kernel se relit quand le compte ouvert change`() = runTest {
        val sut = sharedStore()

        sut.shelterFlow.test {
            assertThat(awaitItem().kernelIds).containsExactly("de-bob")
            account.id = "ada"
            assertThat(awaitItem().kernelIds).containsExactly("d'ada")
        }
    }

    // Un coffre qui ne s'énumère plus

    @Test
    fun `une entree abimee ne rend pas les chats proteges a la liste`() {
        val vault = InMemorySecureStore(unlistable = true)
        val sut = kernelStore(vault).apply { moveToKernel("c1") }
        val reopened = EncryptedConversationLockStore(vault, served)

        assertThat(sut.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("c2"), kernelIds = setOf("c1")))
        assertThat(reopened.shelterFor(listOf("libre", "c1", "c2")))
            .isEqualTo(ConversationShelter(protectedIds = setOf("c2"), kernelIds = setOf("c1")))
        reopened.removeMasterPin()
        assertThat(reopened.hasMasterPin()).isTrue()
    }

    @Test
    fun `un verrou illisible compte comme pose`() {
        val vault = InMemorySecureStore(unlistable = true, unreadableKeys = setOf("lock_c9"))

        assertThat(EncryptedConversationLockStore(vault, served).shelterFor(listOf("c9", "libre")).protectedIds)
            .containsExactly("c9")
    }

    @Test
    fun `une entree abimee ferme son chat jusqu'a ce que tout soit deverrouille`() {
        val vault = InMemorySecureStore(unlistable = true, unreadableKeys = setOf("lock_c9"))
        val sut = EncryptedConversationLockStore(vault, served)

        assertThat(sut.isLocked("c9")).isTrue()
        assertThat(sut.isLocked("libre")).isFalse()
        assertThat(sut.verifyLock("c9", "1111")).isFalse()

        sut.shelterFor(listOf("c9", "libre"))
        assertThat(sut.lockCount.value).isEqualTo(1)
        sut.removeLocksOutsideKernel()

        assertThat(sut.isLocked("c9")).isFalse()
        assertThat(sut.shelterFor(listOf("c9", "libre"))).isEqualTo(ConversationShelter())
    }

    @Test
    fun `ce qui se lit entree par entree rejoint ce que l'app sait verrouille`() {
        val vault = InMemorySecureStore(unlistable = true)
        kernelStore(vault).moveToKernel("c1")
        val reopened = EncryptedConversationLockStore(vault, served)

        reopened.shelterFor(listOf("c1", "c2", "libre"))

        assertThat(reopened.lockedConversationIdsFlow.value).containsExactly("c1", "c2")
        assertThat(reopened.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("c2"), kernelIds = setOf("c1")))
    }

    @Test
    fun `un coffre perdu en entier ne vide pas la liste`() {
        val sut = EncryptedConversationLockStore(InMemorySecureStore(allUnreadable = true), served)

        assertThat(sut.shelterFor(listOf("c1", "c2"))).isEqualTo(ConversationShelter())
    }

    // Le code des chats protégés (#26798)

    @Test
    fun `le code des chats proteges se garde sans jamais se lire`() {
        val vault = InMemorySecureStore()
        val sut = store(vault)

        assertThat(sut.setProtectedCode("Nuage bleu")).isTrue()

        assertThat(sut.asksProtectedCode.value).isTrue()
        assertThat(sut.isProtectedCode("nuage bleu ")).isTrue()
        assertThat(sut.isProtectedCode("nuage")).isFalse()
        assertThat(vault.keys().mapNotNull { vault.get(it) }.none { it.contains("uage") }).isTrue()
        assertThat(store(vault).isProtectedCode("nuage bleu")).isTrue()
    }

    @Test
    fun `un code trop court ou refuse garde l'ancien`() {
        val sut = store().apply { setProtectedCode("nuage") }

        assertThat(sut.setProtectedCode("ab")).isFalse()

        assertThat(sut.isProtectedCode("nuage")).isTrue()
        assertThat(store(InMemorySecureStore(failWrites = true)).setProtectedCode("nuage")).isFalse()
    }

    @Test
    fun `une fois pose il ne se change qu'avec le code PIN principal`() {
        val sut = store()
        assertThat(sut.guardsProtectedCode()).isFalse()
        sut.setProtectedCode("nuage")
        assertThat(sut.guardsProtectedCode()).isFalse()

        sut.setMasterPin("123456")

        assertThat(sut.guardsProtectedCode()).isTrue()
    }

    @Test
    fun `il part avec le code PIN principal`() {
        val sut = store().apply {
            setMasterPin("123456")
            setProtectedCode("nuage")
        }

        sut.removeMasterPin()

        assertThat(sut.asksProtectedCode.value).isFalse()
        assertThat(sut.isProtectedCode("nuage")).isFalse()
    }

    @Test
    fun `un code illisible se lit comme pose et ne reconnait rien`() {
        val sut = store(InMemorySecureStore(unreadableKeys = setOf("protected_code", "master_pin")))

        assertThat(sut.asksProtectedCode.value).isTrue()
        assertThat(sut.guardsProtectedCode()).isTrue()
        assertThat(sut.isProtectedCode("nuage")).isFalse()
    }

    @Test
    fun `un code PIN principal illisible est un code pose, jamais un code a choisir`() {
        val sut = store(InMemorySecureStore(unreadableKeys = setOf("master_pin")))

        assertThat(sut.hasMasterPin()).isTrue()
        assertThat(sut.masterPinConfigured.value).isTrue()
        assertThat(sut.verifyMasterPin("123456")).isFalse()

        sut.forceRemoveMasterPin()

        assertThat(sut.hasMasterPin()).isFalse()
    }

    @Test
    fun `des codes perdus en entier et reconnus tels ne laissent aucun code PIN principal derriere eux`() {
        val sut = store(InMemorySecureStore(allUnreadable = true))
        assertThat(sut.masterPinConfigured.value).isTrue()

        sut.acknowledgeLostLocks()

        assertThat(sut.hasMasterPin()).isFalse()
        assertThat(sut.masterPinConfigured.value).isFalse()
    }
}
