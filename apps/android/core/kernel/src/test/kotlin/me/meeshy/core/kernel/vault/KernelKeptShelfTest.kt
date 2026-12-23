package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayOutputStream
import java.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.kept.KernelKeptComposition
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.kept.keptMessage
import me.meeshy.core.kernel.kept.keptPiece
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelStatus
import org.junit.Test

class KernelKeptShelfTest {

    private suspend fun TestScope.opened(gateway: FakeKeptGateway): KernelVault = vault(gateway).also {
        if (gateway.base.hasVault) it.unlock("1234") else it.create("1234")
    }

    private fun TestScope.vault(gateway: FakeKeptGateway) =
        KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { 1_800_000_000_000L }, crypto = UnconfinedTestDispatcher(testScheduler))

    private fun draft(message: KernelKeptMessage = keptMessage(), files: List<ByteArray> = emptyList()) =
        (KernelKeptDraft.compose(message, files.map(KernelPlainSource::of), 1_800_000_000_000L) as KernelKeptComposition.Ready).draft

    private suspend fun KernelVault.keep(draft: KernelKeptDraft) = kept.keep(draft) { null }

    private suspend fun KernelVault.bytes(contents: KernelKeptContents, piece: KernelKeptPiece): ByteArray =
        ByteArrayOutputStream().also { out -> kept.read(contents, piece) { out.write(it) } }.toByteArray()

    @Test
    fun `un message garde se liste, s'ouvre et rend ses fichiers apres etre sorti puis revenu`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        val photo = ByteArray(3_000) { (it * 7).toByte() }
        val voice = ByteArray(900) { (it * 3).toByte() }
        val message = keptMessage(pieces = listOf(keptPiece("a.jpg"), keptPiece("b.m4a")))
        assertThat(vault.keep(draft(message, listOf(photo, voice)))).isEqualTo(KernelKeepOutcome.Kept("k0"))

        vault.leave().join()
        assertThat(vault.kept.state.value).isEqualTo(KernelKeptState())
        vault.unlock("1234")
        vault.kept.reload(listOf("en"))

        val entry = vault.kept.state.value.entries.single()
        assertThat(entry.summary).isEqualTo(KernelKeptSummary.Message("Awa", KernelPhases.epochMs("2026-12-22T09:30:00Z"), "text", "Hello", 2))
        val contents = (vault.kept.open(entry) as KernelKeptOpening.Opened).content
        assertThat(contents.message.text).isEqualTo(message.text)
        assertThat(vault.bytes(contents, contents.message.pieces[0])).isEqualTo(photo)
        assertThat(vault.bytes(contents, contents.message.pieces[1])).isEqualTo(voice)
    }

    /**
     * Des aiguilles longues : deux ou trois lettres se trouvent par hasard dans 90 Ko de chiffré. Chacune est d'abord cherchée
     * dans le clair, sinon le témoin ne prouverait rien ; et le chiffré se lit décodé, un clair en base64 fuit autant.
     */
    @Test
    fun `rien de clair n'atteint la passerelle`() = runTest {
        val gateway = FakeKeptGateway()
        val file = "CONTENU-DU-FICHIER-SECRET"
        val draft = draft(keptMessage("TEXTE-DU-MESSAGE-SECRET", listOf(keptPiece("NOM-DU-FICHIER-SECRET.txt"))), listOf(file.encodeToByteArray()))
        opened(gateway).keep(draft)
        val deposit = gateway.deposits.single()
        val fields = listOf(deposit.encryptedManifest, deposit.wrappedDek, checkNotNull(gateway.folderKey))
        val bytes = fields.map { Base64.getUrlDecoder().decode(it) } + gateway.base.parts.values
        val sent = fields.joinToString() + bytes.joinToString { it.toString(Charsets.ISO_8859_1) }
        listOf("TEXTE-DU-MESSAGE-SECRET", "NOM-DU-FICHIER-SECRET", "65f0c0c0c0c0c0c0c0c0c0c0", "displayName").forEach {
            assertThat(draft.manifestJson).contains(it)
            assertThat(sent.contains(it)).isFalse()
        }
        assertThat(sent.contains(file)).isFalse()
        assertThat(deposit.cipherSize).isEqualTo(KernelCrypto.cipherSize(65_536))
    }

    @Test
    fun `la cle du dossier naît au premier message garde, une seule fois, et celle d'un autre appareil gagne`() = runTest {
        val gateway = FakeKeptGateway()
        val phone = opened(gateway)
        val tablet = opened(gateway)
        assertThat(gateway.foundings).isEqualTo(0)

        phone.keep(draft())
        tablet.keep(draft(keptMessage("Du deuxième")))
        phone.keep(draft())
        assertThat(gateway.foundings).isEqualTo(2)

        phone.kept.reload(listOf("fr"))
        assertThat(phone.kept.state.value.entries.map { (it.summary as KernelKeptSummary.Message).excerpt }).containsExactly("Bonjour", "Du deuxième", "Bonjour").inOrder()
    }

    @Test
    fun `un envoi coupe se rejoue avec le meme brouillon, sans doublon`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        val draft = draft(keptMessage(pieces = listOf(keptPiece("a"))), listOf(byteArrayOf(4, 5)))
        gateway.base.failUploads = 1
        assertThat(vault.keep(draft)).isInstanceOf(KernelKeepOutcome.Failed::class.java)
        gateway.loseCommitAnswer = true
        assertThat(vault.keep(draft)).isInstanceOf(KernelKeepOutcome.Failed::class.java)
        assertThat(vault.keep(draft)).isEqualTo(KernelKeepOutcome.Kept("k0"))

        val contents = (vault.kept.open(vault.kept.state.value.entries.single()) as KernelKeptOpening.Opened).content
        assertThat(vault.bytes(contents, contents.message.pieces.single())).isEqualTo(byteArrayOf(4, 5))
        assertThat(draft.itemKey.isReleased).isTrue()
    }

    @Test
    fun `un message supprime pendant l'envoi n'est pas garde et son depot est retire`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        assertThat(vault.kept.keep(draft()) { KernelKeptRefusal.GONE }).isEqualTo(KernelKeepOutcome.Refused(KernelKeptRefusal.GONE))
        assertThat(gateway.rows).isEmpty()
        assertThat(gateway.committed).isEmpty()
    }

    @Test
    fun `sortir du Kernel pendant l'envoi ne valide rien`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        gateway.onUpload = { vault.leave() }
        assertThat(vault.keep(draft())).isEqualTo(KernelKeepOutcome.Failed(KernelProblem.LOCKED))
        assertThat(gateway.committed).isEmpty()
        assertThat(vault.kept.state.value).isEqualTo(KernelKeptState())
    }

    @Test
    fun `la liste va au bout page apres page, sans plafond ni doublon`() = runTest {
        val gateway = FakeKeptGateway(pageSize = 2)
        val vault = opened(gateway)
        repeat(5) { vault.keep(draft(keptMessage("n$it"))) }
        vault.kept.reload(listOf("fr"))
        assertThat(vault.kept.state.value.entries).hasSize(2)
        while (!vault.kept.state.value.isComplete) vault.kept.loadMore()
        assertThat(vault.kept.state.value.entries.map { it.id }).containsExactly("k4", "k3", "k2", "k1", "k0").inOrder()
    }

    @Test
    fun `une ligne qui ne s'ouvre pas se montre, et n'emporte pas les autres`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        repeat(2) { vault.keep(draft(keptMessage("n$it"))) }
        gateway.served = { if (it.id == "k0") it.copy(wrappedDek = "A".repeat(80)) else it }
        vault.kept.reload(listOf("fr"))
        assertThat(vault.kept.state.value.entries.map { it.summary is KernelKeptSummary.Unreadable }).containsExactly(false, true).inOrder()
    }

    @Test
    fun `un element servi a la place d'un autre est illisible`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        repeat(2) { vault.keep(draft(keptMessage("n$it"))) }
        val entry = vault.kept.state.value.entries.first()
        gateway.served = { gateway.rows.first().copy(id = entry.id) }
        assertThat(vault.kept.open(entry)).isEqualTo(KernelKeptOpening.Unreadable)
    }

    @Test
    fun `une piece ne telecharge que les parts qui la portent`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        val part = KernelCrypto.SEGMENTS_PER_PART * KernelCrypto.SEGMENT_SIZE
        val video = ByteArray(part - 3) { 1 }
        val across = ByteArray(10) { (it + 2).toByte() }
        val last = ByteArray(5) { 9 }
        vault.keep(draft(keptMessage(pieces = listOf(keptPiece("v"), keptPiece("x"), keptPiece("z"))), listOf(video, across, last)))
        val contents = (vault.kept.open(vault.kept.state.value.entries.single()) as KernelKeptOpening.Opened).content

        assertThat(vault.bytes(contents, contents.message.pieces[2])).isEqualTo(last)
        assertThat(gateway.downloads).containsExactly(1)
        gateway.downloads.clear()
        assertThat(vault.bytes(contents, contents.message.pieces[1])).isEqualTo(across)
        assertThat(gateway.downloads).containsExactly(0, 1).inOrder()
    }

    @Test
    fun `supprimer retire l'element, meme deja absent de la passerelle`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        repeat(2) { vault.keep(draft(keptMessage("n$it"))) }
        val (first, second) = vault.kept.state.value.entries
        assertThat(vault.kept.delete(first)).isTrue()
        gateway.rows.clear()
        assertThat(vault.kept.delete(second)).isTrue()
        assertThat(vault.kept.state.value.entries).isEmpty()
    }

    @Test
    fun `une ancienne passerelle n'offre pas la garde`() = runTest {
        val gateway = FakeKeptGateway().apply { servesFolders = false }
        assertThat(opened(gateway).kept.isAvailable).isFalse()
        val plain = KernelVault(FakeGateway(), FakeOpaque(), scope = this as CoroutineScope, crypto = UnconfinedTestDispatcher(testScheduler))
        plain.create("1234")
        assertThat(plain.kept.isAvailable).isFalse()
        assertThat(opened(FakeKeptGateway()).kept.isAvailable).isTrue()
    }

    @Test
    fun `sans Kernel, la garde s'offre deja, et aucun compte ne se dit`() = runTest {
        val vault = vault(FakeKeptGateway())
        assertThat(vault.kept.isAvailable).isFalse()

        vault.refresh()

        assertThat(vault.state.value.status?.state).isEqualTo(KernelStatus.State.NO_VAULT)
        assertThat(vault.kept.isAvailable).isTrue()
        assertThat(vault.kept.servedCount).isNull()
    }

    @Test
    fun `sans message garde, lister ne cree aucune cle`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        vault.kept.reload(listOf("fr"))
        assertThat(vault.kept.state.value).isEqualTo(KernelKeptState(isComplete = true))
        assertThat(gateway.foundings).isEqualTo(0)
    }

    @Test
    fun `une garde sans ecran ne tient que la cle des messages gardes`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        assertThat(vault.kept.prepare()).isTrue()
        vault.narrowKeys(emptySet(), keepsKept = true)
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(vault.keep(draft())).isEqualTo(KernelKeepOutcome.Kept("k0"))

        val other = opened(gateway)
        other.narrowKeys(setOf(KernelCategory.IMAGE))
        assertThat(other.keep(draft())).isInstanceOf(KernelKeepOutcome.Failed::class.java)
    }
}
