package me.meeshy.app.feed

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.ui.component.composer.ComposerPickedMedia

/**
 * **L'ENTRÉE DES PIÈCES D'UN COMMENTAIRE** (#12972, #26812) : une pièce choisie paraît au bandeau dans l'image du choix,
 * se copie ([PARALLEL_COPIES] à la fois), puis se téléverse. Une pièce illisible quitte le bandeau et le dit ([onUnusable]) ;
 * les autres suivent leur chemin. Une pièce retirée pendant sa copie ne revient pas.
 */
internal class CommentPieceIntake(
    private val scope: CoroutineScope,
    private val uploader: CommentMediaUploader?,
    private val onUnusable: () -> Unit,
) {
    private val _tray = MutableStateFlow(CommentAttachmentTray())
    val tray: StateFlow<CommentAttachmentTray> = _tray.asStateFlow()

    private val _refusals = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    /** Une pièce n'est pas entrée (pas un média, ou plafond atteint) : l'écran avertit par l'haptique. */
    val refusals: SharedFlow<Unit> = _refusals.asSharedFlow()

    private val turns = Semaphore(PARALLEL_COPIES)
    private var sequence = 0

    fun pick(picked: List<ComposerPickedMedia>) {
        val room = (CommentAttachmentTray.MAX_PIECES - _tray.value.pieces.size).coerceAtLeast(0)
        val refused = picked.drop(room).onEach { it.discard() }
        if (refused.isNotEmpty()) refuse()
        picked.take(room).forEach { media ->
            val id = "piece-${sequence++}"
            _tray.update { it.arriving(id, media.address, media.described) }
            scope.launch { arrive(id, media) }
        }
    }

    /**
     * La pièce retouchée (#12735) remplace l'autre à sa place, et se téléverse de nouveau ; son original et sa recette
     * ([retouch], #14844) restent pour la rouvrir. Seuls les fichiers que la nouvelle pièce ne tient plus quittent le disque.
     */
    fun replace(id: String, item: MediaUploadItem, retouch: CommentPieceRetouch?) {
        val replaced = _tray.value.piece(id) ?: return
        _tray.update { it.replacing(id, item, retouch) }
        val kept = listOfNotNull(item, retouch?.original)
        replaced.owned.filter { owned -> kept.none { it === owned } }.forEach(MediaIntake::release)
        upload(id, item)
    }

    fun remove(id: String) {
        _tray.value.piece(id)?.owned?.forEach(MediaIntake::release)
        _tray.update { it.removing(id) }
    }

    /** Le bandeau se vide (envoi, modification, écran quitté) et rend ses fichiers. */
    fun clear() {
        val left = _tray.value.pieces
        _tray.value = CommentAttachmentTray()
        left.flatMap { it.owned }.forEach(MediaIntake::release)
    }

    private suspend fun arrive(id: String, media: ComposerPickedMedia) {
        attempted { media.describe() }?.let { said -> _tray.update { it.described(id, said) } }
        val item = turns.withPermit {
            if (_tray.value.piece(id) == null) return media.discard()
            attempted { media.read() }
        }
        if (_tray.value.piece(id) == null) {
            item?.let(MediaIntake::release)
            return
        }
        if (item == null) return lose(id)
        if (!CommentAttachmentTray.admits(item)) {
            MediaIntake.release(item)
            _tray.update { it.removing(id) }
            return refuse()
        }
        _tray.update { it.landed(id, item) }
        upload(id, item)
    }

    /** Une réponse ne s'applique qu'à la pièce qu'elle téléversait : une pièce retouchée ou retirée entre-temps l'ignore. */
    private fun upload(id: String, item: MediaUploadItem) {
        scope.launch {
            val media = uploader.firstUploaded(item)
            _tray.update { tray ->
                when {
                    tray.piece(id)?.item !== item -> tray
                    media != null -> tray.uploaded(id, media)
                    else -> tray.failed(id).also { MediaIntake.release(item) }
                }
            }
            if (media == null) onUnusable()
        }
    }

    private fun lose(id: String) {
        _tray.update { it.failed(id) }
        onUnusable()
    }

    private fun refuse() {
        _refusals.tryEmit(Unit)
        onUnusable()
    }

    private suspend fun <T : Any> attempted(work: suspend () -> T?): T? = try {
        work()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    private companion object {
        const val PARALLEL_COPIES = 3
    }
}
