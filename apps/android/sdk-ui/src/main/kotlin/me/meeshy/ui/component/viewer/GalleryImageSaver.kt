package me.meeshy.ui.component.viewer

import android.content.Context
import java.io.File
import me.meeshy.sdk.media.AlreadyInPhonePrompt
import me.meeshy.sdk.media.AlreadyInPhoneRequest
import me.meeshy.sdk.media.GalleryMediaSaver
import me.meeshy.sdk.model.GallerySaveAnnouncement
import me.meeshy.sdk.model.GallerySaveLaw
import me.meeshy.sdk.model.GallerySaveOrigin
import me.meeshy.sdk.model.GallerySaveReport
import me.meeshy.sdk.model.GallerySaveRequest
import me.meeshy.sdk.model.MediaSaveOutcome

/** Le média était déjà dans la galerie : la feuille [AlreadyInPhonePrompt] pose [request], aucun toast ne doit la doubler. */
public class AlreadyInPhoneSignal(public val request: AlreadyInPhoneRequest) : Exception("already in the gallery")

public val Result<Unit>.isAlreadyInPhone: Boolean get() = alreadyInPhone != null

public val Result<Unit>.alreadyInPhone: AlreadyInPhoneRequest? get() = (exceptionOrNull() as? AlreadyInPhoneSignal)?.request

/**
 * Writes a viewed media into the device gallery via MediaStore — through the shared
 * deduplicating [GalleryMediaSaver] (#14642): a media already in the gallery is never
 * written twice. Asked for by the user, finding it there is told by the « déjà dans votre
 * téléphone » sheet (#25143) — a failure carrying [AlreadyInPhoneSignal], never a toast — and a
 * duplicate is written only by the copy the sheet asks for. On releases older than Android 10
 * [isSupported] is `false` and the caller hides the affordance rather than triggering a
 * legacy `WRITE_EXTERNAL_STORAGE` prompt.
 */
public object GalleryImageSaver {

    public val isSupported: Boolean get() = GalleryMediaSaver.isSupported

    public suspend fun save(
        context: Context,
        url: String,
        mimeHint: String? = null,
    ): Result<Unit> {
        val saver = GalleryMediaSaver(context.applicationContext)
        return announced(mimeHint) { request -> saver.saveRemoteReport(url, mimeHint, request) }
            .also { result -> result.alreadyInPhone?.let(AlreadyInPhonePrompt::show) }
    }

    /**
     * [save] d'un fichier que l'hôte tient déjà, sous son nom d'origine [name] ; [file] reste à son hôte. Déjà dans la
     * galerie, la question revient à l'hôte ([alreadyInPhone]) : il n'en pose qu'une pour plusieurs fichiers.
     */
    public suspend fun saveFile(
        context: Context,
        file: File,
        name: String,
        mimeHint: String? = null,
    ): Result<Unit> {
        val saver = GalleryMediaSaver(context.applicationContext)
        return announced(mimeHint) { request -> saver.saveFileReport(file, name, mimeHint, request) }
    }

    private suspend fun announced(mimeHint: String?, write: suspend (GallerySaveRequest) -> GallerySaveReport): Result<Unit> {
        val report = write(GallerySaveRequest.IF_ABSENT)
        return when (GallerySaveLaw.announcement(GallerySaveOrigin.USER, report.outcome)) {
            GallerySaveAnnouncement.SAVED -> Result.success(Unit)
            GallerySaveAnnouncement.ALREADY_IN_PHONE -> Result.failure(
                AlreadyInPhoneSignal(
                    AlreadyInPhoneRequest(report.existingUri, mimeHint) { write(GallerySaveRequest.COPY).outcome == MediaSaveOutcome.SAVED },
                ),
            )
            else -> Result.failure(IllegalStateException("Gallery save failed"))
        }
    }
}
