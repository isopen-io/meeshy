package me.meeshy.sdk.media

import dagger.Binds
import dagger.Lazy
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.lifecycle.AppLifecycleHook
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.outbox.MutationSenderRegistry
import me.meeshy.sdk.outbox.OutboxDependencyKey
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.outbox.OutboxState
import me.meeshy.sdk.outbox.kindEnum
import me.meeshy.sdk.outbox.stateEnum
import timber.log.Timber

/** Cette ligne de téléversement porte-t-elle une pièce sortie du Kernel ? */
public fun interface HeldUploads {
    public suspend fun holds(upload: OutboxEntity): Boolean
}

/**
 * La file garde une pièce ordinaire jusqu'au retour du réseau ; une pièce du Kernel, jamais (#26549). Hors réseau le drainer
 * ne passe pas : c'est ici que son envoi échoue, avec le message qui l'attend, dès que la coupure est constatée. [settle] est
 * le dénouement ordinaire d'une ligne en échec : la bulle le dit et propose de recommencer.
 */
public class HeldUploadGuard(
    private val outbox: OutboxRepository,
    private val held: HeldUploads,
    private val settle: suspend (OutboxEntity) -> Unit,
) {
    /** Veille tant que l'appelant vit. Un message mis en file après l'échec de sa pièce échoue à son tour. */
    public suspend fun watch(isOnline: StateFlow<Boolean>) {
        combine(isOnline, outbox.observeAll()) { online, rows -> if (online) emptyList() else rows }
            .collect { rows -> if (!isOnline.value) cutOrLog(rows) }
    }

    /**
     * Au démarrage : ce qu'un processus fini gardait pour « Réessayer » s'efface, et la bulle propose alors de choisir la
     * pièce de nouveau ([MediaLoss]).
     */
    public suspend fun forgetKept() {
        val rows = outbox.observeAll().first()
        val kept = rows.filter { it.isUpload && KernelPieceRetry.keepsBytes(it.lastError) }
        val waiting = behind(kept, rows).filter { it.stateEnum == OutboxState.EXHAUSTED && KernelPieceRetry.keepsBytes(it.lastError) }
        (kept + waiting).forEach { fail(it.cmid, MediaLoss.REASON) }
    }

    /** Un échec d'écriture ne doit ni arrêter la veille, ni l'app. */
    private suspend fun cutOrLog(rows: List<OutboxEntity>) = try {
        cut(rows)
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        Timber.w(failure, "A send cut by the network was not settled")
    }

    private suspend fun cut(rows: List<OutboxEntity>) {
        val uploads = rows.filter { it.isUpload }.filter { KernelPieceRetry.keepsBytes(it.lastError) || (it.canLeave && held.holds(it)) }
        (uploads + behind(uploads, rows)).filter { it.canLeave }.forEach { row ->
            if (outbox.stateOf(row.cmid) !in GONE) fail(row.cmid, MediaOnlineOnly.REASON)
        }
    }

    private suspend fun fail(cmid: String, reason: String) {
        outbox.markExhausted(cmid, reason)
        outbox.row(cmid)?.let { settle(it) }
    }

    private fun behind(uploads: List<OutboxEntity>, rows: List<OutboxEntity>): List<OutboxEntity> {
        val cmids = uploads.map { it.cmid }.toSet()
        return rows.filter { row -> OutboxDependencyKey.decode(row.dependsOn).any(cmids::contains) }
    }

    private val OutboxEntity.isUpload: Boolean get() = kindEnum == OutboxKind.UPLOAD_MEDIA

    private val OutboxEntity.canLeave: Boolean get() = stateEnum != OutboxState.EXHAUSTED

    private companion object {
        val GONE = setOf(null, OutboxState.EXHAUSTED)
    }
}

/** Branche la garde sur la vie du processus. Le registre des envois n'est construit qu'au premier échec. */
@Singleton
public class HeldUploadGuardHook @Inject constructor(
    private val network: NetworkMonitor,
    outbox: OutboxRepository,
    blobs: MediaBlobStore,
    registry: Lazy<MutationSenderRegistry>,
) : AppLifecycleHook {
    private val scope = CoroutineScope(
        SupervisorJob() + Dispatchers.IO + CoroutineExceptionHandler { _, failure -> Timber.w(failure, "The send guard stopped") },
    )
    private var watching: Job? = null

    private val guard = HeldUploadGuard(
        outbox = outbox,
        held = { blobs.isFromKernel(it.cmid, it.ownerId) },
        settle = { registry.get().onExhausted(it) },
    )

    override suspend fun onAppCreate() {
        if (watching != null) return
        try {
            guard.forgetKept()
        } finally {
            watching = scope.launch { guard.watch(network.isOnline) }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class HeldUploadGuardModule {
    @Binds
    @IntoSet
    abstract fun heldUploadGuardHook(impl: HeldUploadGuardHook): AppLifecycleHook
}
