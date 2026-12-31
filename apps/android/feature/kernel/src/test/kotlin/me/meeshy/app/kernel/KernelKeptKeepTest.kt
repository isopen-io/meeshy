package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.deposit.KernelDepositBox
import me.meeshy.core.kernel.deposit.KernelDepositKeyScope
import me.meeshy.core.kernel.deposit.KernelDepositPin
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.kept.KernelKeptAuthor
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptPoll
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.kept.KernelKeptShape
import me.meeshy.core.kernel.kept.KernelKeptSource
import me.meeshy.core.kernel.kept.KernelKeptSubject
import me.meeshy.core.kernel.service.KernelAlertPosition
import me.meeshy.core.kernel.service.KernelDepositStarted
import me.meeshy.core.kernel.service.KernelDepositStatus
import me.meeshy.core.kernel.service.KernelDepositingServiceProviding
import me.meeshy.core.kernel.service.KernelKeptCreated
import me.meeshy.core.kernel.service.KernelKeptDeposit
import me.meeshy.core.kernel.service.KernelKeptPage
import me.meeshy.core.kernel.service.KernelKeptRow
import me.meeshy.core.kernel.service.KernelKeptServiceProviding
import me.meeshy.core.kernel.service.KernelSealedDeposit
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelSessionGrant
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelKeptOpening
import me.meeshy.core.kernel.vault.KernelKeptSummary
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelStateEvent
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.poll.PollOptionResult
import me.meeshy.sdk.model.poll.PollReading
import me.meeshy.sdk.model.poll.PollResults
import org.junit.After
import org.junit.Test

/** « Ajouter au Kernel » sur un message (#26055), une publication ou une communauté (#26059) : il part sans feuille, ou le code se demande. */
class KernelKeptKeepTest {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val folderKey = KernelDepositBox.generate().publicKey
    private val post = checkNotNull(KernelLinkMark.publication(POST, "REEL", "Awa", "Un matin"))

    @After
    fun tearDown() = appScope.cancel()

    /** Une passerelle qui garde des liens, avec ou sans code. */
    private inner class Gateway(val inner: KeepGateway = KeepGateway()) :
        KernelServiceProviding by inner, KernelDepositingServiceProviding, KernelKeptServiceProviding {
        @Volatile var servesFolders = true
        @Volatile var folders = listOf(KernelKept.FOLDER)
        @Volatile var startFailure: Exception? = null
        @Volatile var commitFailure: Exception? = null
        @Volatile var hold: CompletableDeferred<Unit>? = null
        val started = CopyOnWriteArrayList<KernelSealedDeposit>()
        val committed = CopyOnWriteArrayList<String>()
        val abandoned = CopyOnWriteArrayList<String>()
        val rows = CopyOnWriteArrayList<KernelKeptRow>()
        @Volatile private var wrapped: String? = null

        override suspend fun status(): KernelStatus = inner.status().copy(
            state = KernelStatus.State.ACTIVE, ready = true, epoch = 1, vaultId = VAULT,
            supportedFolders = if (servesFolders) listOf(KernelKept.FOLDER) else null,
            folders = listOf(KernelStatus.Folder(KernelKept.FOLDER, wrapped != null, rows.size)),
            deposit = KernelDepositStatus(available = true, folders = folders.map { KernelDepositStatus.Folder(it, KernelDepositKeyScope.keyId(folderKey)) }),
        )

        override suspend fun startDeposit(deposit: KernelSealedDeposit): KernelDepositStarted {
            started += deposit
            hold?.await()
            startFailure?.let { throw it }
            return KernelDepositStarted(deposit.clientItemId, "jeton")
        }

        override suspend fun uploadDepositPart(itemId: String, index: Int, bytes: ByteArray, token: String) = Unit

        override suspend fun commitDeposit(itemId: String, token: String) {
            commitFailure?.let { throw it }
            committed += itemId
        }

        override suspend fun abandonDeposit(itemId: String, token: String) {
            abandoned += itemId
        }

        override suspend fun unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?, recover: String?): KernelSessionGrant =
            inner.unlockFinish(loginId, finishLoginRequest, session, position, recover).copy(folders = listOfNotNull(wrapped?.let { KernelSessionGrant.FolderKey(KernelKept.FOLDER, it) }))

        override suspend fun ensureKeptFolder(wrappedKey: String, session: String): String = wrapped ?: wrappedKey.also { wrapped = it }

        override suspend fun createKeptItem(item: KernelKeptDeposit, session: String): KernelKeptCreated {
            rows += KernelKeptRow("k${rows.size}", item.clientItemId, item.partCount, item.encryptedManifest, item.wrappedDek, "2026-12-24T10:00:00.000Z")
            return KernelKeptCreated(rows.last().id, isCommitted = false, wrappedDek = item.wrappedDek)
        }

        override suspend fun keptItems(cursor: String?, session: String) = KernelKeptPage(rows.toList(), null)

        override suspend fun keptItem(itemId: String, session: String): KernelKeptRow = rows.first { it.id == itemId }
    }

    private class Events : KernelStateEvents {
        val flow = MutableSharedFlow<KernelStateEvent>()
        override val events: Flow<KernelStateEvent> = flow
    }

    private fun pinned(): KernelDepositPins = memoryPins().also { pins ->
        pins.of("me").update { KernelDepositPin(VAULT, 1, mapOf(KernelKept.FOLDER to KernelBase64Url.encode(folderKey))) }
    }

    private suspend fun until(condition: suspend () -> Boolean) = withTimeout(5_000) { while (!condition()) delay(2) }

    private suspend fun KeepParts.ready(): KeepParts = also { withTimeout(5_000) { coordinator.servesKept.first { it } } }

    /** La lecture se dit finie juste APRÈS ce qu'elle annonce. */
    private suspend fun KeepParts.rests() = until { !coordinator.isPreparing.value }

    private suspend fun KeepParts.says(vararg words: String) {
        until { keptAnnouncer.said.size >= words.size }
        assertThat(keptAnnouncer.said).containsExactlyElementsIn(words.toList()).inOrder()
    }

    @Test
    fun `everything agrees - the link leaves without a sheet and says so`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()

        parts.coordinator.keep(post)

        parts.says("kept")
        assertThat(gateway.committed).hasSize(1)
        assertThat(gateway.started.single().folder).isEqualTo(KernelKept.FOLDER)
        assertThat(parts.navigator.navigation.value).isNull()
        assertThat(parts.announcer.anything).isFalse()
    }

    @Test
    fun `an older gateway offers no link, and none leaves`() = runBlocking<Unit> {
        val gateway = Gateway().apply { servesFolders = false }
        val parts = KeepParts(gateway, appScope, pins = pinned())
        withTimeout(5_000) { parts.coordinator.isAvailable.first { it } }

        parts.coordinator.keep(post)
        delay(50)

        assertThat(parts.coordinator.servesKept.value).isFalse()
        assertThat(gateway.started).isEmpty()
        assertThat(parts.keptAnnouncer.said).isEmpty()
    }

    @Test
    fun `the code is asked by the sheet, whose vault then keeps the link and closes`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope).ready()

        parts.coordinator.keep(post)
        until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }
        val batch = checkNotNull(parts.coordinator.take())
        val parcel = checkNotNull(batch.parcel)
        assertThat((parcel.subject as KernelKeptSubject.Link).mark).isEqualTo(post)
        assertThat(gateway.started).isEmpty()

        val vault = KernelVault(gateway, HostOpaque(), appScope)
        vault.refresh()
        assertThat(vault.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)
        parts.links.keepOpened(parcel, vault, "me") { _, _ -> error("le code est donné") }

        parts.says("kept")
        assertThat(gateway.rows).hasSize(1)
        until { gateway.inner.inner.revoked.isNotEmpty() }
        assertThat(vault.isOpen).isFalse()
    }

    @Test
    fun `a publication already kept is said, and nothing more leaves`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope).ready()
        repeat(2) { round ->
            val vault = KernelVault(gateway, HostOpaque(), appScope)
            vault.refresh()
            if (round == 0) vault.create(KEEP_CODE) else vault.unlock(KEEP_CODE, null)
            parts.coordinator.keep(post)
            until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }
            parts.navigator.presented(KernelKeepNavigation.SHEET)
            val parcel = checkNotNull(parts.coordinator.take()?.parcel)
            parts.links.keepOpened(parcel, vault, "me") { _, _ -> error("le code est donné") }
            until { parts.keptAnnouncer.said.size > round }
            parts.coordinator.sheetClosed()
        }

        parts.says("kept", "alreadyKept")
        assertThat(gateway.rows).hasSize(1)
    }

    @Test
    fun `the same publication asked twice leaves once`() = runBlocking<Unit> {
        val gateway = Gateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()

        parts.coordinator.keep(post)
        until { gateway.started.isNotEmpty() }
        parts.coordinator.keep(checkNotNull(KernelLinkMark.publication(POST, "POST", "Awa", null)))
        gateway.hold?.complete(Unit)

        parts.says("inProgress", "kept")
        assertThat(gateway.committed).hasSize(1)
    }

    @Test
    fun `a stopped link leaves again with the same draft`() = runBlocking<Unit> {
        val gateway = Gateway().apply { startFailure = IOException("coupure") }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()

        parts.coordinator.keep(post)
        parts.says("stopped")
        gateway.startFailure = null
        parts.keptAnnouncer.stops.single().retry()

        parts.says("stopped", "kept")
        assertThat(gateway.started.map { it.clientItemId }.distinct()).hasSize(1)
        assertThat(gateway.committed).hasSize(1)
    }

    @Test
    fun `an answer lost at the commit is a doubt, never a failure`() = runBlocking<Unit> {
        val gateway = Gateway().apply { commitFailure = IOException("coupure") }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()

        parts.coordinator.keep(post)
        parts.says("maybeKept")
        gateway.commitFailure = null
        parts.coordinator.keep(post)

        parts.says("maybeKept", "withdrawn", "kept")
        assertThat(gateway.started.map { it.clientItemId }.distinct()).hasSize(1)
    }

    @Test
    fun `the account that changes takes its link with it, in silence`() = runBlocking<Unit> {
        val gateway = Gateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        parts.coordinator.keep(post)
        until { gateway.started.isNotEmpty() }

        parts.account.state.value = "other"
        delay(50)
        gateway.hold?.complete(Unit)
        delay(50)

        assertThat(gateway.committed).isEmpty()
        assertThat(parts.keptAnnouncer.said).isEmpty()
    }

    @Test
    fun `a Kernel locked elsewhere forgets the link that waited for its sheet`() = runBlocking<Unit> {
        val events = Events()
        val parts = KeepParts(Gateway(), appScope, stateEvents = events).ready()
        until { events.flow.subscriptionCount.value > 0 }
        parts.coordinator.keep(post)
        until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }

        events.flow.emit(KernelStateEvent("locked", origin = null))

        until { parts.navigator.navigation.value == null }
        assertThat(parts.coordinator.take()).isNull()
    }

    @Test
    fun `the sheet closed without the code gives the link up`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope).ready()
        parts.coordinator.keep(post)
        until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }

        val sheet = parts.viewModel()
        assertThat((sheet.subject.value as KernelKeptSubject.Link).mark).isEqualTo(post)
        sheet.leave()
        delay(50)

        assertThat(gateway.started).isEmpty()
        assertThat(parts.keptAnnouncer.said).isEmpty()
    }

    @Test
    fun `the kept row says which publication it points to`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope).ready()
        val vault = KernelVault(gateway, HostOpaque(), appScope)
        vault.refresh()
        vault.create(KEEP_CODE)
        parts.coordinator.keep(post)
        until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }
        vault.kept.keep(checkNotNull(parts.coordinator.take()?.parcel), "me")

        vault.kept.reload()

        val row = vault.kept.state.value.entries.single().summary as KernelKeptSummary.Link
        assertThat(row.link.target).isEqualTo(KernelKeptLink.Post(POST, "REEL"))
    }

    private fun message(vararg pieces: String) = ApiMessage(
        id = MESSAGE, conversationId = "c1", content = "Un matin", originalLanguage = "fr", createdAt = "2026-12-22T09:30:00Z",
        sender = ApiMessageSender(id = "p1", userId = "u1", displayName = "Awa", type = "user"),
        attachments = pieces.map { ApiMessageAttachment(id = it, originalName = it, mimeType = "application/pdf", fileUrl = "https://media.test/$it") },
    )

    private fun source(message: ApiMessage = message(), recheck: suspend () -> KernelKeptRefusal? = { null }) = KernelKeptSource(
        message = message, authorName = "Awa", readPoll = { error("aucun sondage ici") }, resolve = { it }, isOnDevice = { false }, recheck = recheck,
    )

    private fun files(vararg names: String) =
        MapFetcher(names.associate { "https://media.test/$it" to KernelKeepFetch.Read(ByteArray(24) { rank -> rank.toByte() }) })

    @Test
    fun `a message leaves without a sheet, once its files are read`() = runBlocking<Unit> {
        val gateway = Gateway()
        val fetcher = files("a.pdf", "b.pdf")
        val parts = KeepParts(gateway, appScope, pins = pinned(), fetcher = fetcher).ready()

        parts.coordinator.keep(source(message("a.pdf", "b.pdf")))

        parts.says("kept")
        assertThat(parts.keptAnnouncer.things).containsExactly(KernelKeptThing.MESSAGE)
        assertThat(gateway.committed).hasSize(1)
        assertThat(fetcher.reads.get()).isEqualTo(2)
        parts.rests()
        assertThat(parts.navigator.navigation.value).isNull()
    }

    @Test
    fun `a file that cannot be read stops the whole message`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, pins = pinned(), fetcher = files("a.pdf")).ready()

        parts.coordinator.keep(source(message("a.pdf", "b.pdf")))

        parts.says("unread:UNREADABLE")
        assertThat(gateway.started).isEmpty()
    }

    private val cut = KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE)

    @Test
    fun `a message a cut stopped offers a retry, which reads its gate and its files again`() = runBlocking<Unit> {
        val gateway = Gateway()
        val fetcher = SequenceFetcher(listOf(cut, cut, KernelKeepFetch.Read(ByteArray(24))))
        val parts = KeepParts(gateway, appScope, pins = pinned(), fetcher = fetcher).ready()
        var gates = 0
        parts.coordinator.keep(source(message("a.pdf")) { null.also { gates++ } })
        parts.says("unread:UNREACHABLE")
        assertThat(gates).isEqualTo(1)

        parts.keptAnnouncer.unreads.last().retry()
        parts.says("unread:UNREACHABLE", "unread:UNREACHABLE")
        parts.keptAnnouncer.unreads.last().retry()

        parts.says("unread:UNREACHABLE", "unread:UNREACHABLE", "kept")
        assertThat(gates).isAtLeast(3)
        assertThat(gateway.committed).hasSize(1)
    }

    @Test
    fun `the retry of a cut waits for its turn, and leaves once even when the message is asked again`() = runBlocking<Unit> {
        val gateway = Gateway()
        val fetcher = SequenceFetcher(listOf(cut, KernelKeepFetch.Read(ByteArray(24))))
        val parts = KeepParts(gateway, appScope, pins = pinned(), fetcher = fetcher).ready()
        parts.coordinator.keep(source(message("a.pdf")))
        parts.says("unread:UNREACHABLE")
        parts.rests()

        parts.coordinator.keep(source(message("a.pdf")))
        parts.says("unread:UNREACHABLE", "withdrawn", "kept")
        parts.keptAnnouncer.unreads.single().retry()
        delay(50)

        assertThat(gateway.committed).hasSize(1)
    }

    @Test
    fun `the account that changes takes the retry of a cut with it`() = runBlocking<Unit> {
        val gateway = Gateway()
        val fetcher = SequenceFetcher(listOf(cut, KernelKeepFetch.Read(ByteArray(24))))
        val parts = KeepParts(gateway, appScope, pins = pinned(), fetcher = fetcher).ready()
        parts.coordinator.keep(source(message("a.pdf")))
        parts.says("unread:UNREACHABLE")

        parts.account.state.value = "other"
        parts.keptAnnouncer.unreads.single().retry()
        delay(50)

        assertThat(fetcher.urls).hasSize(1)
        assertThat(gateway.started).isEmpty()
    }

    @Test
    fun `a message the gate refuses reads no file and says why`() = runBlocking<Unit> {
        val gateway = Gateway()
        val fetcher = files("a.pdf")
        val parts = KeepParts(gateway, appScope, pins = pinned(), fetcher = fetcher).ready()

        parts.coordinator.keep(source(message("a.pdf")) { KernelKeptRefusal.PROTECTED })

        parts.says("refused:PROTECTED")
        assertThat(fetcher.reads.get()).isEqualTo(0)
        assertThat(gateway.started).isEmpty()
    }

    @Test
    fun `a message deleted while it leaves is never committed`() = runBlocking<Unit> {
        val gateway = Gateway().apply { hold = CompletableDeferred() }
        var isGone = false
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()

        parts.coordinator.keep(source { KernelKeptRefusal.GONE.takeIf { isGone } })
        until { gateway.started.isNotEmpty() }
        isGone = true
        gateway.hold?.complete(Unit)

        parts.says("refused:GONE")
        assertThat(gateway.committed).isEmpty()
    }

    @Test
    fun `a message asked again while another is being read keeps the retry it already offers`() = runBlocking<Unit> {
        val gateway = Gateway().apply { startFailure = IOException("coupure") }
        val fetcher = GatedFetcher(KernelKeepFetch.Read(ByteArray(24)))
        val parts = KeepParts(gateway, appScope, pins = pinned(), fetcher = fetcher).ready()
        parts.coordinator.keep(source())
        parts.says("stopped")
        parts.rests()
        parts.coordinator.keep(source(message("b.pdf").copy(id = POST)))
        until { fetcher.reads.get() == 1 }

        parts.coordinator.keep(source())
        gateway.startFailure = null
        parts.keptAnnouncer.stops.single().retry()

        parts.says("stopped", "kept")
        assertThat(gateway.committed).hasSize(1)
    }

    @Test
    fun `an older gateway keeps no message`() = runBlocking<Unit> {
        val gateway = Gateway().apply { servesFolders = false }
        val parts = KeepParts(gateway, appScope, pins = pinned())
        withTimeout(5_000) { parts.coordinator.isAvailable.first { it } }

        parts.coordinator.keep(source())
        delay(50)

        assertThat(gateway.started).isEmpty()
        assertThat(parts.keptAnnouncer.said).isEmpty()
    }

    @Test
    fun `the sheet asks the code for the message it shows`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, fetcher = files("a.pdf")).ready()

        parts.coordinator.keep(source(message("a.pdf")))
        until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }
        val subject = parts.viewModel().subject.value as KernelKeptSubject.Message
        assertThat(subject.author).isEqualTo("Awa")
        assertThat(subject.excerpt).isEqualTo("Un matin")
        assertThat(subject.shape).isEqualTo(KernelKeptShape.File)
        assertThat(gateway.started).isEmpty()
    }

    private val poll = PollResults(
        pollId = "p1", messageId = MESSAGE, conversationId = "c1", question = "Quand ?", multipleChoice = false, anonymous = false, totalVoters = 3,
        options = listOf(PollOptionResult("o1", "Lundi", 2), PollOptionResult("o2", "Mardi", 1)), myOptionIds = listOf("o2"),
    )

    /** Un sondage que l'écran n'a pas encore : [answers] dit ce que chaque lecture rend. */
    private class PollAnswers(vararg answers: PollReading) {
        private val left = answers.toMutableList()
        val asked = AtomicInteger(0)
        val read: suspend () -> PollReading = { left.removeAt(0).also { asked.incrementAndGet() } }
    }

    private fun pollSource(answers: PollAnswers, known: PollResults? = null, recheck: suspend () -> KernelKeptRefusal? = { null }) = KernelKeptSource(
        message = message().copy(content = "Quand ?", messageType = "poll"), authorName = "Awa", poll = known, readPoll = answers.read,
        resolve = { it }, isOnDevice = { false }, recheck = recheck,
    )

    private suspend fun keptPoll(source: KernelKeptSource): KernelKeptPoll? = keptMessage(source).poll

    /** Garde [source] par la feuille, puis rend ce que sa copie montre. */
    private suspend fun keptMessage(
        source: KernelKeptSource,
        fetcher: KernelKeepFetching = MapFetcher(emptyMap()),
        thumbnails: KernelKeepThumbnails = KernelKeepThumbnails { _, _ -> null },
    ): KernelKeptMessage {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, fetcher = fetcher, thumbnails = thumbnails).ready()
        val vault = KernelVault(gateway, HostOpaque(), appScope)
        vault.refresh()
        vault.create(KEEP_CODE)
        parts.coordinator.keep(source)
        until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }
        vault.kept.keep(checkNotNull(parts.coordinator.take()?.parcel), "me")
        vault.kept.reload()
        return (vault.kept.open(vault.kept.state.value.entries.single()) as KernelKeptOpening.Opened).content.message
    }

    /** Ne sait faire que des visages : le portrait ne passe pas par la vignette d'une pièce. */
    private object Faces : KernelKeepThumbnails {
        override fun make(source: KernelPlainSource, mimeType: String): ByteArray? = null

        override fun portrait(source: KernelPlainSource, mimeType: String): ByteArray = "$mimeType ".encodeToByteArray() + source.read(0, source.size.toInt())
    }

    private fun signed(avatar: String?) = source(message().let { it.copy(sender = it.sender?.copy(avatar = avatar)) })

    /** #26550 : la copie montre le visage que l'écran montrait, sans jamais dire à Meeshy quel message se garde. */
    @Test
    fun `the author keeps the face the screen already showed, nothing is downloaded for it`() = runBlocking<Unit> {
        val face = "https://media.test/awa.jpg"
        val fetcher = MapFetcher(emptyMap(), shown = mapOf(face to byteArrayOf(-1, -40, -1, 7)))

        val kept = keptMessage(signed(face), fetcher, Faces)

        assertThat(kept.author.avatar?.bytes()).isEqualTo("image/jpeg ".encodeToByteArray() + byteArrayOf(-1, -40, -1, 7))
        assertThat(fetcher.reads.get()).isEqualTo(0)
    }

    @Test
    fun `a face this phone does not hold is left out, and the message is kept all the same`() = runBlocking<Unit> {
        val fetcher = MapFetcher(emptyMap())

        assertThat(keptMessage(signed("https://media.test/awa.jpg"), fetcher, Faces).author).isEqualTo(KernelKeptAuthor("Awa", userId = "u1"))
        assertThat(keptMessage(signed(null), fetcher, Faces).text?.content).isEqualTo("Un matin")
        assertThat(fetcher.reads.get()).isEqualTo(0)
    }

    /** #26612 : garder un sondage que l'écran n'a pas encore le lit d'abord, avec ses options et ses votes. */
    @Test
    fun `a poll the screen does not hold yet is read, then kept with its options and votes`() = runBlocking<Unit> {
        val answers = PollAnswers(PollReading.Served(poll))

        val kept = keptPoll(pollSource(answers))

        assertThat(kept).isEqualTo(
            KernelKeptPoll("Quand ?", listOf(KernelKeptPoll.Option("Lundi", 2, mine = false), KernelKeptPoll.Option("Mardi", 1, mine = true))),
        )
        assertThat(answers.asked.get()).isEqualTo(1)
    }

    @Test
    fun `a poll the screen shows is kept as shown, without asking for it`() = runBlocking<Unit> {
        val answers = PollAnswers()

        assertThat(keptPoll(pollSource(answers, known = poll))?.options).hasSize(2)
        assertThat(answers.asked.get()).isEqualTo(0)
    }

    @Test
    fun `a poll that does not come is said, never kept without its options, and the retry reads it again`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val answers = PollAnswers(PollReading.Offline, PollReading.Refused, PollReading.Served(poll))

        parts.coordinator.keep(pollSource(answers))
        parts.says("unread:UNREACHABLE")
        parts.keptAnnouncer.unreads.single().retry()
        parts.says("unread:UNREACHABLE", "pollUnavailable")
        assertThat(gateway.started).isEmpty()

        parts.keptAnnouncer.unreads.last().retry()
        parts.says("unread:UNREACHABLE", "pollUnavailable", "kept")
        assertThat(answers.asked.get()).isEqualTo(3)
        assertThat(gateway.committed).hasSize(1)
    }

    /** Une réponse sans option ne vaut pas une réponse, que l'écran la tienne ou que le serveur la rende. */
    @Test
    fun `a poll without options is read again, and said rather than kept that way`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val bare = poll.copy(options = emptyList())
        val answers = PollAnswers(PollReading.Served(bare), PollReading.Served(poll))

        parts.coordinator.keep(pollSource(answers, known = bare))
        parts.says("pollUnavailable")
        assertThat(gateway.started).isEmpty()

        parts.keptAnnouncer.unreads.single().retry()
        parts.says("pollUnavailable", "kept")
        assertThat(answers.asked.get()).isEqualTo(2)
        assertThat(gateway.committed).hasSize(1)
    }

    @Test
    fun `the poll of a message its gate refuses is never asked`() = runBlocking<Unit> {
        val parts = KeepParts(Gateway(), appScope, pins = pinned()).ready()
        val answers = PollAnswers()

        parts.coordinator.keep(pollSource(answers) { KernelKeptRefusal.GONE })

        parts.says("refused:GONE")
        assertThat(answers.asked.get()).isEqualTo(0)
    }

    private companion object {
        const val MESSAGE = "665f1c2a9b8e7d6c5b4a3f22"
        const val VAULT = "0123456789abcdef01234567"
        const val POST = "665f1c2a9b8e7d6c5b4a3f21"
    }
}
