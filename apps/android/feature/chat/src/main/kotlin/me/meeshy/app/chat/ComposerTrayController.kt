package me.meeshy.app.chat

import me.meeshy.sdk.media.MediaUploadItem
import android.content.Context
import android.net.Uri
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import java.util.UUID
import javax.inject.Inject
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.AttachmentIngesting
import me.meeshy.sdk.composer.AttachmentSourceInfo
import me.meeshy.sdk.composer.IngestedFile
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.MimeTypeResolver
import me.meeshy.sdk.model.media.UploadProvenance
import me.meeshy.sdk.model.media.withAudioKindFor
import me.meeshy.sdk.model.composer.ComposerAttachmentLimits
import me.meeshy.sdk.model.composer.HeldContent
import me.meeshy.sdk.model.composer.PendingAttachment
import me.meeshy.sdk.model.composer.PendingAttachmentPhase
import me.meeshy.sdk.model.composer.PendingAttachmentType
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.model.composer.PendingAttachmentsOutcome
import me.meeshy.sdk.model.composer.PendingAttachmentsReducer
import me.meeshy.sdk.model.composer.PendingAttachmentsReduction
import me.meeshy.sdk.model.composer.PendingAttachmentsState
import me.meeshy.sdk.model.guest.GuestAttachmentAllowance

/** Le plateau consommé par l'envoi : les pièces qui partent et leurs fichiers à supprimer ensuite. */
class StagedBatch(val items: List<PendingAttachment>, val filesToDelete: List<String>)

/**
 * Le plateau du composer : les pièces choisies (fichier, photo, caméra, vocal) y attendent,
 * préparées une à une, jusqu'au bouton Envoyer. Il tient son état dans son propre
 * `StateFlow` (donc par le ViewModel : il survit à la rotation et à la navigation) et ne
 * persiste rien au-delà. Port de `ConversationView+ComposerAttachments` côté iOS.
 */
class ComposerTrayController @Inject constructor(
    @ApplicationContext private val context: Context,
    private val ingestor: AttachmentIngesting,
    private val network: NetworkMonitor = InMemoryNetworkMonitor(),
) : ChatController {

    private val _state = MutableStateFlow(PendingAttachmentsState())

    /** Les pièces en attente, leur ordre et leur état de préparation. */
    val state: StateFlow<PendingAttachmentsState> = _state.asStateFlow()

    internal var idFactory: () -> String = { UUID.randomUUID().toString() }

    private val _notices = MutableSharedFlow<String>(extraBufferCapacity = NOTICE_BUFFER)

    /**
     * Ce que le plateau refuse ou ne peut importer, dit à l'écran au moment où ça arrive.
     * L'erreur d'écran ([ChatControllerHost.reportError]) ne se voit que sur un fil vide :
     * sans ce canal, une pièce refusée disparaîtrait sans un mot dans une conversation pleine.
     */
    val notices: SharedFlow<String> = _notices.asSharedFlow()

    private var host: ChatControllerHost? = null

    private val copies = Semaphore(PARALLEL_COPIES)

    override fun attach(host: ChatControllerHost) {
        this.host = host
    }

    override fun detach() {
        _state.value.items.filter { it.held != null }.forEach { remove(it.id) }
        host = null
    }

    /** Ajoute les URIs choisis (photothèque, fichiers, partage) : des pièces importées, dans l'ordre du choix. */
    fun stageUris(uris: List<Uri>) {
        val scope = host?.scope ?: return
        scope.launch { stageAll(uris, ContentOrigin.IMPORTED) }
    }

    /**
     * Ajoute des médias collés, posés avant leur copie (#26812). [announcedMimeType] est le type que le presse-papiers ou le
     * clavier annonce : il sert quand le fournisseur de l'adresse n'en dit aucun.
     */
    fun stagePasted(uris: List<Uri>, announcedMimeType: String?) {
        val scope = host?.scope ?: return
        scope.launch { stageAll(uris, ContentOrigin.PASTED, announcedMimeType) }
    }

    /**
     * Comme [stageUris], mais rend la main une fois les copies faites : la caméra supprime
     * son fichier de prise juste après. La copie vit dans la portée de l'écran, pas dans
     * celle de l'appelant : une rotation ne la laisse pas à moitié faite.
     */
    suspend fun stageUrisAndWait(uris: List<Uri>) {
        val scope = host?.scope ?: return
        scope.launch { stageAll(uris, ContentOrigin.CAPTURED) }.join()
    }

    /**
     * Ajoute un fichier enregistré par l'app (un vocal) : copié en arrière-plan, sans passer
     * par la mémoire ni par le fil principal, puis sa source est supprimée.
     */
    fun stageFile(file: File, declaredMimeType: String?, fileName: String? = null, provenance: UploadProvenance = UploadProvenance.NONE, sourceKey: String? = null) {
        val scope = host?.scope ?: run {
            file.delete()
            return
        }
        val name = fileName?.takeIf { it.isNotBlank() } ?: file.name
        val mime = MimeTypeResolver.resolve(declaredMimeType, name)
        val info = AttachmentSourceInfo(name, mime, 0L)
        scope.launch {
            try {
                admitSource(info, provenance, sourceKey, source = Uri.fromFile(file))?.let { placeholder -> prepareFrom(Uri.fromFile(file), placeholder, info) }
            } finally {
                ingestor.delete(listOf(file.path))
            }
        }
    }

    private suspend fun stageAll(uris: List<Uri>, origin: ContentOrigin, announcedMimeType: String? = null) = coroutineScope {
        for (uri in uris) {
            val info = (runCatching { ingestor.describe(uri) }.getOrNull() ?: UNKNOWN_SOURCE).orTyped(announcedMimeType)
            val placeholder = admitSource(info, UploadProvenance(origin), source = uri) ?: continue
            launch { copies.withPermit { prepareFrom(uri, placeholder, info) } }
        }
    }

    private fun AttachmentSourceInfo.orTyped(announced: String?): AttachmentSourceInfo =
        if (announced == null || mimeType != UNKNOWN_SOURCE.mimeType) this
        else copy(mimeType = MimeTypeResolver.resolve(announced, fileName.orEmpty()))

    /** Une source trop lourde est refusée avant sa copie, avec un message qui le dit. */
    private fun admitSource(
        info: AttachmentSourceInfo,
        provenance: UploadProvenance,
        sourceKey: String? = null,
        id: String? = null,
        held: HeldContent? = null,
        source: Uri? = null,
    ): PendingAttachment? {
        if (!ComposerAttachmentLimits.admitsUpload(info.sizeBytes)) {
            reportTooLarge(info.fileName)
            return null
        }
        if (refusedForGuest(info.fileName, info.sizeBytes)) return null
        val declared = provenance.withAudioKindFor(info.mimeType)
        return placeholderFor(info, id ?: idFactory())
            .let { it.copy(sourceUri = source?.toString().takeIf { _ -> it.type in PICTURED }) }
            .copy(held = held, progress = held?.let { 0f }, origin = declared.origin, audioKind = declared.audioKind, voicemailCallId = declared.declaredVoicemailCallId, sourceKey = sourceKey)
            .takeIf(::admit)
    }

    /**
     * La loi des familles d'un invité restreint (#13531, iOS `GuestAttachmentAllowance`) : toute entrée du composeur
     * passe par le plateau — fichier, galerie, caméra, collage, glisser-déposer, vocal —, donc elle s'applique ICI, une
     * fois, et la pièce refusée est nommée comme sur la feuille de l'invité. Un membre n'est jamais restreint.
     */
    private fun refusedForGuest(name: String?, byteCount: Long): Boolean {
        val allowance = host?.uiState?.value?.guestAttachmentAllowance ?: return false
        val refused = allowance.verdict(name.orEmpty(), byteCount) as? GuestAttachmentAllowance.Verdict.Refused ?: return false
        announce(GuestAttachmentCopy.refusal(context, displayName(name), refused.reason, allowance.kinds.orEmpty()))
        return true
    }

    private suspend fun prepareFrom(uri: Uri, placeholder: PendingAttachment, info: AttachmentSourceInfo) =
        prepare(placeholder, info.fileName) { ingestor.ingest(uri, placeholder.id, info) { progressed(placeholder.id, it) } }

    /** Ajoute un contenu déjà en mémoire (vocal enregistré, photo de la caméra). */
    fun stageBytes(bytes: ByteArray, fileName: String?, declaredMimeType: String?) {
        val scope = host?.scope ?: return
        if (bytes.isEmpty()) return
        val mime = MimeTypeResolver.resolve(declaredMimeType, fileName.orEmpty())
        if (refusedForGuest(fileName, bytes.size.toLong())) return
        val placeholder = placeholderFor(AttachmentSourceInfo(fileName, mime, bytes.size.toLong()))
        scope.launch {
            if (!admit(placeholder)) return@launch
            prepare(placeholder, fileName) { ingestor.ingestBytes(bytes, placeholder.id, fileName, mime) }
        }
    }

    /**
     * Annonce une pièce dont le contenu arrive en mémoire (#24444) : elle occupe sa place tout de suite et retient l'envoi.
     * Elle n'a jamais de fichier de travail ; quitter la conversation, la retirer ou l'envoyer efface ses octets.
     */
    fun beginHeld(id: String, fileName: String, declaredMimeType: String, thumbnail: ByteArray?) {
        if (host == null) return
        val info = AttachmentSourceInfo(fileName, MimeTypeResolver.resolve(declaredMimeType, fileName), 0L)
        admitSource(info, UploadProvenance(ContentOrigin.IMPORTED), id = id, held = HeldContent(thumbnail))
    }

    /** La part arrivée de la pièce [id] : l'anneau ne bouge qu'au pourcentage entier, et n'en revient jamais en arrière (#23875). */
    fun progressed(id: String, fraction: Float) {
        val percent = (fraction.coerceIn(0f, 1f) * WHOLE).toInt()
        val item = _state.value.items.firstOrNull { it.id == id } ?: return
        if (item.isReady || percent <= ((item.progress ?: -1f) * WHOLE).roundToInt()) return
        reduce { state -> PendingAttachmentsReducer.update(state, id) { if (it.isReady) it else it.copy(progress = percent / WHOLE) } }
    }

    /** Le contenu de la pièce [id] est là. Une pièce retirée entre-temps n'entre plus, et [bytes] s'efface. */
    fun completeHeld(id: String, bytes: ByteArray) {
        val item = _state.value.items.firstOrNull { it.id == id }
        val held = item?.held ?: return bytes.fill(0)
        if (!held.fill(bytes)) return
        if (!ComposerAttachmentLimits.admitsUpload(bytes.size.toLong())) {
            remove(id)
            return reportTooLarge(item.fileName)
        }
        reduce { state -> PendingAttachmentsReducer.update(state, id) { it.copy(sizeBytes = bytes.size.toLong(), progress = null, phase = PendingAttachmentPhase.Ready) } }
    }

    /** Retire une pièce : son fichier et sa vignette partent, et elle ne revient jamais. */
    fun remove(id: String) {
        reduce { PendingAttachmentsReducer.remove(it, id) }
    }

    /** Remplace la pièce [id] par une version retouchée, à la même position. */
    fun replace(id: String, bytes: ByteArray, fileName: String?, declaredMimeType: String?) {
        val scope = host?.scope ?: return
        if (_state.value.items.none { it.id == id && it.held == null }) return
        val mime = MimeTypeResolver.resolve(declaredMimeType, fileName.orEmpty())
        scope.launch {
            val file = runCatching { ingestor.ingestBytes(bytes, "$id-${idFactory()}", fileName, mime) }.getOrNull()
                ?: return@launch
            val replacement = readyFrom(
                placeholderFor(AttachmentSourceInfo(fileName, mime, file.sizeBytes)).keepingProvenanceOf(id),
                file,
            )
            val reduction = reduce { PendingAttachmentsReducer.replace(it, id, replacement) }
            if (!reduction.applied) deleteFiles(replacement.ownedPaths)
        }
    }

    /**
     * Une vidéo retouchée (#12735) remplace sa pièce à sa place : le fichier rendu est copié sans passer
     * par la mémoire, puis supprimé. Une pièce partie entre-temps ne revient pas, et le rendu s'efface.
     */
    fun replaceFile(id: String, file: File, declaredMimeType: String?) {
        val scope = host?.scope
        if (scope == null || _state.value.items.none { it.id == id && it.held == null }) {
            file.delete()
            return
        }
        val info = AttachmentSourceInfo(file.name, MimeTypeResolver.resolve(declaredMimeType, file.name), file.length())
        scope.launch {
            try {
                val copied = runCatching { ingestor.ingest(Uri.fromFile(file), "$id-${idFactory()}", info) }.getOrNull() ?: return@launch
                if (!ComposerAttachmentLimits.admitsUpload(copied.sizeBytes)) {
                    deleteFiles(listOfNotNull(copied.localPath, copied.thumbnail?.thumbnailPath))
                    return@launch reportTooLarge(info.fileName)
                }
                val replacement = readyFrom(placeholderFor(info).keepingProvenanceOf(id), copied)
                val reduction = reduce { PendingAttachmentsReducer.replace(it, id, replacement) }
                if (!reduction.applied) deleteFiles(replacement.ownedPaths)
            } finally {
                ingestor.delete(listOf(file.path))
            }
        }
    }

    /**
     * L'envoi consomme le plateau : `null` s'il est vide ou si une pièce se prépare encore
     * (le bouton Envoyer attend), sinon toutes les pièces prêtes, en un seul lot.
     */
    fun takeForSend(): StagedBatch? {
        while (true) {
            val current = _state.value
            if (current.isEmpty || current.hasPreparing) return null
            val consumed = PendingAttachmentsReducer.consume(current)
            val (cleared, purge) = PendingAttachmentsReducer.drainPurge(consumed)
            if (_state.compareAndSet(current, cleared)) return StagedBatch(current.items, purge)
        }
    }

    suspend fun readBytes(item: PendingAttachment): ByteArray? = item.localPath?.let { ingestor.readBytes(it) }

    /**
     * Le fichier de travail d'une pièce prête, tel qu'il part à la file d'envoi (jamais relu en mémoire) ; `null` s'il a
     * disparu. Une pièce tenue en mémoire part de là, marquée : la file la scelle, et aucune copie en clair ne la suit (#24584).
     */
    suspend fun uploadItem(item: PendingAttachment, fileName: String, mimeType: String): MediaUploadItem? {
        item.held?.let { held -> return held.bytes?.let { MediaUploadItem(it, fileName, mimeType, memoryOnly = true) } }
        return item.localPath?.let { ingestor.uploadItem(it, fileName, mimeType) }
    }

    /** Supprime les fichiers de travail d'un lot une fois ses octets remis à la file d'envoi. */
    fun release(batch: StagedBatch) {
        deleteFiles(batch.filesToDelete)
        wipeHeld(batch)
    }

    /**
     * Une pièce du Kernel ne part qu'avec du réseau (#24444, iOS `kernel.piece.onlineOnly`) : hors ligne, l'envoi est refusé
     * en le disant et le plateau ne bouge pas. `true` = rien ne s'y oppose.
     */
    fun heldMayLeave(): Boolean {
        if (network.isOnline.value || !_state.value.holdsInMemory) return true
        announce(context.getString(R.string.kernel_piece_onlineOnly))
        return false
    }

    /** Efface ce qu'un lot tient en mémoire ; un envoi manqué n'en garde rien non plus. */
    fun wipeHeld(batch: StagedBatch) = batch.items.forEach { it.held?.wipe() }

    private suspend fun prepare(placeholder: PendingAttachment, name: String?, ingest: suspend () -> IngestedFile?) {
        val file = try {
            ingest()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
        if (file == null) {
            reduce { PendingAttachmentsReducer.remove(it, placeholder.id) }
            announce(context.getString(R.string.chat_tray_import_failed, displayName(name)))
            return
        }
        if (!ComposerAttachmentLimits.admitsUpload(file.sizeBytes)) {
            reduce { PendingAttachmentsReducer.remove(it, placeholder.id) }
            deleteFiles(listOfNotNull(file.localPath, file.thumbnail?.thumbnailPath))
            return reportTooLarge(name)
        }
        if (refusedForGuest(name, file.sizeBytes)) {
            reduce { PendingAttachmentsReducer.remove(it, placeholder.id) }
            return deleteFiles(listOfNotNull(file.localPath, file.thumbnail?.thumbnailPath))
        }
        val reduction = reduce { PendingAttachmentsReducer.update(it, placeholder.id) { item -> readyFrom(item, file) } }
        if (!reduction.applied) {
            deleteFiles(listOfNotNull(file.localPath, file.thumbnail?.thumbnailPath))
        }
    }

    private fun announce(message: String) {
        host?.reportError(message)
        _notices.tryEmit(message)
    }

    private fun reportTooLarge(name: String?) {
        announce(
            context.getString(R.string.chat_tray_too_large, displayName(name), ComposerAttachmentLimits.MAX_UPLOAD_MEGABYTES),
        )
    }

    private fun admit(placeholder: PendingAttachment): Boolean {
        val reduction = reduce { PendingAttachmentsReducer.add(it, placeholder) }
        if (reduction.outcome == PendingAttachmentsOutcome.CAP_REACHED) {
            announce(context.getString(R.string.chat_tray_cap_reached))
        }
        return reduction.applied
    }

    private fun placeholderFor(info: AttachmentSourceInfo, id: String = idFactory()) = PendingAttachment(
        id = id,
        type = PendingAttachmentType.forMime(info.mimeType),
        fileName = info.fileName,
        mimeType = info.mimeType,
        sizeBytes = info.sizeBytes,
        phase = PendingAttachmentPhase.Preparing,
    )

    /** Une retouche remplace la pièce sans changer comment elle est née. */
    private fun PendingAttachment.keepingProvenanceOf(id: String): PendingAttachment {
        val original = _state.value.items.firstOrNull { it.id == id }
        return copy(
            id = id,
            origin = original?.origin,
            audioKind = original?.audioKind,
            voicemailCallId = original?.voicemailCallId,
            capturedInApp = original?.capturedInApp == true,
            sourceKey = original?.sourceKey,
        )
    }

    private fun readyFrom(item: PendingAttachment, file: IngestedFile): PendingAttachment {
        val thumb = file.thumbnail
        return item.copy(
            localPath = file.localPath,
            sizeBytes = file.sizeBytes,
            thumbnailPath = thumb?.thumbnailPath,
            width = thumb?.width,
            height = thumb?.height,
            durationMs = thumb?.durationMs,
            thumbnailColorHex = thumb?.colorHex,
            phase = PendingAttachmentPhase.Ready,
        )
    }

    private fun displayName(name: String?): String =
        name?.takeIf { it.isNotBlank() } ?: context.getString(R.string.composer_drop_unnamedItem)

    private fun reduce(block: (PendingAttachmentsState) -> PendingAttachmentsReduction): PendingAttachmentsReduction {
        while (true) {
            val current = _state.value
            val reduction = block(current)
            val (drained, purge) = PendingAttachmentsReducer.drainPurge(reduction.state)
            if (_state.compareAndSet(current, drained)) {
                if (purge.isNotEmpty()) deleteFiles(purge)
                current.items.mapNotNull { it.held }.filterNot { gone -> drained.items.any { it.held === gone } }.forEach(HeldContent::wipe)
                return reduction
            }
        }
    }

    private fun deleteFiles(paths: List<String>) {
        host?.scope?.launch { ingestor.delete(paths) }
    }

    private companion object {
        const val NOTICE_BUFFER = 8
        const val WHOLE = 100f
        const val PARALLEL_COPIES = 3
        /** Ce dont la source se montre avant la copie ; un son et un document n'ont que leur glyphe. */
        val PICTURED = setOf(PendingAttachmentType.IMAGE, PendingAttachmentType.VIDEO)
        val UNKNOWN_SOURCE = AttachmentSourceInfo(fileName = null, mimeType = "application/octet-stream", sizeBytes = 0L)
    }
}
