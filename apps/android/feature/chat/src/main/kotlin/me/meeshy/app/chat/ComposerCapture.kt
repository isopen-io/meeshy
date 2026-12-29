package me.meeshy.app.chat

import android.content.Context
import android.net.Uri
import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadSource
import me.meeshy.sdk.model.composer.look.ComposerLookPerson
import me.meeshy.ui.component.media.MediaPreparingCover

/**
 * **DU VISEUR À LA RETOUCHE, PUIS AU PLATEAU** (#12614, #12650) : une prise, ou un média récent qu'on édite, se copie et se
 * décode pendant que [opening] tient la fenêtre et son anneau (#26812), puis se retouche. Ce qui ne se décode pas part tel
 * quel ; ce qui ne se lit pas se dit ([sayUnreadable]). Renoncer pendant la préparation efface ce qui arrive ensuite.
 */
@Stable
internal class ComposerCapture(
    private val context: Context,
    private val scope: CoroutineScope,
    private val stage: () -> (suspend (List<Uri>) -> Unit)?,
    private val pick: (file: File, fileName: String, mimeType: String?) -> Unit,
    private val sayUnreadable: () -> Unit,
    private val decode: suspend (PickedAttachment) -> ChatRetouchPending? = { picked ->
        withContext(Dispatchers.Default) { ChatRetouchPending.of(picked.bytes, picked.fileName, picked.mimeType) }
    },
) {
    var photo: ChatRetouchPending? by mutableStateOf(null)
        private set
    var video: ChatVideoRetouchPending? by mutableStateOf(null)
        private set
    var opening: Boolean by mutableStateOf(false)
        private set
    private var turn = 0

    /** La prise que le viseur remet ; la main n'est rendue qu'une fois [uri] lue, car le viseur l'efface ensuite. */
    suspend fun receive(uri: Uri, isVideo: Boolean) = whileOpening { wanted ->
        val shot = if (isVideo) ChatVideoRetouchPending.of(context, uri, System.currentTimeMillis()) else null
        val picked = if (isVideo) null else withContext(Dispatchers.IO) { readPickedAttachment(context, uri) }
        val shown = show(shot, picked?.let { decode(it) }, wanted())
        if (!shown && wanted()) return@whileOpening sendAsIs(uri, picked)
        withContext(Dispatchers.IO) { picked?.file?.delete() }
    }

    /** Des médias choisis sur une surface qui ne prend que des fichiers : chacun se copie, puis la rejoint. */
    fun join(uris: List<Uri>) {
        scope.launch {
            uris.forEach { uri ->
                val picked = withContext(Dispatchers.IO) { readPickedAttachment(context, uri) }
                if (picked == null) sayUnreadable() else pick(picked.file, picked.fileName, picked.mimeType)
            }
        }
    }

    /** « Éditer » un média récent, déjà copié : illisible à la retouche, il rejoint le plateau tel quel. */
    fun edit(picked: PickedAttachment) {
        scope.launch {
            whileOpening { wanted ->
                val isVideo = picked.mimeType?.startsWith("video") == true
                val shot = if (isVideo) ChatVideoRetouchPending.of(context, picked.file, System.currentTimeMillis()) else null
                val shown = show(shot, if (isVideo) null else decode(picked), wanted())
                if (!shown && wanted()) return@whileOpening pick(picked.file, picked.fileName, picked.mimeType)
                withContext(Dispatchers.IO) { picked.file.delete() }
            }
        }
    }

    fun cancelOpening() {
        turn++
        opening = false
    }

    fun finishPhoto(file: ChatRetouchedFile) {
        photo = null
        scope.launch { deliver(file) }
    }

    fun finishVideo(pending: ChatVideoRetouchPending, file: File) {
        video = null
        scope.launch { deliver(pending, file) }
    }

    fun dismiss() {
        video?.discard()
        photo = null
        video = null
    }

    private fun show(shot: ChatVideoRetouchPending?, still: ChatRetouchPending?, wanted: Boolean): Boolean {
        if (!wanted) {
            shot?.discard()
            return false
        }
        video = shot
        photo = still
        return shot != null || still != null
    }

    private suspend fun sendAsIs(uri: Uri, picked: PickedAttachment?) {
        opening = false
        stage()?.let { toTray ->
            withContext(Dispatchers.IO) { picked?.file?.delete() }
            return toTray(listOf(uri))
        }
        val file = picked ?: withContext(Dispatchers.IO) { readPickedAttachment(context, uri) } ?: return sayUnreadable()
        pick(file.file, file.fileName, file.mimeType)
    }

    private suspend fun deliver(file: ChatRetouchedFile) {
        val toTray = stage() ?: return pick(withContext(Dispatchers.IO) { context.writeRetouchedCaptureFile(file) }, file.fileName, file.mimeType)
        val uri = context.writeRetouchedCapture(file)
        toTray(listOf(uri))
        withContext(Dispatchers.IO) { runCatching { context.contentResolver.delete(uri, null, null) } }
    }

    private suspend fun deliver(pending: ChatVideoRetouchPending, file: File) {
        val toTray = stage()
        if (toTray != null) {
            toTray(listOf(context.captureUri(file)))
        } else {
            val item = withContext(Dispatchers.IO) { MediaIntake.adopt(file, context.cacheDir, file.name, ChatRetouchDelivery.VIDEO_MIME) }
            val copy = (item?.source as? MediaUploadSource.OnDisk)?.file
            if (copy == null) sayUnreadable() else pick(copy, file.name, ChatRetouchDelivery.VIDEO_MIME)
        }
        withContext(Dispatchers.IO) { pending.discard() }
    }

    private suspend fun whileOpening(work: suspend (wanted: () -> Boolean) -> Unit) {
        val current = ++turn
        opening = true
        try {
            work { current == turn }
        } finally {
            if (current == turn) opening = false
        }
    }
}

@Composable
internal fun rememberComposerCapture(
    scope: CoroutineScope,
    onStageCapturedUris: (suspend (List<Uri>) -> Unit)?,
    onPickFile: (file: File, fileName: String, mimeType: String?) -> Unit,
): ComposerCapture {
    val context = LocalContext.current
    val stage by rememberUpdatedState(onStageCapturedUris)
    val pick by rememberUpdatedState(onPickFile)
    return remember(context, scope) {
        ComposerCapture(
            context = context,
            scope = scope,
            stage = { stage },
            pick = { file, name, mime -> pick(file, name, mime) },
            sayUnreadable = { Toast.makeText(context, me.meeshy.ui.R.string.media_unreadable, Toast.LENGTH_LONG).show() },
        )
    }
}

/** L'anneau de la préparation, puis la retouche de la photo ou de la vidéo. */
@Composable
internal fun ComposerCaptureHost(capture: ComposerCapture, person: ComposerLookPerson?) {
    if (capture.opening) MediaPreparingCover(onCancel = capture::cancelOpening)
    capture.photo?.let { pending ->
        ChatCaptureRetouchHost(pending = pending, person = person, onDeliver = { capture.finishPhoto(it) }, onDismiss = capture::dismiss)
    }
    capture.video?.let { pending ->
        ChatVideoRetouchHost(pending = pending, person = person, onDeliver = { capture.finishVideo(pending, it) }, onDismiss = capture::dismiss)
    }
}
