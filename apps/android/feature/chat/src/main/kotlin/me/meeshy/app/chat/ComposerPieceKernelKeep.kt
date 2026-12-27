package me.meeshy.app.chat

import android.content.Context
import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerFileCopy
import me.meeshy.sdk.model.composer.PendingAttachment
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.ui.component.kernel.KernelWorkFile
import me.meeshy.ui.component.kernel.rememberWorkFileKernelKeep

/** L'adresse que le fournisseur privé de l'application donne à un de ses fichiers de travail ; `null` : il n'en sert pas le dossier. */
internal fun Context.workFileAddress(file: File): String? = try {
    FileProvider.getUriForFile(this, "$packageName.fileprovider", file).toString()
} catch (_: IllegalArgumentException) {
    null
}

/** Une pièce prête, tenue dans un fichier ; `null` : en préparation, ou venue du Kernel, qui ne s'y range pas deux fois. */
internal fun PendingAttachment.kernelWorkFile(address: (File) -> String?): KernelWorkFile? {
    if (held != null) return null
    val served = localPath?.let { address(File(it)) } ?: return null
    return KernelWorkFile(served, fileName, mimeType, width, height, durationMs)
}

/** « Ajouter au Kernel » d'une pièce du plateau (#23874) : elle y reste, prête à partir. */
@Composable
internal fun rememberPieceKernelKeep(item: PendingAttachment): (() -> Unit)? {
    val context = LocalContext.current
    val keep = rememberWorkFileKernelKeep() ?: return null
    val file = remember(context, item) { item.kernelWorkFile(context::workFileAddress) } ?: return null
    return { keep(file) }
}

/** « Ajouter au Kernel » d'un fichier de l'onglet Meeshy, sur la portée de la barre : panneau refermé, la garde finit. */
@Composable
internal fun rememberFilesKernelKeep(files: ComposerFilesState, scope: CoroutineScope): ((ShareableFile) -> Unit)? {
    val context = LocalContext.current
    val keep = rememberWorkFileKernelKeep() ?: return null
    return remember(files, scope, context, keep) {
        { file: ShareableFile ->
            scope.launch { files.keepInKernel(file, context, keep = keep) }
            Unit
        }
    }
}

/** La copie que « joindre » poserait, gardée puis effacée avec son dossier. Un échec se dit, comme au toucher. */
internal suspend fun ComposerFilesState.keepInKernel(
    file: ShareableFile,
    context: Context,
    address: (File) -> String? = context::workFileAddress,
    keep: (KernelWorkFile) -> Unit,
) {
    when (val copy = copy(file) ?: return) {
        is ComposerFileCopy.Ready -> {
            val discard = { copy.file.delete(); copy.file.parentFile?.delete(); Unit }
            val served = address(copy.file) ?: return discard()
            keep(KernelWorkFile(served, file.name, file.mimeType, release = discard))
        }
        ComposerFileCopy.Gone, ComposerFileCopy.Sealed, ComposerFileCopy.Unreachable ->
            Toast.makeText(context, context.getString(R.string.chat_tray_import_failed, file.name), Toast.LENGTH_LONG).show()
    }
}
