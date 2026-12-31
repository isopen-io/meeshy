package me.meeshy.app.chat

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update as updateFlow
import kotlinx.coroutines.launch
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.isAudio
import me.meeshy.sdk.model.MimeTypeResolver
import me.meeshy.sdk.model.mediahub.MediaHubRowExit
import me.meeshy.sdk.model.piece.PieceSealing
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.util.resolveMediaUrl

/**
 * "Ouvrir" / "Partager" on a FILE attachment (document, code, archive): tap → download →
 * hand the local file to `ACTION_VIEW` or a share sheet. One active download at a time,
 * surfaced as [ChatUiState.fileDownload]. A file already received is served by the downloader
 * from the device cache, without network, for as long as that cache keeps it.
 */
internal class ChatFileDownloadController(
    private val scope: CoroutineScope,
    private val state: ChatStateAccess,
    private val messages: StateFlow<List<LocalMessage>>,
    private val downloader: FileAttachmentDownloader,
    private val config: MeeshyConfig,
) {

    private var downloadJob: Job? = null

    private val _downloadedIds = MutableStateFlow<Set<String>>(emptySet())

    /** Les pièces-fichiers que l'appareil a déjà, reçues à l'instant ou lors d'une autre session : leur rangée dit « prêt » (#13492). */
    val downloadedIds: StateFlow<Set<String>> = _downloadedIds

    /** L'adresse locale d'une pièce reçue pendant la session, ou `null` : la seule qu'une carte de visite lit sans réseau. */
    fun localUriOf(attachmentId: String): String? = completedDownloads[attachmentId]?.localUri

    /**
     * Attachments already downloaded this session, by [ApiMessageAttachment.id] — a completed
     * transfer's terminal [FileAttachmentDownloadState.Completed]. Read by [localUriOf] only: opening or
     * sharing again asks the downloader, because the cache may have let the file go since.
     */
    private val completedDownloads = mutableMapOf<String, FileAttachmentDownloadState.Completed>()

    /** Les pièces ENREGISTRÉES dans les Téléchargements cette session : un fichier du cache d'ouverture n'est pas un fichier enregistré. */
    private val savedDownloads = mutableMapOf<String, FileAttachmentDownloadState.Completed>()

    /**
     * Les pièces d'un porteur que le fil n'a pas chargé (le hub « Médias, liens et documents » remonte tout
     * l'historique) : elles entrent par le MÊME circuit, qui les retrouve ici par leur identifiant — y compris au
     * « Réessayer » de l'overlay.
     */
    private val provided = mutableMapOf<String, ApiMessageAttachment>()

    init {
        scope.launch { markFilesAlreadyHere() }
    }

    /** Un document reçu la semaine dernière se rouvre hors ligne : sa rangée le dit dès que le fil paraît (#26861). */
    private suspend fun markFilesAlreadyHere() {
        val looked = mutableSetOf<String>()
        messages.collect { loaded ->
            val here = loaded.flatMap { it.message.attachments }
                .filter { !it.isVisual && !it.isLocation && !it.isAudio && !it.fileUrl.isNullOrBlank() && looked.add(it.id) }
                .filter { downloader.isHere(resolveMediaUrl(it.fileUrl.orEmpty(), config.apiBaseUrl), mimeTypeOf(it)) }
            if (here.isNotEmpty()) _downloadedIds.updateFlow { known -> known + here.map { it.id } }
        }
    }

    private fun mimeTypeOf(attachment: ApiMessageAttachment): String =
        MimeTypeResolver.resolve(attachment.mimeType, attachment.originalName ?: attachment.fileName.orEmpty())

    /** "Ouvrir" une pièce que le hub fournit : même téléchargement, même overlay, même ouverture que le fil. */
    fun openProvided(messageId: String, attachment: ApiMessageAttachment) {
        provided[attachment.id] = attachment
        start(messageId, attachment.id, Purpose(openWhenDone = true))
    }

    /** "Ouvrir": download (if not already local) then open; see [start]. */
    fun open(messageId: String, attachmentId: String?) {
        start(messageId, attachmentId, Purpose(openWhenDone = true))
    }

    /**
     * Le toucher d'une RANGÉE du fil (#13492, miroir du badge d'iOS) : sur la pièce qui se télécharge il l'annule ; sur
     * toute autre (à télécharger, prête, en échec) il télécharge puis ouvre dans l'app.
     */
    fun tap(messageId: String, attachmentId: String?) {
        val active = state.value.fileDownload
        if (attachmentId != null && active?.attachmentId == attachmentId && active.state is FileAttachmentDownloadState.InProgress) {
            dismiss()
            return
        }
        start(messageId, attachmentId, Purpose(openWhenDone = true))
    }

    /** « Enregistrer » une pièce (#13494) : même circuit, même loi de sortie ; elle n'est ni ouverte ni partagée. */
    fun save(messageId: String, attachmentId: String?) {
        start(messageId, attachmentId, Purpose(openWhenDone = false, saveOnly = true))
    }

    /** « Partager » de la feuille d'envoi : même téléchargement, remis au partage du système avec la [caption] affichée. */
    fun share(messageId: String, attachmentId: String?, caption: String? = null) {
        start(messageId, attachmentId, Purpose(openWhenDone = false, caption = caption))
    }

    /**
     * « Réessayer » le transfert en échec : il reprend ce qu'on avait demandé — ouvrir, partager ou ENREGISTRER (#13494).
     * Un « Enregistrer » qui échoue ne se retente jamais en partage : la pièce ne part pas vers une autre application.
     */
    fun retry() {
        val failed = state.value.fileDownload ?: return
        val attachmentId = failed.attachmentId.takeIf { it.isNotBlank() }
        start(failed.messageId, attachmentId, Purpose(failed.openWhenDone && !failed.saveOnly, failed.saveOnly, failed.caption))
    }

    fun dismiss() {
        downloadJob?.cancel()
        downloadJob = null
        state.update { it.copy(fileDownload = null) }
    }

    /** Ce qu'on a demandé de la pièce : l'ouvrir, l'enregistrer, ou la partager — avec sa légende affichée. */
    private data class Purpose(val openWhenDone: Boolean, val saveOnly: Boolean = false, val caption: String? = null) {
        val shares: Boolean get() = !openWhenDone && !saveOnly
    }

    private fun show(messageId: String, attachment: ApiMessageAttachment?, fileName: String, purpose: Purpose, progress: FileAttachmentDownloadState) =
        state.update {
            it.copy(
                fileDownload = FileAttachmentDownloadUiState(
                    messageId = messageId,
                    attachmentId = attachment?.id.orEmpty(),
                    fileName = fileName,
                    state = progress,
                    openWhenDone = purpose.openWhenDone,
                    saveOnly = purpose.saveOnly,
                    caption = purpose.caption,
                    withoutRow = purpose.shares && attachment != null && (attachment.isVisual || attachment.isAudio),
                ),
            )
        }

    private fun start(messageId: String, attachmentId: String?, purpose: Purpose) {
        val attachment = firstFileAttachment(messageId, attachmentId)
        val fileUrl = attachment?.fileUrl
        val fileName = attachment?.originalName ?: attachment?.fileName ?: messageId
        // Un contenu qui disparaît ne sort pas de Meeshy (#9573) : ni ouvert, ni enregistré, ni partagé. Une pièce
        // scellée (chiffrée, blob e2ee, message scellé) ou d'une conversation chiffrée dont l'information manque est
        // retenue par la MÊME règle que la bulle (#13493) : échec fermé.
        val carrier = messages.value.firstOrNull { it.message.id == messageId }?.message
        val withheld = PieceSealing.withholds(attachment, carrier, state.value.isEndToEnd) ||
            (carrier != null && !MediaHubRowExit.of(carrier, state.value.isEndToEnd).mayLeave)
        if (withheld) {
            downloadJob?.cancel()
            show(messageId, attachment, fileName, purpose, FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.Protected))
            return
        }
        if (attachment == null || fileUrl.isNullOrBlank()) {
            show(messageId, attachment, fileName, purpose, FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.NotAvailable))
            return
        }
        downloadJob?.cancel()

        // La copie prêtée d'une photo ou d'une vidéo est temporaire : la suivante l'efface, donc elle ne se retient pas (#25206).
        val lendsCopy = purpose.shares && attachment.isVisual
        val received = when {
            purpose.saveOnly -> savedDownloads
            lendsCopy -> null
            else -> completedDownloads
        }
        val alreadyLocal = savedDownloads[attachment.id].takeIf { purpose.saveOnly }
        if (alreadyLocal != null) {
            show(messageId, attachment, fileName, purpose, alreadyLocal)
            return
        }

        val resolvedUrl = resolveMediaUrl(fileUrl, config.apiBaseUrl)
        val mimeType = MimeTypeResolver.resolve(attachment.mimeType, fileName)
        show(messageId, attachment, fileName, purpose, FileAttachmentDownloadState.InProgress(progressPercent = null))
        downloadJob = scope.launch {
            val transfer = when {
                purpose.saveOnly -> downloader.save(resolvedUrl, fileName, mimeType)
                lendsCopy -> downloader.copyForShare(resolvedUrl, fileName, mimeType)
                else -> downloader.download(resolvedUrl, fileName, mimeType)
            }
            transfer.collect { downloadState ->
                if (downloadState is FileAttachmentDownloadState.Completed) {
                    received?.put(attachment.id, downloadState)
                    if (received === completedDownloads) _downloadedIds.updateFlow { it + attachment.id }
                }
                state.update { current ->
                    val active = current.fileDownload
                    if (active == null || active.attachmentId != attachment.id) current
                    else current.copy(fileDownload = active.copy(state = downloadState))
                }
            }
        }
    }

    /**
     * Resolves the FILE attachment to act on for [messageId]: when [attachmentId] names
     * one (the row the viewer actually tapped in the bubble), it wins outright; `null`
     * (the message actions sheet, which has no single row) falls back to the first
     * non-image/location/audio attachment, preserving the sheet's existing behaviour.
     */
    private fun firstFileAttachment(messageId: String, attachmentId: String?): ApiMessageAttachment? {
        val attachments = messages.value.firstOrNull { it.message.id == messageId }?.message?.attachments
            ?: return attachmentId?.let(provided::get)
        if (attachmentId != null) return attachments.firstOrNull { it.id == attachmentId } ?: provided[attachmentId]
        return attachments.firstOrNull { !it.isImage && !it.isLocation && !it.isAudio }
    }

    private val ApiMessageAttachment.isImage: Boolean get() = mimeType?.startsWith("image/") == true
    private val ApiMessageAttachment.isLocation: Boolean get() = mimeType == "application/x-location"
    private val ApiMessageAttachment.isVisual: Boolean get() = isImage || mimeType?.startsWith("video/") == true
}
