package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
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
import me.meeshy.core.kernel.deposit.KernelDepositBox
import me.meeshy.core.kernel.deposit.KernelDepositKeyScope
import me.meeshy.core.kernel.deposit.KernelDepositPin
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.kept.KernelKeptLink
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
import me.meeshy.core.kernel.vault.KernelKeptSummary
import me.meeshy.core.kernel.vault.KernelStateEvent
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.sdk.model.KernelLinkMark
import org.junit.After
import org.junit.Test

/** « Ajouter au Kernel » sur une publication ou une communauté (#26059) : son lien part sans feuille, ou le code se demande. */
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

        override suspend fun unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?): KernelSessionGrant =
            inner.unlockFinish(loginId, finishLoginRequest, session, position).copy(folders = listOfNotNull(wrapped?.let { KernelSessionGrant.FolderKey(KernelKept.FOLDER, it) }))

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
        assertThat(parcel.mark).isEqualTo(post)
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
        assertThat(sheet.link.value).isEqualTo(post)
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

    private companion object {
        const val VAULT = "0123456789abcdef01234567"
        const val POST = "665f1c2a9b8e7d6c5b4a3f21"
    }
}
