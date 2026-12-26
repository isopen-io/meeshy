package me.meeshy.app.chat.space

import android.content.ActivityNotFoundException
import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.net.toUri
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.launch
import me.meeshy.app.chat.ComposerPanelSearches
import me.meeshy.app.chat.IncomingShareSheetHost
import me.meeshy.app.chat.SaveMediaFeedback
import me.meeshy.app.chat.fileviewer.FileViewerIo
import me.meeshy.app.chat.rememberComposerFiles
import me.meeshy.app.chat.rememberFeedbackAnnouncer
import me.meeshy.app.chat.rememberFilesKernelKeep
import me.meeshy.app.chat.workFileAddress
import me.meeshy.feature.chat.R
import me.meeshy.sdk.media.AlreadyInPhonePrompt
import me.meeshy.sdk.media.AlreadyInPhoneRequest
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.model.fileviewer.SavedDocument
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.component.kernel.kernelKeepOffered
import me.meeshy.ui.component.kernel.kernelServesKept
import me.meeshy.ui.component.viewer.GalleryImageSaver

private typealias Announce = (message: String, kind: FeedbackToastKind) -> Unit

/** Les puces de l'écran plein (planche K4), la première ouverte ; celles que la passerelle ne sert pas n'existent pas. */
private val SPACE_FILTERS = listOf(
    ComposerFilesFilter.SCENES,
    ComposerFilesFilter.STORIES,
    ComposerFilesFilter.POSTS,
    ComposerFilesFilter.MEDIA,
    ComposerFilesFilter.AUDIOS,
)

/** La sélection survit à une rotation ; ses copies s'effacent avec l'écran, sauf celles qu'une autre main lit encore. */
@HiltViewModel
class MeeshySpaceViewModel @Inject constructor() : ViewModel() {
    internal val taking = MeeshySpaceTaking()

    /** Ce que la feuille d'envoi montre, figé au toucher : une copie qui finit après n'y entre pas. */
    internal var sending: List<MediaUploadItem>? by mutableStateOf(null)

    override fun onCleared() = taking.close()
}

/**
 * **L'espace Meeshy en plein écran, hors composition** (#24442, planche K4, iOS `MeeshySpaceScreen`) : les puces, la grille du
 * panneau, une sélection numérotée et ses quatre destinations. Toucher un média commence la sélection ; « Choisir » aussi.
 * [onPublish] : prépare le studio de l'application et y va ; `false`, le média ne s'est pas préparé et l'écran reste.
 */
@Composable
fun MeeshySpaceScreen(
    onClose: () -> Unit,
    onOpenConversation: (conversationId: String) -> Unit,
    onPublish: suspend (MediaUploadItem) -> Boolean,
    viewModel: MeeshySpaceViewModel = hiltViewModel(),
) {
    val taking = viewModel.taking
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val files = rememberComposerFiles(remember { ComposerPanelSearches() }, SPACE_FILTERS)
    val keeping = LocalKernelKeep.current
    val say = rememberFeedbackAnnouncer()
    val refuse = { name: String -> say(context.getString(R.string.chat_tray_import_failed, name), FeedbackToastKind.ERROR) }
    val save = rememberSpaceSaving(taking)
    var isPublishing by remember { mutableStateOf(false) }

    BackHandler(enabled = taking.isChoosing, onBack = taking::cancel)
    MeeshySpacePage(
        taking = taking,
        files = files,
        exits = taking.exits(kernelKeepOffered(), kernelServesKept(), GalleryImageSaver.isSupported),
        isPublishing = isPublishing,
        onClose = onClose,
        onToggle = { file -> scope.launch { taking.toggle(file, files, context.cacheDir) { refuse(it.name) } } },
        onKeep = rememberFilesKernelKeep(files, scope),
        onExit = { exit ->
            when (exit) {
                MeeshySpaceExit.SEND -> viewModel.sending = taking.pieces.map { it.item }
                MeeshySpaceExit.PUBLISH -> if (!isPublishing) {
                    isPublishing = true
                    scope.launch {
                        try {
                            taking.publish(onPublish, refuse)
                        } finally {
                            isPublishing = false
                        }
                    }
                }
                MeeshySpaceExit.KEEP -> taking.keepIn(keeping) { it.localFile?.let(context::workFileAddress) }
                MeeshySpaceExit.SAVE -> save()
            }
        },
    )
    viewModel.sending?.let { items ->
        IncomingShareSheetHost(
            text = null,
            items = items,
            onDismiss = { viewModel.sending = null },
            onOpenConversation = onOpenConversation,
            announce = null,
            copies = taking.copies,
        )
    }
}

/** Le studio copie le média à lui ; [taking] garde le sien le temps qu'il le lise. */
private suspend fun MeeshySpaceTaking.publish(open: suspend (MediaUploadItem) -> Boolean, refuse: (name: String) -> Unit) {
    val piece = pieces.singleOrNull() ?: return
    lend(piece)
    try {
        if (!open(piece.item)) refuse(piece.file.name)
    } finally {
        giveBack(piece)
    }
}

/** « Enregistrer » : l'album du téléphone pour des photos et des vidéos, un emplacement à choisir pour un autre média. */
@Composable
private fun rememberSpaceSaving(taking: MeeshySpaceTaking): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val say = rememberFeedbackAnnouncer()
    val export = rememberSpaceExport(taking, say)
    var isSaving by remember { mutableStateOf(false) }
    val toAlbum = { chosen: List<MeeshySpacePiece> ->
        isSaving = true
        scope.launch {
            try {
                val saved = taking.saveAll(chosen) { file, item -> GalleryImageSaver.saveFile(context, file, item.fileName, item.mimeType) }
                saved.tell(context, say)
                AlreadyInPhoneRequest.together(saved.already)?.let(AlreadyInPhonePrompt::show)
            } finally {
                isSaving = false
            }
        }
        Unit
    }
    return {
        val chosen = taking.pieces
        when {
            chosen.isEmpty() || isSaving -> Unit
            GalleryImageSaver.isSupported && chosen.all { it.fitsGallery } -> toAlbum(chosen)
            else -> export(chosen.first())
        }
    }
}

private fun MeeshySpaceSaved.tell(context: Context, say: Announce) = when (said) {
    MeeshySpaceSaved.Said.ALL -> say.feedback(context, SaveMediaFeedback.of(true))
    MeeshySpaceSaved.Said.NONE -> say.feedback(context, SaveMediaFeedback.of(false))
    MeeshySpaceSaved.Said.PARTLY -> say(context.getString(R.string.meeshy_space_saved_partly, saved, total), FeedbackToastKind.WARNING)
    null -> Unit
}

private fun Announce.feedback(context: Context, feedback: SaveMediaFeedback) = this(context.getString(feedback.message), feedback.kind)

/** Un média que l'album ne prend pas choisit son emplacement ; il est retenu dès l'ouverture du sélecteur. */
@Composable
private fun rememberSpaceExport(taking: MeeshySpaceTaking, say: Announce): (MeeshySpacePiece) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val mime = SavedDocument.mimeType(taking.pieces.singleOrNull()?.item?.mimeType.orEmpty())
    val chooser = rememberLauncherForActivityResult(remember(mime) { ActivityResultContracts.CreateDocument(mime) }) { target ->
        if (target == null) return@rememberLauncherForActivityResult taking.dropExport()
        scope.launch {
            val isWritten = taking.export(
                write = { file -> FileViewerIo.copy(context, file.toUri(), target) },
                erase = { FileViewerIo.deleteIfEmpty(context, target) },
            )
            say.feedback(context, if (isWritten) SaveMediaFeedback(R.string.meeshy_space_saved_to_files, FeedbackToastKind.SUCCESS) else SaveMediaFeedback.of(false))
        }
    }
    return { piece ->
        taking.startExport(piece)
        try {
            chooser.launch(SavedDocument.fileName(piece.file.name, piece.item.fileName))
        } catch (_: ActivityNotFoundException) {
            taking.dropExport()
            say.feedback(context, SaveMediaFeedback.of(false))
        }
    }
}
