package me.meeshy.app.chat.space

import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import me.meeshy.app.chat.ComposerFilesState
import me.meeshy.sdk.composer.ComposerFileCopy
import me.meeshy.sdk.media.AlreadyInPhoneRequest
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadSource
import me.meeshy.sdk.model.MimeTypeResolver
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.ui.component.viewer.alreadyInPhone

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

/** Le sort d'un lot enregistré : [saved] sur [total], et les questions de ceux que le téléphone avait déjà. */
internal data class MeeshySpaceSaved(val total: Int, val saved: Int, val already: List<AlreadyInPhoneRequest>) {
    enum class Said { ALL, PARTLY, NONE }

    /** Ce qu'il reste à dire une fois ; `null` quand tout était déjà dans le téléphone, dont la question parle seule. */
    val said: Said?
        get() = when {
            total == already.size -> null
            saved + already.size == total -> Said.ALL
            saved > 0 -> Said.PARTLY
            else -> Said.NONE
        }
}

/** Range [pieces] l'une après l'autre, chacune par [save] ; un échec n'arrête pas les suivantes. */
internal suspend fun MeeshySpaceTaking.saveAll(
    pieces: List<MeeshySpacePiece>,
    save: suspend (File, MediaUploadItem) -> Result<Unit>,
): MeeshySpaceSaved {
    val results = pieces.mapNotNull { piece ->
        val file = piece.item.localFile ?: return@mapNotNull null
        lend(piece)
        try {
            save(file, piece.item)
        } finally {
            giveBack(piece)
        }
    }
    return MeeshySpaceSaved(pieces.size, results.count { it.isSuccess }, results.mapNotNull { it.alreadyInPhone })
}

/** Écrit par [write] la pièce retenue à l'ouverture du sélecteur ; sans rien d'écrit, [erase] retire le document déjà créé. */
internal suspend fun MeeshySpaceTaking.export(write: suspend (File) -> Boolean, erase: suspend () -> Unit): Boolean {
    val piece = exported()
    var isWritten = false
    try {
        isWritten = piece?.item?.localFile?.let { write(it) } ?: false
    } finally {
        piece?.let(::giveBack)
        if (!isWritten) withContext(NonCancellable) { erase() }
    }
    return isWritten
}

/** Une copie choisie est toujours un fichier à nous ; `null` ne se voit que d'un média tenu en mémoire. */
internal val MediaUploadItem.localFile: File? get() = (source as? MediaUploadSource.OnDisk)?.file
