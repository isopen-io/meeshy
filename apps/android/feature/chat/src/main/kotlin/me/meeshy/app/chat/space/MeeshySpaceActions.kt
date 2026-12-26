package me.meeshy.app.chat.space

import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import me.meeshy.app.chat.ComposerFilesState
import me.meeshy.sdk.composer.ComposerFileCopy
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadSource
import me.meeshy.sdk.model.MimeTypeResolver
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.ui.component.viewer.isAlreadyInPhone

/** Un toucher : un média choisi se retire ; sinon sa copie se prépare et rejoint la sélection. Un échec se dit ([onFailed]), sauf une fois annulé. */
internal suspend fun MeeshySpaceTaking.toggle(
    file: ShareableFile,
    files: ComposerFilesState,
    cacheDir: File,
    onFailed: (ShareableFile) -> Unit,
) {
    if (rank(file.sourceKey) != null) return remove(file.sourceKey)
    val scene = if (file.isPublished) MeeshySpaceScene.of(file.attachmentId, files.scenes?.shown.orEmpty()) else null
    val asked = round
    val copy = files.copy(file) ?: return
    // Une copie arrivée ne se perd pas quand l'écran se ferme : elle rejoint la sélection, qui l'efface si elle est close ou annulée.
    withContext(NonCancellable) {
        val item = (copy as? ComposerFileCopy.Ready)?.let { adopt(it.file, file, cacheDir) }
        when {
            item != null -> take(MeeshySpacePiece(file, item, scene), asked)
            asked == round -> onFailed(file)
        }
    }
}

/** La copie passe dans le dossier des médias choisis, que la déconnexion vide et où le Kernel sait lire. */
private suspend fun adopt(copy: File, file: ShareableFile, cacheDir: File): MediaUploadItem? = withContext(Dispatchers.IO) {
    val name = file.leafName ?: copy.name
    MediaIntake.adopt(copy, cacheDir, name, MimeTypeResolver.resolve(file.mimeType, name)).also {
        copy.delete()
        copy.parentFile?.delete()
    }
}

/**
 * Range [pieces] l'une après l'autre, chacune par [save], et rend ce qu'il reste à dire une fois : `true` enregistré, `false`
 * au premier échec, qui arrête la suite ; `null` quand toutes étaient déjà dans le téléphone, qui l'a déjà demandé.
 */
internal suspend fun MeeshySpaceTaking.saveAll(
    pieces: List<MeeshySpacePiece>,
    save: suspend (File, MediaUploadItem) -> Result<Unit>,
): Boolean? {
    var said: Boolean? = null
    for (piece in pieces) {
        val file = piece.item.localFile ?: return false
        lend(piece)
        val result = try {
            save(file, piece.item)
        } finally {
            giveBack(piece)
        }
        if (result.isSuccess) said = true else if (!result.isAlreadyInPhone) return false
    }
    return said
}

/** Une copie choisie est toujours un fichier à nous ; `null` ne se voit que d'un média tenu en mémoire. */
internal val MediaUploadItem.localFile: File? get() = (source as? MediaUploadSource.OnDisk)?.file
