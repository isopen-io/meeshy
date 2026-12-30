package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.deposit.KernelDepositKeyScope
import me.meeshy.core.kernel.deposit.KernelOwedWithdrawal
import me.meeshy.core.kernel.deposit.KernelVolatileDepositPins
import me.meeshy.core.kernel.kept.KernelKeptComposition
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.kept.keptMessage
import me.meeshy.core.kernel.service.KernelKeptRow
import me.meeshy.core.kernel.service.KernelServiceError
import org.junit.Test

/** Un genre gardé à part, sous son propre code (#26896). */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelApartFoldersTest {

    private val messages = KernelSeparateFolder.MESSAGES
    private val posts = KernelSeparateFolder.PUBLICATIONS

    private class Clock(var elapsed: Long = 0)

    private fun TestScope.vault(gateway: FakeKeptGateway, clock: Clock = Clock(), pins: KernelVolatileDepositPins = KernelVolatileDepositPins()) = KernelVault(
        gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { 1_800_000_000_000L }, elapsed = { clock.elapsed },
        crypto = UnconfinedTestDispatcher(testScheduler), depositPins = pins,
    )

    /** Un Kernel créé, ouvert, qui tient un message (`k0`) et une publication (`k1`). */
    private suspend fun TestScope.filled(gateway: FakeKeptGateway, clock: Clock = Clock()): KernelVault = vault(gateway, clock).also {
        it.create(CODE)
        it.keep(message())
        it.keep(post())
    }

    private fun message(text: String = "Bonjour") = (KernelKeptDraft.compose(keptMessage(text), emptyList(), "me", 1_800_000_000_000L) as KernelKeptComposition.Ready).draft

    private fun post(id: String = "p1") = (
        KernelKeptDraft.compose(KernelKeptLink(KernelKeptLink.Post(id, "POST"), "2026-12-23T10:00:00.000Z"), "me", 1_800_000_000_000L) as KernelKeptComposition.Ready
        ).draft

    private suspend fun KernelVault.keep(draft: KernelKeptDraft) = kept.keep(draft, "me") { null }

    private fun KernelVault.common() = apart.state.value.completing(kept.state.value).entries.map { it.id }

    private fun KernelVault.held(folder: KernelSeparateFolder) = apart.state.value.open[folder]?.entries?.map { it.id }

    /** Sort, puis rouvre avec le code du Kernel seul. */
    private suspend fun TestScope.back(vault: KernelVault) {
        vault.leave().join()
        advanceUntilIdle()
        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Opened)
        advanceUntilIdle()
        vault.kept.reload(listOf("fr"))
    }

    private fun FakeKeptGateway.spoil(id: String) {
        val at = rows.indexOfFirst { it.id == id }
        rows[at] = rows[at].copy(wrappedDek = "abîmée")
    }

    // Poser le code, ouvrir

    @Test
    fun `poser un code deplace ce genre, et rien d'autre`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)

        assertThat(vault.apart.setCode(OWN, messages)).isTrue()

        assertThat(gateway.placeOf("k0")).isEqualTo("KEPT_MESSAGE")
        assertThat(gateway.placeOf("k1")).isEqualTo("KEPT")
        assertThat(vault.held(messages)).containsExactly("k0")
        assertThat(vault.common()).containsExactly("k1")
        assertThat(vault.state.value.status!!.hasOwnCode(messages)).isTrue()
        assertThat(vault.kept.open(vault.apart.state.value.open.getValue(messages).entries.single())).isInstanceOf(KernelKeptOpening.Opened::class.java)
    }

    @Test
    fun `le code du Kernel ne montre pas les messages, le leur les montre`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        vault.apart.setCode(OWN, messages)
        back(vault)

        assertThat(vault.held(messages)).isNull()
        assertThat(vault.common()).containsExactly("k1")
        assertThat(vault.unlock(CODE, kept = messages)).isNotEqualTo(KernelUnlockOutcome.Opened)
        assertThat(vault.held(messages)).isNull()

        assertThat(vault.unlock(OWN, kept = messages)).isEqualTo(KernelUnlockOutcome.Opened)
        vault.apart.arrive(messages)
        assertThat(vault.held(messages)).containsExactly("k0")
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
    }

    @Test
    fun `sortir du Kernel oublie la cle et la liste`() = runTest {
        val vault = filled(FakeKeptGateway())
        vault.apart.setCode(OWN, messages)

        vault.leave().join()

        assertThat(vault.apart.state.value).isEqualTo(KernelApartState())
        assertThat(vault.ring.separateKey(messages)).isNull()
    }

    @Test
    fun `quittee une minute, la puce redemande son code, et jamais tant qu'elle s'affiche`() = runTest {
        val clock = Clock()
        val vault = filled(FakeKeptGateway(), clock)
        vault.apart.entered(messages)
        vault.apart.setCode(OWN, messages)
        clock.elapsed = 10 * KernelCategoryGrace.DURATION_MS
        vault.expireCategoryGrace()
        assertThat(vault.apart.isOpen(messages)).isTrue()

        vault.apart.left(messages)
        assertThat(vault.graceLeftMs()).isEqualTo(KernelCategoryGrace.DURATION_MS)
        clock.elapsed += KernelCategoryGrace.DURATION_MS
        vault.expireCategoryGrace()

        assertThat(vault.held(messages)).isNull()
        assertThat(vault.ring.separateKey(messages)).isNull()
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
    }

    @Test
    fun `un ajout va au dossier commun sans demander ce code, et rejoint son dossier a l'ouverture`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        vault.apart.setCode(OWN, messages)
        back(vault)

        assertThat(vault.keep(message("Ensuite"))).isEqualTo(KernelKeepOutcome.Kept("k2"))
        assertThat(gateway.placeOf("k2")).isEqualTo("KEPT")

        vault.unlock(OWN, kept = messages)
        vault.apart.arrive(messages)
        assertThat(gateway.placeOf("k2")).isEqualTo("KEPT_MESSAGE")
        assertThat(vault.held(messages)).containsExactly("k2", "k0").inOrder()
        assertThat(vault.common()).containsExactly("k1")
    }

    @Test
    fun `un ajout fait pendant que le dossier est ouvert se montre au retour sur la puce`() = runTest {
        val vault = filled(FakeKeptGateway())
        vault.apart.setCode(OWN, messages)

        vault.keep(message("Ensuite"))
        vault.apart.arrive(messages)

        assertThat(vault.held(messages)).containsExactly("k2", "k0").inOrder()
    }

    // Retirer le code

    @Test
    fun `retirer le code demande d'abord le sien, puis ramene tout`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        vault.apart.setCode(OWN, messages)
        back(vault)
        assertThat(vault.apart.removeCode(messages)).isEqualTo(KernelOwnCodeRemoval.NeedsItsCode)

        vault.unlock(OWN, kept = messages)
        assertThat(vault.apart.removeCode(messages)).isEqualTo(KernelOwnCodeRemoval.Removed)

        assertThat(gateway.apart.getValue("KEPT_MESSAGE").mode).isEqualTo("INHERITED")
        assertThat(gateway.placeOf("k0")).isEqualTo("KEPT")
        assertThat(vault.held(messages)).isNull()
        vault.kept.reload(listOf("fr"))
        assertThat(vault.common()).containsExactly("k1", "k0").inOrder()
        assertThat(vault.kept.open(vault.kept.state.value.entries.last())).isInstanceOf(KernelKeptOpening.Opened::class.java)
    }

    @Test
    fun `un element qui ne s'ouvre pas garde le code, et reste visible`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        vault.apart.setCode(OWN, messages)
        gateway.spoil("k0")

        assertThat(vault.apart.removeCode(messages)).isEqualTo(KernelOwnCodeRemoval.Refused(KernelProblem.APART_NOT_EMPTIED))

        assertThat(gateway.apart.getValue("KEPT_MESSAGE").mode).isEqualTo("OWN_CODE")
        vault.apart.read(messages, fromStart = true)
        assertThat(vault.apart.state.value.open.getValue(messages).entries.single().summary).isEqualTo(KernelKeptSummary.Unreadable)
    }

    @Test
    fun `un retrait coupe a mi-chemin ne perd rien, et les deux listes se relisent`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        vault.apart.setCode(OWN, messages)
        vault.kept.reload(listOf("fr"))
        gateway.loseMoveAnswers = 1

        assertThat(vault.apart.removeCode(messages)).isInstanceOf(KernelOwnCodeRemoval.Refused::class.java)
        assertThat(gateway.apart.getValue("KEPT_MESSAGE").mode).isEqualTo("OWN_CODE")
        assertThat(vault.held(messages)).isEmpty()
        assertThat(vault.kept.state.value).isEqualTo(KernelKeptState())
        vault.kept.reload(listOf("fr"))
        assertThat(vault.common()).containsExactly("k1", "k0")

        // Revenu sur la puce, il se range de nouveau ; le retrait se redemande et aboutit.
        vault.apart.arrive(messages)
        assertThat(vault.held(messages)).containsExactly("k0")
        assertThat(vault.apart.removeCode(messages)).isEqualTo(KernelOwnCodeRemoval.Removed)
        assertThat(gateway.placeOf("k0")).isEqualTo("KEPT")
    }

    @Test
    fun `le retrait relit le dossier meme si le compte servi dit zero`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = vault(gateway).also { it.create(CODE) }
        vault.apart.setCode(OWN, messages)
        vault.keep(message())
        val other = vault(gateway).also { it.unlock(CODE); it.unlock(OWN, kept = messages); it.apart.arrive(messages) }
        assertThat(other.held(messages)).containsExactly("k0")

        assertThat(vault.apart.removeCode(messages)).isEqualTo(KernelOwnCodeRemoval.Removed)

        assertThat(gateway.placeOf("k0")).isEqualTo("KEPT")
    }

    @Test
    fun `retirer d'autres elements que ceux de ce genre les ramene aussi`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        vault.apart.setCode(OWN, messages)
        // Rangé là par une autre version : une publication dans le dossier des messages.
        gateway.moveByHand(vault, "k1", "KEPT", messages)
        vault.apart.read(messages, fromStart = true)
        assertThat(vault.held(messages)).containsExactly("k1", "k0").inOrder()

        assertThat(vault.apart.removeCode(messages)).isEqualTo(KernelOwnCodeRemoval.Removed)
        assertThat(gateway.placeOf("k1")).isEqualTo("KEPT")
    }

    // Un dossier laissé sans son code

    @Test
    fun `un dossier laisse sans son code revient au dossier commun`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        abandoned(gateway, vault)

        back(vault)

        assertThat(gateway.placeOf("k0")).isEqualTo("KEPT")
        assertThat(vault.common()).containsExactly("k1", "k0").inOrder()
    }

    @Test
    fun `ce qui ne peut pas revenir se montre avec le dossier commun, et s'y supprime`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        abandoned(gateway, vault)
        gateway.spoil("k0")

        back(vault)
        assertThat(vault.common()).containsExactly("k1", "k0").inOrder()
        assertThat(vault.apart.isOpen(messages)).isFalse()

        val state = vault.apart.state.value.completing(vault.kept.state.value)
        val stuck = state.entries.last()
        assertThat(state.canDelete(stuck)).isTrue()
        assertThat(vault.kept.delete(stuck)).isTrue()
        assertThat(vault.common()).containsExactly("k1")
    }

    @Test
    fun `un retour coupe se dit comme l'echec de la liste, et se rejoue`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        abandoned(gateway, vault)
        gateway.onMove = { gateway.onMove = {}; throw java.io.IOException("coupure") }

        back(vault)
        assertThat(vault.kept.state.value.problem).isNotNull()

        vault.kept.reload(listOf("fr"))
        assertThat(vault.kept.state.value.problem).isNull()
        assertThat(vault.common()).containsExactly("k1", "k0")
    }

    // Illisible, plus récent, fermé pendant

    @Test
    fun `une publication illisible se montre dans son propre dossier`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        vault.apart.setCode(OWN, posts)
        assertThat(vault.held(posts)).containsExactly("k1")

        gateway.spoil("k1")
        vault.apart.read(posts, fromStart = true)

        assertThat(vault.apart.state.value.open.getValue(posts).entries.single().summary).isEqualTo(KernelKeptSummary.Unreadable)
    }

    @Test
    fun `un message illisible au dossier commun y reste, et se montre avec les siens`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        gateway.spoil("k0")

        vault.apart.setCode(OWN, messages)

        assertThat(gateway.placeOf("k0")).isEqualTo("KEPT")
        assertThat(vault.held(messages)).containsExactly("k0")
        vault.kept.reload(listOf("fr"))
        assertThat(vault.kept.delete(vault.apart.state.value.open.getValue(messages).entries.single())).isTrue()
        assertThat(vault.held(messages)).isEmpty()
    }

    @Test
    fun `un dossier referme pendant sa lecture laisse le Kernel ouvert`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        vault.apart.setCode(OWN, messages)
        gateway.onListApart = { vault.apart.close(messages) }
        vault.apart.read(messages, fromStart = true)
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
        assertThat(vault.held(messages)).isNull()

        // Refermé plus tôt, pendant qu'il se range : sa clé manque pour la page.
        gateway.onListApart = {}
        assertThat(vault.unlock(OWN, kept = messages)).isEqualTo(KernelUnlockOutcome.Opened)
        gateway.onList = { vault.apart.close(messages) }
        vault.apart.read(messages, fromStart = true)
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
        assertThat(vault.held(messages)).isNull()
    }

    @Test
    fun `une premiere page echouee se dit, et se redemande`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        vault.apart.setCode(OWN, messages)
        back(vault)
        vault.unlock(OWN, kept = messages)
        gateway.onListApart = { throw java.io.IOException("coupure") }
        vault.apart.arrive(messages)
        val failed = vault.apart.state.value.open.getValue(messages)
        assertThat(failed.problem).isNotNull()
        assertThat(failed.isLoading).isFalse()

        gateway.onListApart = {}
        vault.apart.read(messages, fromStart = false)
        assertThat(vault.held(messages)).containsExactly("k0")
        assertThat(vault.apart.state.value.open.getValue(messages).problem).isNull()
    }

    @Test
    fun `quitter pendant qu'un code se pose ne laisse pas sa cle en memoire`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        val gate = CompletableDeferred<Unit>()
        gateway.base.onCodeFinish = { gate.await() }
        val setting = async { vault.apart.setCode(OWN, messages) }
        advanceUntilIdle()

        vault.leave()
        gate.complete(Unit)
        setting.await()
        advanceUntilIdle()

        assertThat(vault.ring.separateKey(messages)).isNull()
        assertThat(vault.apart.state.value).isEqualTo(KernelApartState())
        assertThat(gateway.moves).isEmpty()
    }

    // Ranger

    @Test
    fun `cent vingt elements partent par lots de cinquante, et une page servie avant n'en ramene aucun`() = runTest {
        val gateway = FakeKeptGateway(pageSize = 50)
        val vault = vault(gateway).also { it.create(CODE) }
        repeat(120) { vault.keep(message("n$it")) }

        vault.apart.setCode(OWN, messages)

        assertThat(gateway.moves.map { it.third.size }).containsExactly(50, 50, 20).inOrder()
        assertThat(vault.held(messages)).hasSize(50)
        vault.apart.read(messages, fromStart = false)
        vault.apart.read(messages, fromStart = false)
        assertThat(vault.held(messages)).hasSize(120)
        assertThat(vault.common()).isEmpty()
    }

    @Test
    fun `sortir pendant la lecture n'envoie aucun rangement`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        gateway.onList = { vault.leave() }

        vault.apart.setCode(OWN, messages)

        assertThat(gateway.moves).isEmpty()
        assertThat(gateway.placeOf("k0")).isEqualTo("KEPT")
    }

    @Test
    fun `un ajout sans code converti garde sa marque, un ajout pas encore converti ne part pas`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = filled(gateway)
        vault.keep(message("Scellé"))
        gateway.asDeposit(vault, "k0")
        gateway.edit("k2") { it.copy(origin = "deposit", depositSeal = "sceau", wrappedDek = "") }

        vault.apart.setCode(OWN, messages)

        assertThat(gateway.placeOf("k0")).isEqualTo("KEPT_MESSAGE")
        assertThat(gateway.placeOf("k2")).isEqualTo("KEPT")
        val row = gateway.rows.first { it.id == "k0" }
        val dek = vault.ring.separateKey(messages)!!.use { KernelCrypto.openBound(row.wrappedDek, it, KernelDepositKeyScope.convertedWrapAad(row.clientItemId)) }
        assertThat(dek).hasLength(32)
        assertThat(vault.held(messages)).containsAtLeast("k0", "k2")
    }

    // Retraits dus

    @Test
    fun `un retrait refuse par un dossier ferme n'arrete pas les suivants, et le Kernel reste ouvert`() = runTest {
        listOf(KernelServiceError.SessionRequired, KernelServiceError.Server(403)).forEach { refusal ->
            val gateway = FakeKeptGateway()
            filled(gateway).leave().join()
            val pins = owing("k0", "k1")
            gateway.refusal = refusal
            gateway.refuseDeletes = 1

            val vault = vault(gateway, pins = pins).also { it.unlock(CODE) }
            advanceUntilIdle()

            assertThat(pins.read().withdrawals.map { it.id }).containsExactly("k0")
            assertThat(gateway.rows.map { it.id }).containsExactly("k0")
            assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
        }
    }

    @Test
    fun `un retrait du se fait a l'ouverture de son dossier, meme si le dossier commun est vide`() = runTest {
        val gateway = FakeKeptGateway()
        val owner = vault(gateway).also { it.create(CODE); it.keep(message()) }
        owner.apart.setCode(OWN, messages)
        owner.leave().join()
        val pins = owing("k0")

        val vault = vault(gateway, pins = pins).also { it.unlock(CODE) }
        advanceUntilIdle()
        assertThat(pins.read().withdrawals).hasSize(1)
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)

        vault.unlock(OWN, kept = messages)
        vault.apart.arrive(messages)
        assertThat(pins.read().withdrawals).isEmpty()
        assertThat(gateway.rows).isEmpty()
        assertThat(vault.held(messages)).isEmpty()
    }

    @Test
    fun `une passerelle d'avant n'offre aucun genre a part`() = runTest {
        val gateway = FakeKeptGateway().also { it.separates = false }
        val vault = filled(gateway)
        KernelSeparateFolder.entries.forEach {
            assertThat(vault.state.value.status!!.separates(it)).isFalse()
            assertThat(vault.state.value.status!!.hasOwnCode(it)).isFalse()
        }
        vault.kept.reload(listOf("fr"))
        assertThat(vault.common()).containsExactly("k1", "k0").inOrder()
    }

    private fun owing(vararg ids: String) = KernelVolatileDepositPins().also { pins -> ids.forEach { id -> pins.update { it.owing(KernelOwedWithdrawal("c-$id", id)) } } }

    /** Un autre appareil a créé le dossier et rangé le message, puis s'est arrêté avant de poser le code. */
    private suspend fun abandoned(gateway: FakeKeptGateway, vault: KernelVault) {
        val own = KernelCrypto.randomKey()
        gateway.apart["KEPT_MESSAGE"] = FakeKeptGateway.Apart(vault.ring.masterKey()!!.use { KernelCrypto.wrapCategoryKey(own, it, "KEPT_MESSAGE") })
        gateway.rewrap(vault, "k0", own)
        gateway.places["k0"] = "KEPT_MESSAGE"
    }

    private fun FakeKeptGateway.edit(id: String, change: (KernelKeptRow) -> KernelKeptRow) {
        val at = rows.indexOfFirst { it.id == id }
        rows[at] = change(rows[at])
    }

    private fun FakeKeptGateway.rewrap(vault: KernelVault, id: String, to: ByteArray) = edit(id) { row ->
        val dek = vault.ring.keptKey()!!.use { KernelCrypto.unwrapItemKey(row.wrappedDek, it, row.clientItemId) }
        row.copy(wrappedDek = KernelCrypto.wrapItemKey(dek, to, row.clientItemId))
    }

    private fun FakeKeptGateway.moveByHand(vault: KernelVault, id: String, from: String, to: KernelSeparateFolder) {
        check(placeOf(id) == from)
        vault.ring.separateKey(to)!!.use { rewrap(vault, id, it) }
        places[id] = to.folder
    }

    private fun FakeKeptGateway.asDeposit(vault: KernelVault, id: String) = edit(id) { row ->
        vault.ring.keptKey()!!.use { key ->
            val dek = KernelCrypto.unwrapItemKey(row.wrappedDek, key, row.clientItemId)
            row.copy(origin = "deposit", wrappedDek = KernelCrypto.sealBound(dek, key, KernelDepositKeyScope.convertedWrapAad(row.clientItemId)))
        }
    }

    private companion object {
        const val CODE = "1234"
        const val OWN = "5678"
    }
}
