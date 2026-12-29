package me.meeshy.app.share

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import android.content.Context
import android.content.Intent
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import javax.inject.Inject
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import me.meeshy.app.chat.IncomingSharePiece
import me.meeshy.app.composer.inbound.InboundShareIntake
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.ClientIdFormat
import me.meeshy.sdk.model.guest.GuestAttachmentAllowance
import me.meeshy.sdk.session.AnonymousSessionStore
import me.meeshy.sdk.model.share.ShareLimits
import me.meeshy.sdk.model.share.ShareStagingBudget
import me.meeshy.sdk.model.share.ShareStagingError
import me.meeshy.sdk.model.share.ShareStagingPolicy

/**
 * **Le sujet « fichiers entrants » de l'activité de partage** (iOS : `ShareViewController.viewDidLoad` + `ShareItemLoader`).
 * L'intent est lu ([ShareIntakeReader]) et la feuille se montre aussitôt, une tuile par flux admis (#26812). Chaque flux
 * est copié EN FLUX dans le cache d'entrée des médias ([ShareMediaStaging], [MediaIntake.directory]), [PARALLEL_COPIES] à
 * la fois, et sa copie rejoint sa tuile dès qu'elle est prête. Une pièce en échec s'en va et le dit, les autres continuent.
 *
 * La copie part avant tout geste : elle est donc bornée (une pièce, toutes les copies vivantes —
 * [ShareStagingPolicy]) et ne survit pas au partage. **Sans session, rien n'est copié** : Android n'a pas de reprise
 * après connexion, et la feuille dit de partager à nouveau. Une fois l'envoi tenté, la feuille libère les copies dès
 * le dernier envoi mis en file ([MediaIntake.release]) ; sans envoi, elles partent quand le partage se ferme
 * ([onCleared]) ; un processus tué les laisse au balayage du lancement suivant ([ShareStagingSweepInitializer]), et la
 * déconnexion vide le dossier.
 */
@HiltViewModel
class ShareIntakeViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val inboundIntake: InboundShareIntake,
    private val auth: AuthRepository,
    private val guestSessions: AnonymousSessionStore,
) : ViewModel() {
    private val _state = MutableStateFlow<ShareIntakeUiState>(ShareIntakeUiState.Preparing)
    val state: StateFlow<ShareIntakeUiState> = _state.asStateFlow()

    private val directory: File get() = MediaIntake.directory(context.cacheDir)
    private val sweeper = ShareStagingSweeper({ directory }, ShareStagingRegistry::isOpen)

    private var shareId: String? = null

    @Volatile
    private var sendAttempted = false

    /** La garde du Kernel tient le partage (#26192). Le processus mort l'oublie avec elle : la feuille se remontre. */
    var keptInKernel by mutableStateOf(false)

    /** La part copiée de chaque pièce, par rang. */
    private var copied: List<MutableStateFlow<Float?>> = emptyList()

    /** Idempotent : une rotation ou un nouvel appel de `onCreate` ne relance pas la copie. */
    fun prepare(intent: Intent?) {
        if (shareId != null) return
        val id = ClientIdFormat.newCid().also { shareId = it }
        val signedIn = auth.isAuthenticated
        if (signedIn) ShareStagingRegistry.open(id)
        viewModelScope.launch {
            val batch = withContext(Dispatchers.IO) { ShareIntakeReader(inboundIntake::admitsSource).read(intent) }
            _state.value = received(batch, signedIn)
            if (!signedIn || batch.isEmpty) return@launch
            withContext(Dispatchers.IO) {
                launch { typePieces(batch) }
                copyAll(batch, id)
            }
        }
    }

    /** La feuille ne montre plus que [keys] : la copie d'une pièce retirée s'arrête, et une copie déjà faite s'efface. */
    fun keepOnly(keys: Set<String>) {
        val before = _state.getAndUpdate { state -> (state as? ShareIntakeUiState.Ready)?.keeping(keys) ?: state }
        if (sendAttempted) return
        (before as? ShareIntakeUiState.Ready)?.pieces.orEmpty().filterNot { it.key in keys }.mapNotNull { it.file }.forEach(MediaIntake::release)
    }

    /** Un envoi a été tenté depuis la feuille : c'est elle qui libère les copies, une fois le dernier envoi mis en file. */
    fun onSendAttempted() {
        sendAttempted = true
    }

    /**
     * Le partage se ferme (retour, Annuler, activité détruite) : sans envoi tenté, ses copies partent. Après un envoi tenté,
     * la feuille les lit encore jusqu'au dernier envoi mis en file puis les libère : le partage reste alors « ouvert » pour
     * que le balayage d'un partage suivant ne les lui retire pas sous les pieds.
     */
    override fun onCleared() {
        val id = shareId ?: return
        if (sendAttempted) return
        ShareStagingRegistry.close(id)
        sweeper.discard(id)
    }

    /** Une tuile par flux admis, dès l'intent lu. Sans session, seul le texte compte : aucun flux n'est ouvert. */
    private fun received(batch: ShareIntakeBatch, signedIn: Boolean): ShareIntakeUiState {
        if (batch.isEmpty) return ShareIntakeUiState.Empty
        if (!signedIn) return ShareIntakeUiState.Ready(batch.text, signedIn = false)
        copied = batch.admitted.map { MutableStateFlow<Float?>(null) }
        return ShareIntakeUiState.Ready(
            text = batch.text,
            signedIn = true,
            pieces = batch.admitted.mapIndexed { rank, uri -> IncomingSharePiece(rank, uri, batch.declaredMime.orEmpty(), copied[rank]) },
            dropped = dropped(batch.refused, batch.overflow),
        )
    }

    /** Un partage mêlé annonce un type générique : le vrai type de chaque pièce donne sa vignette sans attendre sa copie. */
    private fun typePieces(batch: ShareIntakeBatch) {
        val mimes = batch.admitted.mapIndexed { rank, uri -> rank to ShareMediaStaging.mimeOf(context.contentResolver, uri, batch.declaredMime) }.toMap()
        change { it.typed(mimes) }
    }

    private suspend fun copyAll(batch: ShareIntakeBatch, id: String) = ShareStagingRegistry.copying.withLock {
        sweeper.sweep()
        val room = (ShareStagingPolicy.MAX_STAGED_BYTES - sweeper.bytesHeldByOthers(id)).coerceAtLeast(0L)
        val round = CopyRound(id, batch, ShareStagingBudget(maxBytes = room), guestAllowance())
        val slots = Semaphore(PARALLEL_COPIES)
        try {
            coroutineScope {
                batch.admitted.indices.forEach { rank -> launch { slots.withPermit { copyPiece(rank, round) } } }
            }
        } catch (closed: CancellationException) {
            if (!sendAttempted) sweeper.discard(id)
            throw closed
        }
    }

    private class CopyRound(
        val shareId: String,
        val batch: ShareIntakeBatch,
        val budget: ShareStagingBudget,
        val allowance: GuestAttachmentAllowance?,
    )

    private suspend fun copyPiece(rank: Int, round: CopyRound) {
        val coroutine = currentCoroutineContext()
        val staging = ShareMediaStaging(
            resolver = context.contentResolver,
            directory = directory,
            budget = round.budget,
            ensureActive = {
                coroutine.ensureActive()
                if (!isShown(rank)) throw CancellationException("pièce retirée")
            },
        )
        val result = staging.stage(round.batch.admitted[rank], round.shareId, rank, round.batch.declaredMime) { part -> copied[rank].value = part }
        val media = result.outcome.getOrNull()
        if (media == null) {
            result.error?.let { error -> change { it.failed(rank, error) } }
            return
        }
        val file = File(directory, media.relPath.substringAfterLast('/'))
        val item = MediaUploadItem.onDisk(file, media.uploadFileName, media.mime)
        val refusal = GuestShareScreening.screen(listOf(item), round.allowance).refusals.firstOrNull()
        if (refusal != null) {
            file.delete()
            change { it.refused(rank, refusal, round.allowance?.kinds.orEmpty()) }
            return
        }
        change { it.landed(rank, item, SharedMediaPiece.of(listOf(item), listOf(result), round.batch.admitted)) }
        if (!isShown(rank)) file.delete()
    }

    private fun isShown(rank: Int): Boolean = (_state.value as? ShareIntakeUiState.Ready)?.shows(rank) == true

    private fun change(transform: (ShareIntakeUiState.Ready) -> ShareIntakeUiState.Ready) =
        _state.update { state -> (state as? ShareIntakeUiState.Ready)?.let(transform) ?: state }

    /** Une session d'invité sans compte joint selon SON lien ; un contexte illisible ferme toutes les familles (fail-closed). */
    private suspend fun guestAllowance(): GuestAttachmentAllowance? {
        if (auth.hasAccountSession) return null
        val context = runCatching { guestSessions.load() }.getOrNull()
        return context?.attachmentAllowance ?: GuestAttachmentAllowance.CLOSED
    }

    private fun dropped(refused: Int, overflow: Int): List<ShareStagingError> =
        List(refused) { ShareStagingError.RefusedSource } +
            List(overflow) { ShareStagingError.FileCountExceeded(ShareLimits.MAX_FILES + it + 1, ShareLimits.MAX_FILES) }

    private companion object {
        const val PARALLEL_COPIES = 3
    }
}
