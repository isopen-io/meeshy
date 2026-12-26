package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayOutputStream
import java.util.Base64
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.kept.KernelKeptComposition
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.core.kernel.kept.KernelKeptParcel
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.kept.KernelKeptSubject
import me.meeshy.core.kernel.kept.keptMessage
import me.meeshy.core.kernel.kept.keptPiece
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.sdk.model.KernelLinkMark
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class KernelKeptShelfTest {

    private suspend fun TestScope.opened(gateway: FakeKeptGateway): KernelVault = vault(gateway).also {
        if (gateway.base.hasVault) it.unlock("1234") else it.create("1234")
    }

    private fun TestScope.vault(gateway: FakeKeptGateway) =
        KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { 1_800_000_000_000L }, crypto = UnconfinedTestDispatcher(testScheduler))

    private fun draft(message: KernelKeptMessage = keptMessage(), files: List<ByteArray> = emptyList()) =
        (KernelKeptDraft.compose(message, files.map(KernelPlainSource::of), "me", 1_800_000_000_000L) as KernelKeptComposition.Ready).draft

    private suspend fun KernelVault.keep(draft: KernelKeptDraft) = kept.keep(draft, "me") { null }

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
        assertThat(entry.summary).isEqualTo(KernelKeptSummary.Message("Awa", KernelPhases.epochMs("2026-12-22T09:30:00Z"), "text", "Hello", 2, "c1", null))
        val contents = (vault.kept.open(entry) as KernelKeptOpening.Opened).content
        assertThat(contents.message.text).isEqualTo(message.text)
        assertThat(vault.bytes(contents, contents.message.pieces[0])).isEqualTo(photo)
        assertThat(vault.bytes(contents, contents.message.pieces[1])).isEqualTo(voice)
    }

    @Test
    fun `un signet se garde, se liste, s'ouvre et se retire comme un message, et son lien n'atteint pas la passerelle`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        val link = KernelKeptLink(KernelKeptLink.Post("LIEN-DE-LA-PUBLICATION", "GENRE-DE-LA-PUBLICATION"), "2026-12-23T10:00:00.000Z")
        assertThat(vault.keep((KernelKeptDraft.compose(link, "me", 1_800_000_000_000L) as KernelKeptComposition.Ready).draft)).isEqualTo(KernelKeepOutcome.Kept("k0"))

        val sent = gateway.deposits.single()
        listOf(sent.encryptedManifest, sent.wrappedDek).forEach {
            assertThat(Base64.getUrlDecoder().decode(it).toString(Charsets.ISO_8859_1)).doesNotContain("DE-LA-PUBLICATION")
        }
        val entry = vault.kept.state.value.entries.single()
        assertThat(entry.summary).isEqualTo(KernelKeptSummary.Link(link))
        assertThat(vault.kept.open(entry)).isEqualTo(KernelKeptOpening.Link(link))
        assertThat(vault.kept.delete(entry)).isTrue()
        assertThat(gateway.rows).isEmpty()
    }

    /**
     * Des aiguilles longues : deux ou trois lettres se trouvent par hasard dans 90 Ko de chiffré. Chacune est d'abord cherchée
     * dans le clair, sinon le témoin ne prouverait rien ; et le chiffré se lit décodé, un clair en base64 fuit autant.
     */
    @Test
    fun `rien de clair n'atteint la passerelle`() = runTest {
        val gateway = FakeKeptGateway()
        val file = "CONTENU-DU-FICHIER-SECRET"
        val origin = KernelKeptOrigin("IDENTIFIANT-DE-LA-CONVERSATION", "m1", conversationTitle = "TITRE-DE-LA-CONVERSATION", wasE2EE = true)
        val draft = draft(keptMessage("TEXTE-DU-MESSAGE-SECRET", listOf(keptPiece("NOM-DU-FICHIER-SECRET.txt"))).copy(ref = origin), listOf(file.encodeToByteArray()))
        val clear = draft.body!!.manifestJson
        opened(gateway).keep(draft)
        val deposit = gateway.deposits.single()
        val fields = listOf(deposit.encryptedManifest, deposit.wrappedDek, checkNotNull(gateway.folderKey))
        val bytes = fields.map { Base64.getUrlDecoder().decode(it) } + gateway.base.parts.values
        val sent = fields.joinToString() + bytes.joinToString { it.toString(Charsets.ISO_8859_1) }
        listOf("TEXTE-DU-MESSAGE-SECRET", "NOM-DU-FICHIER-SECRET", "65f0c0c0c0c0c0c0c0c0c0c0", "displayName", "IDENTIFIANT-DE-LA-CONVERSATION", "TITRE-DE-LA-CONVERSATION").forEach {
            assertThat(clear).contains(it)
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
        assertThat(vault.kept.keep(draft(), "me") { KernelKeptRefusal.GONE }).isEqualTo(KernelKeepOutcome.Refused(KernelKeptRefusal.GONE))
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

    /** La puce qui demande une page disparaît, ou se recompose, pendant qu'elle se lit : la page arrive quand même. */
    @Test
    fun `la page demandee arrive meme si ce qui la demandait disparait`() = runTest {
        val gateway = FakeKeptGateway(pageSize = 2)
        val vault = opened(gateway)
        repeat(3) { vault.keep(draft()) }
        vault.leave().join()
        vault.unlock("1234")

        val pages: List<Pair<List<String>, suspend () -> Unit>> =
            listOf(listOf("k2", "k1") to { vault.kept.reload() }, listOf("k2", "k1", "k0") to { vault.kept.loadMore() })
        for ((lines, ask) in pages) {
            val asked = CompletableDeferred<Unit>()
            val answer = CompletableDeferred<Unit>()
            gateway.onList = {
                asked.complete(Unit)
                answer.await()
            }
            val chip = async { ask() }
            asked.await()
            chip.cancelAndJoin()
            answer.complete(Unit)
            advanceUntilIdle()

            assertThat(vault.kept.state.value.entries.map { it.id }).isEqualTo(lines)
            assertThat(vault.kept.state.value.isLoading).isFalse()
        }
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

    @Test
    fun `un brouillon ne se garde que pour le compte qui l'a prepare`() = runTest {
        val mine = FakeKeptGateway()
        val draft = draft()
        mine.base.failUploads = 1
        assertThat(opened(mine).keep(draft)).isInstanceOf(KernelKeepOutcome.Failed::class.java)

        val theirs = FakeKeptGateway()
        val vault = opened(theirs)
        assertThat(vault.kept.keep(draft, "other") { null }).isEqualTo(KernelKeepOutcome.Refused(KernelKeptRefusal.GONE))

        assertThat(theirs.deposits).isEmpty()
        assertThat(draft.body).isNull()
    }

    @Test
    fun `une reprise apres une validation sans reponse relit le portillon`() = runTest {
        val gateway = FakeKeptGateway().apply { loseCommitAnswer = true }
        val vault = opened(gateway)
        val draft = draft()
        assertThat(vault.keep(draft)).isInstanceOf(KernelKeepOutcome.Failed::class.java)
        assertThat(gateway.committed).hasSize(1)

        gateway.failDeletes = 1
        assertThat(vault.kept.keep(draft, "me") { KernelKeptRefusal.PROTECTED }).isInstanceOf(KernelKeepOutcome.Failed::class.java)
        assertThat(vault.kept.keep(draft, "me") { KernelKeptRefusal.PROTECTED }).isEqualTo(KernelKeepOutcome.Refused(KernelKeptRefusal.PROTECTED))
        assertThat(gateway.rows).isEmpty()
    }

    @Test
    fun `un dossier ne sur un autre appareil se lit, sans etat a jour`() = runTest {
        val gateway = FakeKeptGateway()
        val phone = opened(gateway)
        val tablet = opened(gateway)
        phone.keep(draft())
        phone.leave().join()

        tablet.kept.reload(listOf("fr"))
        assertThat(tablet.kept.state.value.entries).hasSize(1)
    }

    @Test
    fun `sans reponse de la passerelle, la liste ne se dit pas vide`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        gateway.base.onStatus = { throw java.io.IOException("hors ligne") }

        vault.kept.reload(listOf("fr"))

        assertThat(vault.kept.state.value.isComplete).isFalse()
        assertThat(vault.kept.state.value.problem).isNotNull()
    }

    @Test
    fun `un curseur repete se signale au lieu de terminer la liste`() = runTest {
        val gateway = FakeKeptGateway(pageSize = 1)
        val vault = opened(gateway)
        repeat(3) { vault.keep(draft(keptMessage("n$it"))) }
        gateway.nextCursor = { "1" }
        vault.kept.reload(listOf("fr"))
        vault.kept.loadMore()

        assertThat(vault.kept.state.value.isComplete).isFalse()
        assertThat(vault.kept.state.value.problem).isNotNull()
    }

    @Test
    fun `un brouillon echoue quitte la memoire quand le Kernel se ferme`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        val draft = draft()
        gateway.base.failUploads = 1
        vault.keep(draft)
        assertThat(draft.body).isNotNull()

        vault.leave()

        assertThat(draft.body).isNull()
        assertThat(draft.itemKey.isReleased).isTrue()
    }

    @Test
    fun `un brouillon coupe par la sortie, abandonne, refuse ou garde quitte la memoire`() = runTest {
        val left = FakeKeptGateway()
        val leaving = opened(left)
        val cut = draft()
        left.onUpload = { leaving.leave() }
        assertThat(leaving.keep(cut)).isEqualTo(KernelKeepOutcome.Failed(KernelProblem.LOCKED))

        val vault = opened(FakeKeptGateway())
        val (never, refused, kept) = List(3) { draft() }
        vault.kept.abandon(never)
        vault.kept.keep(refused, "me") { KernelKeptRefusal.GONE }
        vault.keep(kept)

        assertThat(listOf(cut, never, refused, kept).map { it.body }).containsExactly(null, null, null, null)
    }

    @Test
    fun `annuler la garde retire son depot, et le meme brouillon peut repartir`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        val draft = draft()
        val gate = CompletableDeferred<Unit>()
        gateway.onUpload = { gate.await() }
        val keeping = async { vault.keep(draft) }
        testScheduler.runCurrent()
        assertThat(gateway.rows).hasSize(1)

        keeping.cancelAndJoin()

        assertThat(gateway.rows).isEmpty()
        gateway.onUpload = {}
        assertThat(vault.keep(draft)).isInstanceOf(KernelKeepOutcome.Kept::class.java)
    }

    @Test
    fun `renoncer pendant la validation retire le message, ou le dit garde s'il reste`() = runTest {
        for (staysThere in listOf(false, true)) {
            val gateway = FakeKeptGateway()
            val vault = opened(gateway)
            val draft = draft()
            gateway.onCommit = { vault.kept.abandon(draft) }
            if (staysThere) gateway.refuseDeletes = 1

            val outcome = vault.keep(draft)

            assertThat(outcome).isEqualTo(if (staysThere) KernelKeepOutcome.Kept("k0") else KernelKeepOutcome.Abandoned)
            assertThat(gateway.rows).hasSize(if (staysThere) 1 else 0)
        }
    }

    @Test
    fun `deux elements echanges sous leurs propres identifiants sont illisibles`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        repeat(2) { vault.keep(draft(keptMessage("n$it"))) }
        val entry = vault.kept.state.value.entries.first()
        val other = gateway.rows.first()
        gateway.served = { it.copy(encryptedManifest = other.encryptedManifest, wrappedDek = other.wrappedDek) }

        assertThat(vault.kept.open(entry)).isEqualTo(KernelKeptOpening.Unreadable)
    }

    @Test
    fun `renoncer a la reprise d'un message deja valide le dit garde s'il reste`() = runTest {
        val gateway = FakeKeptGateway().apply { loseCommitAnswer = true }
        val vault = opened(gateway)
        val draft = draft()
        vault.keep(draft)
        gateway.refuseDeletes = 1

        val outcome = vault.kept.keep(draft, "me") {
            vault.kept.abandon(draft)
            null
        }

        assertThat(outcome).isEqualTo(KernelKeepOutcome.Kept("k0"))
        assertThat(gateway.rows).hasSize(1)
    }

    @Test
    fun `renoncer pendant une validation sans reponse se dit incertain tant que le retrait echoue`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        val draft = draft()
        gateway.loseCommitAnswer = true
        gateway.failDeletes = 2
        gateway.onCommit = { vault.kept.abandon(draft) }

        assertThat(vault.keep(draft)).isEqualTo(KernelKeepOutcome.Unconfirmed)
        assertThat(vault.kept.state.value.entries).hasSize(1)
        assertThat(draft.body).isNull()

        assertThat(vault.keep(draft)).isEqualTo(KernelKeepOutcome.Unconfirmed)
        assertThat(vault.keep(draft)).isEqualTo(KernelKeepOutcome.Abandoned)
        assertThat(gateway.rows).isEmpty()
    }

    @Test
    fun `un retrait sans reponse ne se dit jamais garde, qu'il ait eu lieu ou non`() = runTest {
        for (isDone in listOf(false, true)) {
            val gateway = FakeKeptGateway()
            val vault = opened(gateway)
            val draft = draft()
            gateway.onCommit = { vault.kept.abandon(draft) }
            if (isDone) gateway.loseDeleteAnswers = 1 else gateway.failDeletes = 1

            assertThat(vault.keep(draft)).isEqualTo(KernelKeepOutcome.Unconfirmed)
            assertThat(gateway.rows).hasSize(if (isDone) 0 else 1)
            assertThat(draft.mayBeKept).isTrue()

            gateway.refuseDeletes = 1
            assertThat(vault.kept.abandon(draft).await()).isEqualTo(KernelKeepOutcome.Unconfirmed)
            assertThat(vault.kept.abandon(draft).await()).isEqualTo(KernelKeepOutcome.Abandoned)
            assertThat(draft.mayBeKept).isFalse()
        }
    }

    @Test
    fun `un retrait sans reponse a la reprise se dit incertain`() = runTest {
        val gateway = FakeKeptGateway().apply { loseCommitAnswer = true }
        val vault = opened(gateway)
        val draft = draft()
        vault.keep(draft)
        gateway.loseDeleteAnswers = 1

        val outcome = vault.kept.keep(draft, "me") {
            vault.kept.abandon(draft)
            null
        }

        assertThat(outcome).isEqualTo(KernelKeepOutcome.Unconfirmed)
        assertThat(gateway.rows).isEmpty()
    }

    @Test
    fun `un nouvel essai apres un retrait reste a mi-chemin renvoie tout le message`() = runTest {
        val gateway = FakeKeptGateway().apply { loseCommitAnswer = true }
        val vault = opened(gateway)
        val draft = draft()
        vault.keep(draft)
        gateway.failDeletes = 1
        assertThat(vault.kept.keep(draft, "me") { KernelKeptRefusal.PROTECTED }).isInstanceOf(KernelKeepOutcome.Failed::class.java)
        val before = gateway.uploads

        assertThat(vault.keep(draft)).isInstanceOf(KernelKeepOutcome.Kept::class.java)
        assertThat(gateway.uploads).isEqualTo(before * 2)
        assertThat(gateway.rows).hasSize(1)
    }

    @Test
    fun `un refus dont le retrait a reussi n'est plus incertain`() = runTest {
        val gateway = FakeKeptGateway().apply { loseCommitAnswer = true }
        val vault = opened(gateway)
        val draft = draft()
        vault.keep(draft)
        assertThat(draft.mayBeKept).isTrue()

        assertThat(vault.kept.keep(draft, "me") { KernelKeptRefusal.PROTECTED }).isEqualTo(KernelKeepOutcome.Refused(KernelKeptRefusal.PROTECTED))

        assertThat(draft.mayBeKept).isFalse()
        assertThat(vault.kept.abandon(draft).await()).isEqualTo(KernelKeepOutcome.Abandoned)
    }

    @Test
    fun `la validation d'un brouillon abandonne ne part pas`() {
        val draft = draft()
        draft.abandon()

        assertThat(draft.commitSent()).isFalse()
        assertThat(draft.mayBeKept).isFalse()
    }

    @Test
    fun `un depot neuf ne garde aucun doute de l'element retire`() {
        val draft = draft()
        draft.depositId = "k0"
        assertThat(draft.commitSent()).isTrue()
        draft.isWithdrawalUnsure = true
        draft.withdrawn()
        draft.depositId = "k1"

        assertThat(draft.mayBeKept).isFalse()
        assertThat(draft.isWithdrawalUnsure).isFalse()
    }

    @Test
    fun `renoncer encore pendant le retrait rend la meme issue`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        val draft = draft()
        var again: Deferred<KernelKeepOutcome>? = null
        gateway.onCommit = { vault.kept.abandon(draft) }
        gateway.onDelete = { again = again ?: vault.kept.abandon(draft) }
        gateway.refuseDeletes = 1

        assertThat(vault.keep(draft)).isEqualTo(KernelKeepOutcome.Kept("k0"))
        assertThat(again?.await()).isEqualTo(KernelKeepOutcome.Kept("k0"))
        assertThat(gateway.rows).hasSize(1)
    }

    @Test
    fun `seule une session refusee prouve que le message est reste`() = runTest {
        val outcomes = mapOf(
            KernelServiceError.SessionRequired to KernelKeepOutcome.Kept("k0"),
            KernelServiceError.AccountSessionExpired to KernelKeepOutcome.Kept("k0"),
            KernelServiceError.Server(500) to KernelKeepOutcome.Unconfirmed,
            KernelServiceError.Unavailable to KernelKeepOutcome.Unconfirmed,
        )
        for ((refusal, outcome) in outcomes) {
            val gateway = FakeKeptGateway()
            val vault = opened(gateway)
            val draft = draft()
            gateway.onCommit = { vault.kept.abandon(draft) }
            gateway.refuseDeletes = 1
            gateway.refusal = refusal

            assertThat(vault.keep(draft)).isEqualTo(outcome)
        }
    }

    @Test
    fun `un element dit valide et non retire est peut-etre garde`() {
        val draft = draft()
        draft.depositId = "k0"
        draft.isValidated = true

        assertThat(draft.mayBeKept).isTrue()
    }

    @Test
    fun `renoncer pendant une garde rend l'issue de cette garde`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        val draft = draft()
        var renounced: Deferred<KernelKeepOutcome>? = null
        gateway.onCommit = { renounced = vault.kept.abandon(draft) }
        gateway.refuseDeletes = 1

        val outcome = vault.keep(draft)

        assertThat(outcome).isEqualTo(KernelKeepOutcome.Kept("k0"))
        assertThat(renounced?.await()).isEqualTo(outcome)
    }

    @Test
    fun `renoncer apres une validation sans reponse relit la liste si le retrait echoue`() = runTest {
        val gateway = FakeKeptGateway().apply { loseCommitAnswer = true }
        val vault = opened(gateway)
        val draft = draft()
        assertThat(vault.keep(draft)).isInstanceOf(KernelKeepOutcome.Failed::class.java)
        gateway.failDeletes = 1

        vault.kept.abandon(draft)
        testScheduler.advanceUntilIdle()

        assertThat(vault.kept.state.value.entries).hasSize(1)
    }

    @Test
    fun `un message fige se garde deux fois s'il le faut, et le portillon relu avant la validation l'arrete`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        fun parcel(refusal: KernelKeptRefusal?) =
            KernelKeptParcel.of(KernelKeptSubject.Message("m1", "Awa", "Bonjour", "text", emptyList(), null), draft()) { refusal }
        assertThat(vault.kept.keep(parcel(null), "me")).isEqualTo(KernelKeepOutcome.Kept("k0"))
        assertThat(vault.kept.keep(parcel(null), "me")).isEqualTo(KernelKeepOutcome.Kept("k1"))

        val gone = parcel(KernelKeptRefusal.GONE)
        assertThat(vault.kept.keep(gone, "me")).isEqualTo(KernelKeepOutcome.Refused(KernelKeptRefusal.GONE))
        assertThat(gone.draft.isSpent).isTrue()
        vault.kept.reload()
        assertThat(vault.kept.state.value.entries).hasSize(2)
    }

    private fun link(id: String, type: String = "POST") =
        (KernelKeptDraft.compose(KernelKeptLink(KernelKeptLink.Post(id, type), "2026-12-23T10:00:00.000Z"), "me", 1_800_000_000_000L) as KernelKeptComposition.Ready).draft

    /** #26059 : garder deux fois la même publication n'en fait qu'un signet, même loin dans le dossier. */
    @Test
    fun `un lien deja garde se retrouve par ce qu'il designe, a travers les pages`() = runTest {
        val vault = opened(FakeKeptGateway(pageSize = 1))
        listOf("p1", "p2", "p3").forEach { vault.keep(link(it)) }

        assertThat(vault.kept.find(KernelKeptLink.Post("p1", "REEL"))?.id).isEqualTo("k0")
        assertThat(vault.kept.find(KernelKeptLink.Post("p9", "POST"))).isNull()
        assertThat(vault.kept.find(KernelKeptLink.Community("p1"))).isNull()
    }

    @Test
    fun `garder un lien deja garde ne depose rien et le dit`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        fun parcel(id: String) = KernelKeptParcel.of(KernelLinkMark(KernelLinkMark.Subject.PUBLICATION, id, "POST", "", null), "me", 1_800_000_000_000L)!!
        assertThat(vault.kept.keep(parcel("p1"), "me")).isEqualTo(KernelKeepOutcome.Kept("k0"))

        val again = parcel("p1")
        assertThat(vault.kept.keep(again, "me")).isEqualTo(KernelKeepOutcome.AlreadyKept)
        assertThat(again.draft.isSpent).isTrue()
        assertThat(gateway.deposits).hasSize(1)

        gateway.loseCommitAnswer = true
        val doubted = parcel("p2")
        assertThat(vault.kept.keep(doubted, "me")).isInstanceOf(KernelKeepOutcome.Failed::class.java)
        assertThat(vault.kept.keep(doubted, "me")).isEqualTo(KernelKeepOutcome.Kept("k1"))
    }

    @Test
    fun `une liste qui ne se lit pas, ou un Kernel qui se ferme, ne retrouve rien et rend la main`() = runTest {
        val gateway = FakeKeptGateway(pageSize = 1)
        val vault = opened(gateway)
        listOf("p1", "p2").forEach { vault.keep(link(it)) }
        gateway.onList = { throw KernelServiceError.Unavailable }
        assertThat(vault.kept.find(KernelKeptLink.Post("p1", "POST"))).isNull()

        gateway.onList = { vault.leave() }
        assertThat(vault.kept.find(KernelKeptLink.Post("p1", "POST"))).isNull()
    }

    /** L'ajout sans écran sort du Kernel avant de proposer « Réessayer » : le brouillon échoué doit y survivre. */
    @Test
    fun `un brouillon echoue que l'appelant reprend survit a la sortie du Kernel`() = runTest {
        val gateway = FakeKeptGateway()
        val vault = opened(gateway)
        gateway.onUpload = { throw KernelServiceError.Unavailable }
        val held = link("p1")
        val left = link("p2")
        assertThat(vault.keep(held)).isInstanceOf(KernelKeepOutcome.Failed::class.java)
        assertThat(vault.keep(left)).isInstanceOf(KernelKeepOutcome.Failed::class.java)

        vault.kept.release(held)
        vault.leave().join()

        assertThat(held.isSpent).isFalse()
        assertThat(left.isSpent).isTrue()
        gateway.onUpload = {}
        vault.unlock("1234")
        assertThat(vault.keep(held)).isInstanceOf(KernelKeepOutcome.Kept::class.java)
    }

    @Test
    fun `un brouillon oublie ne garde ni sa cle ni son lien`() {
        val draft = link("p1")
        draft.discard()
        assertThat(draft.isSpent).isTrue()
    }
}
