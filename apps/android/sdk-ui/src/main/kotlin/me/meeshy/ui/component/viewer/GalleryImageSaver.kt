package me.meeshy.ui.component.viewer

import android.content.Context
import me.meeshy.sdk.media.AlreadyInPhonePrompt
import me.meeshy.sdk.media.AlreadyInPhoneRequest
import me.meeshy.sdk.media.GalleryMediaSaver
import me.meeshy.sdk.model.GallerySaveAnnouncement
import me.meeshy.sdk.model.GallerySaveLaw
import me.meeshy.sdk.model.GallerySaveOrigin
import me.meeshy.sdk.model.GallerySaveRequest
import me.meeshy.sdk.model.MediaSaveOutcome

/** Le média était déjà dans la galerie : la feuille [AlreadyInPhonePrompt] parle, aucun toast ne doit la doubler. */
public class AlreadyInPhoneSignal : Exception("already in the gallery")

public val Result<Unit>.isAlreadyInPhone: Boolean get() = exceptionOrNull() is AlreadyInPhoneSignal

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
        val report = saver.saveRemoteReport(url = url, mimeHint = mimeHint)
        return when (GallerySaveLaw.announcement(GallerySaveOrigin.USER, report.outcome)) {
            GallerySaveAnnouncement.SAVED -> Result.success(Unit)
            GallerySaveAnnouncement.ALREADY_IN_PHONE -> {
                AlreadyInPhonePrompt.show(
                    AlreadyInPhoneRequest(report.existingUri, mimeHint) {
                        saver.saveRemoteReport(url, mimeHint, GallerySaveRequest.COPY).outcome == MediaSaveOutcome.SAVED
                    },
                )
                Result.failure(AlreadyInPhoneSignal())
            }
            else -> Result.failure(IllegalStateException("Gallery save failed for $url"))
        }
    }
}
