package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.kept.KernelKeptComposition
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.keptMessage
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelUnconvertedDeposit
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.NOW
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.OWN
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.POST_KEY
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.founded
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.whenOpened
import org.junit.Test

/** Lire, convertir et retirer ce qui a été ajouté sans code (#25158, § 8). */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelDepositReadingTest {
    private val image = KernelCategory.IMAGE
    private val photo = ByteArray(3_000) { (it % 7).toByte() }

    private fun KernelWireGateway.item(id: String) = items.first { it.id == id }

    /** Un coffre dont les paires sont posées par un premier appareil, refermé. */
    private suspend fun TestScope.ready(ownCode: KernelCategory? = null): KernelWireGateway {
        val gateway = founded(this, ownCode)
        val first = KernelDepositDevice(this, gateway).opened()
        ownCode?.let { first.unlock(OWN, it) }
        advanceUntilIdle()
        first.leave().join()
        gateway.tape.clear()
        return gateway
    }

    private suspend fun KernelVault.lists(category: KernelCategory): List<KernelEntry> {
        library.loadEntries(category)
        return library.state.value.entries[category].orEmpty()
    }

    @Test
    fun `un appareil ouvre ce qu'un autre a ajoute sans code, et le dit`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo, name = "plage.jpg")
        val vault = KernelDepositDevice(this, gateway).vault().also { it.refresh() }
        vault.unlock(KernelDepositDevice.CODE)

        val sealed = vault.lists(image).single()
        assertThat(sealed.row.depositSeal).isNotNull()
        assertThat(sealed.manifest.name).isEqualTo("plage.jpg")
        assertThat(sealed.isDeposit).isTrue()
        assertThat(vault.library.content(sealed)).isEqualTo(photo)

        vault.library.add(KernelDepositDevice.incoming())
        assertThat(vault.lists(image).map { it.isDeposit }).containsExactly(false, true).inOrder()
    }

    @Test
    fun `apres conversion, le sceau n'est plus servi et l'element s'ouvre encore`() = runTest {
        val gateway = ready()
        val id = gateway.deposit("IMAGE", photo)
        val vault = KernelDepositDevice(this, gateway).opened()
        assertThat(gateway.item(id).isConverted).isTrue()

        val entry = vault.lists(image).single()

        assertThat(entry.row.depositSeal).isNull()
        assertThat(entry.isDeposit).isTrue()
        assertThat(vault.library.content(entry)).isEqualTo(photo)
    }

    @Test
    fun `l'enveloppe d'un ajout sans code ne passe pas pour un ajout fait avec le code, ni l'inverse`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo)
        val vault = KernelDepositDevice(this, gateway).opened()
        val converted = vault.lists(image).single().row
        val folderKey = vault.ring.folderKey("IMAGE")!!

        assertThat(runCatching { vault.deposits.itemKey(converted.copy(origin = null), "IMAGE", folderKey) }.isFailure).isTrue()
        assertThat(runCatching { vault.deposits.itemKey(converted, "IMAGE", folderKey) }.isSuccess).isTrue()
    }

    @Test
    fun `un depot qui ne s'ouvre pas se montre, sans contenu, et se compte`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo, vaultId = "f".repeat(24))
        gateway.deposit("IMAGE", photo)
        val vault = KernelDepositDevice(this, gateway).opened()

        assertThat(vault.lists(image)).hasSize(1)
        assertThat(vault.library.state.value.unreadable[image].orEmpty().map { it.id }).containsExactly("it0")

        gateway.tape.clear()
        vault.library.decodeEverything()
        assertWithMessage("le dossier est complet, il ne se relit pas en boucle").that(gateway.tape.filter { "category=IMAGE" in it }).isEmpty()
    }

    @Test
    fun `les depots illisibles se retirent d'un geste, et rien d'autre`() = runTest {
        val gateway = ready()
        repeat(120) { gateway.deposit("IMAGE", photo, vaultId = "f".repeat(24)) }
        gateway.deposit("IMAGE", photo)
        val vault = KernelDepositDevice(this, gateway).opened()
        vault.lists(image)
        assertThat(vault.library.discardable(image)).hasSize(120)
        gateway.tape.clear()

        assertThat(vault.library.discardUnreadable(image)).isTrue()

        assertThat(gateway.tape.count { it.startsWith("POST me/kernel/deposits/discard") }).isEqualTo(2)
        assertThat(gateway.items.map { it.id }).containsExactly("it120")
        assertThat(vault.library.state.value.unreadable[image].orEmpty()).isEmpty()
        assertThat(vault.library.state.value.entries[image].orEmpty()).hasSize(1)
        assertThat(vault.library.discardable(image)).isEmpty()
    }

    @Test
    fun `un depot illisible pas encore marque l'est avant de se retirer`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo, vaultId = "f".repeat(24))
        val vault = KernelDepositDevice(this, gateway).vault().also { it.refresh() }
        vault.unlock(KernelDepositDevice.CODE)
        vault.lists(image)
        assertThat(vault.library.discardUnreadable(image)).isTrue()
        assertThat(gateway.items).isEmpty()
    }

    @Test
    fun `un ajout converti dont l'enveloppe ne s'ouvre plus se retire du meme geste`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo)
        gateway.items.single().wrappedDek = "alteree"
        val vault = KernelDepositDevice(this, gateway).opened()
        vault.lists(image)
        assertThat(vault.library.discardable(image)).containsExactly("it0")

        assertThat(vault.library.discardUnreadable(image)).isTrue()

        assertThat(gateway.items).isEmpty()
        assertThat(vault.library.state.value.unreadable[image].orEmpty()).isEmpty()
    }

    @Test
    fun `sans la cle de depot du dossier, rien ne se declare illisible a la passerelle`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo)
        val pair = gateway.deposits!!.pairs.remove("IMAGE")!!
        gateway.refusals["me/kernel/deposit-keys"] = 503 to "KERNEL_DEPOSIT_UNAVAILABLE"
        val vault = KernelDepositDevice(this, gateway).opened()
        gateway.deposits!!.pairs["IMAGE"] = pair
        vault.lists(image)

        assertThat(vault.library.state.value.unreadable[image].orEmpty()).hasSize(1)
        assertThat(vault.library.discardable(image)).isEmpty()
        assertThat(gateway.items.single().unreadable).isFalse()
    }

    /** L'appareil a lu [folder] avant que sa pose ne réponde : elle rendra la paire d'un AUTRE appareil au retour de [arrives]. */
    private class LateKey(private val gateway: KernelWireGateway, private val folder: String) {
        private val answer = CompletableDeferred<Unit>()
        private val pair = checkNotNull(checkNotNull(gateway.deposits).pairs.remove(folder))

        init {
            gateway.beforeAnswer = { if (it.path == "me/kernel/deposit-keys") answer.await() }
        }

        fun arrives() {
            gateway.deposits!!.pairs[folder] = pair
            answer.complete(Unit)
        }
    }

    @Test
    fun `la cle d'un autre appareil arrivee apres la liste rend le dossier lisible, sans geste`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo)
        val late = LateKey(gateway, "IMAGE")
        val vault = KernelDepositDevice(this, gateway).vault().also { it.refresh(); it.unlock(KernelDepositDevice.CODE) }
        assertThat(vault.lists(image)).isEmpty()

        late.arrives()
        advanceUntilIdle()

        assertThat(vault.library.state.value.entries[image].orEmpty()).hasSize(1)
        assertThat(vault.library.state.value.unreadable[image].orEmpty()).isEmpty()
    }

    @Test
    fun `un message garde redevient lisible quand la cle de son dossier arrive apres la liste`() = runTest {
        val gateway = ready()
        KernelDepositDevice(this, gateway).opened().also { it.kept.prepare(); advanceUntilIdle() }.leave().join()
        val body = (KernelKeptDraft.compose(keptMessage(), emptyList(), "me", NOW) as KernelKeptComposition.Ready).draft.body!!
        gateway.deposit(KernelKept.FOLDER, body.content.read(0, body.content.size.toInt()), manifestJson = body.manifestJson)
        val late = LateKey(gateway, KernelKept.FOLDER)
        val vault = KernelDepositDevice(this, gateway).vault().also { it.refresh(); it.unlock(KernelDepositDevice.CODE) }
        vault.kept.reload(listOf("fr"))
        assertThat(vault.kept.state.value.entries.single().summary).isEqualTo(KernelKeptSummary.Unreadable)

        late.arrives()
        advanceUntilIdle()

        assertThat(vault.kept.state.value.entries.single().summary).isInstanceOf(KernelKeptSummary.Message::class.java)
    }

    /** Une passerelle où [vaultId] nomme le Kernel pour lequel un message y a été gardé sans code. */
    private suspend fun TestScope.keptWithoutCode(vaultId: String = KernelWireGateway.VAULT_ID): KernelWireGateway {
        val gateway = ready()
        KernelDepositDevice(this, gateway).opened().also { it.kept.prepare(); advanceUntilIdle() }.leave().join()
        val body = (KernelKeptDraft.compose(keptMessage(), emptyList(), "me", NOW) as KernelKeptComposition.Ready).draft.body!!
        gateway.deposit(KernelKept.FOLDER, body.content.read(0, body.content.size.toInt()), manifestJson = body.manifestJson, vaultId = vaultId)
        return gateway
    }

    /** Une étagère montrée illisible, dont la clé est arrivée depuis sans que la relecture n'aboutisse. */
    private suspend fun TestScope.shelfOlderThanItsKey(gateway: KernelWireGateway): KernelVault {
        val late = LateKey(gateway, KernelKept.FOLDER)
        val vault = KernelDepositDevice(this, gateway).vault().also { it.refresh(); it.unlock(KernelDepositDevice.CODE) }
        vault.kept.reload(listOf("fr"))
        val wait = gateway.beforeAnswer
        gateway.beforeAnswer = { if (it.path == "me/kernel/items") throw IOException("coupure") else wait(it) }
        late.arrives()
        advanceUntilIdle()
        gateway.beforeAnswer = {}
        assertThat(vault.kept.state.value.entries.single().summary).isEqualTo(KernelKeptSummary.Unreadable)
        return vault
    }

    private fun KernelVault.firstKept() = kept.state.value.entries.first()

    @Test
    fun `un message montre illisible que sa cle ouvre desormais ne s'efface pas, et se relit`() = runTest {
        val gateway = keptWithoutCode()
        val vault = shelfOlderThanItsKey(gateway)

        assertThat(vault.kept.delete(vault.firstKept())).isFalse()

        assertThat(gateway.items).hasSize(1)
        assertThat(vault.firstKept().summary).isInstanceOf(KernelKeptSummary.Message::class.java)
    }

    @Test
    fun `un message illisible que rien ne permet de juger ne s'efface pas`() = runTest {
        val gateway = keptWithoutCode()
        gateway.deposits!!.pairs.remove(KernelKept.FOLDER)
        gateway.refusals["me/kernel/deposit-keys"] = 503 to "KERNEL_DEPOSIT_UNAVAILABLE"
        val vault = KernelDepositDevice(this, gateway).opened()
        vault.kept.reload(listOf("fr"))

        assertThat(vault.kept.state.value.canDelete(vault.firstKept())).isFalse()
        assertThat(vault.kept.delete(vault.firstKept())).isFalse()

        assertThat(gateway.items).hasSize(1)
        assertThat(vault.kept.state.value.entries).hasSize(1)
    }

    @Test
    fun `un message illisible dont la relecture echoue ne s'efface pas`() = runTest {
        val gateway = keptWithoutCode()
        val vault = shelfOlderThanItsKey(gateway)
        gateway.beforeAnswer = { if (it.path.startsWith("me/kernel/items/") && it.method == "GET") throw IOException("coupure") }

        assertThat(vault.kept.delete(vault.firstKept())).isFalse()

        assertThat(gateway.items).hasSize(1)
    }

    @Test
    fun `un message que sa cle n'ouvre vraiment pas s'efface encore, absent de la passerelle compris`() = runTest {
        for (isGone in listOf(false, true)) {
            val gateway = keptWithoutCode(vaultId = "f".repeat(24))
            val vault = KernelDepositDevice(this, gateway).opened()
            vault.kept.reload(listOf("fr"))
            val entry = vault.firstKept()
            if (isGone) gateway.items.clear()

            assertThat(vault.kept.state.value.canDelete(entry)).isTrue()
            assertThat(vault.kept.delete(entry)).isTrue()

            assertThat(gateway.items).isEmpty()
            assertThat(vault.kept.state.value.entries).isEmpty()
        }
    }

    @Test
    fun `une ligne supprimee pendant qu'une page se lit ne revient pas avec elle`() = runTest {
        val gateway = keptWithoutCode(vaultId = "f".repeat(24))
        val vault = KernelDepositDevice(this, gateway).opened()
        vault.kept.reload(listOf("fr"))
        val entry = vault.firstKept()
        gateway.whileListing = {
            gateway.whileListing = {}
            assertThat(vault.kept.delete(entry)).isTrue()
        }

        vault.kept.reload(listOf("fr"))

        assertThat(vault.kept.state.value.entries).isEmpty()
    }

    @Test
    fun `la suite d'une liste lue avant sa cle la relit du debut`() = runTest {
        val gateway = keptWithoutCode()
        val vault = shelfOlderThanItsKey(gateway)
        assertThat(vault.kept.state.value.canDelete(vault.firstKept())).isFalse()

        vault.kept.loadMore()

        assertThat(vault.firstKept().summary).isInstanceOf(KernelKeptSummary.Message::class.java)
    }

    @Test
    fun `une liste lue sans la cle ne fait jamais retirer un ajout lisible`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo)
        val late = LateKey(gateway, "IMAGE")
        val vault = KernelDepositDevice(this, gateway).vault().also { it.refresh(); it.unlock(KernelDepositDevice.CODE) }
        vault.lists(image)
        val wait = gateway.beforeAnswer
        gateway.beforeAnswer = { if (it.path == "me/kernel/items") throw IOException("coupure") else wait(it) }
        late.arrives()
        advanceUntilIdle()
        assertThat(vault.library.state.value.unreadable[image].orEmpty()).hasSize(1)

        assertWithMessage("la relecture echoue").that(vault.library.discardUnreadable(image)).isFalse()
        assertThat(gateway.items).hasSize(1)

        gateway.beforeAnswer = {}
        assertThat(vault.library.discardUnreadable(image)).isTrue()
        assertThat(gateway.items.single().unreadable).isFalse()
        assertThat(vault.library.state.value.entries[image].orEmpty()).hasSize(1)
    }

    @Test
    fun `un ajout que sa cle ouvre depuis la relecture reste, au retrait du lot suivant`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo)
        repeat(100) { gateway.deposit("IMAGE", photo, vaultId = "f".repeat(24)) }
        gateway.items.forEachIndexed { index, item -> gateway.items[index] = item.copy(unreadable = true) }
        val late = LateKey(gateway, "IMAGE")
        val vault = KernelDepositDevice(this, gateway).vault().also { it.refresh(); it.unlock(KernelDepositDevice.CODE) }
        vault.lists(image)
        val wait = gateway.beforeAnswer
        gateway.beforeAnswer = {
            wait(it)
            if (it.path == "me/kernel/deposits/discard" && !vault.deposits.mayJudge("IMAGE")) {
                late.arrives()
                while (!vault.deposits.mayJudge("IMAGE")) yield()
            }
        }

        assertThat(vault.library.discardUnreadable(image)).isTrue()

        assertThat(gateway.items.map { it.id }).containsExactly("it0")
    }

    @Test
    fun `la conversion page par cent et avance toujours`() = runTest {
        val gateway = ready()
        repeat(105) { index -> gateway.deposit("IMAGE", ByteArray(40), vaultId = if (index % 50 == 0) "f".repeat(24) else KernelWireGateway.VAULT_ID) }
        gateway.items.forEachIndexed { index, item -> gateway.items[index] = item.copy(id = "it%03d".format(index)) }
        KernelDepositDevice(this, gateway).opened()

        assertThat(gateway.items.count { it.isConverted }).isEqualTo(102)
        assertThat(gateway.items.filter { it.unreadable }.map { it.id }).containsExactly("it000", "it050", "it100")
        assertThat(gateway.tape.filter { "deposits/unconverted" in it }).containsExactly(
            "GET me/kernel/deposits/unconverted ?limit=100 session",
            "GET me/kernel/deposits/unconverted ?limit=100&after=it099 session",
            "GET me/kernel/deposits/unconverted ?limit=100&after=it104 session",
        ).inOrder()
    }

    @Test
    fun `la feuille d'ajout convertit aussi, avec les cles d'avant leur reduction`() = runTest {
        val gateway = ready()
        gateway.deposit("VIDEO", photo)
        KernelDepositDevice(this, gateway).vault(isPanel = false).whenOpened(this, gateway) { it.narrowKeys(setOf(image)) }
        assertThat(gateway.items.single().isConverted).isTrue()
    }

    @Test
    fun `en mode code, la conversion ne part que du panneau`() = runTest {
        val gateway = ready()
        val device = KernelDepositDevice(this, gateway)
        device.opened().also { it.deposits.setRequiresCode(true) }.leave().join()
        gateway.deposit("IMAGE", photo)
        gateway.tape.clear()

        device.opened(isPanel = false).leave().join()
        assertThat(gateway.tape.filter { "deposit" in it }).isEmpty()

        device.opened(isPanel = true)
        assertThat(gateway.items.single().isConverted).isTrue()
    }

    @Test
    fun `un depot d'un dossier a code propre ferme laisse une page vide puis s'arrete`() = runTest {
        val gateway = ready(ownCode = image)
        gateway.deposit("IMAGE", photo)
        val vault = KernelDepositDevice(this, gateway).opened()
        assertThat(gateway.tape.filter { "deposits/" in it }).containsExactly("GET me/kernel/deposits/unconverted ?limit=100 session")

        vault.unlock(OWN, image)
        advanceUntilIdle()
        assertThat(gateway.items.single().isConverted).isTrue()
        assertThat(vault.library.content(vault.lists(image).single())).isEqualTo(photo)
    }

    @Test
    fun `la conversion s'arrete au verrouillage`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo)
        val vault = KernelDepositDevice(this, gateway).vault().also { it.refresh() }
        vault.unlock(KernelDepositDevice.CODE)
        vault.leave()
        advanceUntilIdle()
        assertThat(gateway.tape.filter { "convert" in it }).isEmpty()
    }

    @Test
    fun `fermer le coffre coupe une conversion en vol, sans attendre sa reponse`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo)
        var isCut = false
        gateway.beforeAnswer = { request ->
            if (request.path == "me/kernel/deposits/unconverted") {
                try {
                    awaitCancellation()
                } finally {
                    isCut = true
                }
            }
        }
        val vault = KernelDepositDevice(this, gateway).opened()
        assertThat(isCut).isFalse()

        vault.leave()
        advanceUntilIdle()

        assertThat(isCut).isTrue()
        assertThat(gateway.items.single().isConverted).isFalse()
    }

    @Test
    fun `une enveloppe qui ne se rouvre pas ne part pas, et l'element n'est pas dit illisible`() = runTest {
        val gateway = ready()
        gateway.deposit("IMAGE", photo)
        val vault = KernelDepositDevice(this, gateway).vault().also { it.refresh() }
        vault.unlock(KernelDepositDevice.CODE)
        val row = gateway.items.single().let {
            KernelUnconvertedDeposit(it.id, it.folder, it.clientItemId, it.depositSeal!!, it.depositKeyId!!)
        }
        fun pass(seal: (ByteArray, ByteArray, String) -> String) = KernelDepositConverter.pass(
            listOf(row), mapOf("IMAGE" to KernelDepositConverter(vault.ring.depositKey("IMAGE")!!, vault.ring.folderKey("IMAGE")!!, seal)),
        )
        assertThat(pass { dek, _, aad -> KernelCrypto.sealBound(dek, ByteArray(32), aad) }).isEqualTo(KernelDepositPass(emptyList(), emptyList()))
        assertThat(pass { _, key, aad -> KernelCrypto.sealBound(ByteArray(32), key, aad) }).isEqualTo(KernelDepositPass(emptyList(), emptyList()))
        assertThat(pass(KernelCrypto::sealBound).converted).hasSize(1)
    }

    @Test
    fun `un ajout repris par le code et deja depose est garde, sans rien envoyer`() = runTest {
        val gateway = ready()
        val item = KernelDepositDevice.incoming()
        gateway.items += KernelWireGateway.Item("it9", "IMAGE", item.clientItemId, 29, 1, "m", null, "2026-12-24T10:00:00.000Z", state = "DEPOSITED", depositSeal = "s", depositKeyId = "k")
        val vault = KernelDepositDevice(this, gateway).opened()
        gateway.tape.clear()
        assertThat(vault.library.add(item)).isTrue()
        assertThat(gateway.tape.filter { "/parts/" in it || it.endsWith("commit session {}") }).isEmpty()
    }

    @Test
    fun `un message garde sans code se lit, et un illisible se dit ajoute sans code`() = runTest {
        val gateway = founded(this)
        val first = KernelDepositDevice(this, gateway)
        val owner = first.opened()
        gateway.tape.clear()
        assertThat(owner.kept.prepare()).isTrue()
        advanceUntilIdle()
        assertThat(gateway.tape.last()).isEqualTo(POST_KEY)
        assertThat(first.pinned).contains(KernelKept.FOLDER)
        owner.leave().join()
        val draft = (KernelKeptDraft.compose(keptMessage(), emptyList(), "me", NOW) as KernelKeptComposition.Ready).draft
        val body = draft.body!!
        val content = body.content.read(0, body.content.size.toInt())
        gateway.deposit(KernelKept.FOLDER, content, manifestJson = body.manifestJson)
        gateway.deposit(KernelKept.FOLDER, content, manifestJson = body.manifestJson, vaultId = "f".repeat(24))

        val vault = KernelDepositDevice(this, gateway).opened()
        vault.kept.reload(listOf("fr"))

        val (unreadable, read) = vault.kept.state.value.entries
        assertThat(unreadable.summary).isEqualTo(KernelKeptSummary.Unreadable)
        assertThat(unreadable.isDeposit).isTrue()
        assertThat(read.summary).isInstanceOf(KernelKeptSummary.Message::class.java)
        assertThat(read.isDeposit).isTrue()
        assertThat(vault.kept.open(read)).isInstanceOf(KernelKeptOpening.Opened::class.java)
    }
}
