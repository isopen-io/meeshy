package me.meeshy.app.chat

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.annotation.StringRes
import android.widget.Toast
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.MimeTypeResolver
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.feedback.LocalFeedbackToastCenter
import me.meeshy.ui.component.viewer.GalleryImageSaver
import me.meeshy.ui.component.viewer.isAlreadyInPhone
import me.meeshy.ui.haptics.rememberMeeshyHaptics

/** The gallery source of the bubble's ONLY photo or video: its address and the type the gallery files it under. */
internal data class GallerySource(val url: String, val mimeHint: String?)

internal val BubbleContent.onlyGallerySource: GallerySource?
    get() {
        if (menuPieces.size != 1) return null
        images.singleOrNull()?.let { return GallerySource(it.url, null) }
        val video = files.singleOrNull()?.takeIf { it.isVideo } ?: return null
        val url = video.url ?: return null
        return GallerySource(url, MimeTypeResolver.resolve(null, video.name ?: url))
    }

/** Ce qu'« Enregistrer » dit une fois fini (iOS `MediaSaveFlowHost`) : le toast du kit, succès ou erreur, jamais un toast système. */
internal data class SaveMediaFeedback(@StringRes val message: Int, val kind: FeedbackToastKind) {
    companion object {
        fun of(saved: Boolean): SaveMediaFeedback =
            if (saved) SaveMediaFeedback(R.string.image_saved_to_gallery, FeedbackToastKind.SUCCESS)
            else SaveMediaFeedback(R.string.image_save_failed, FeedbackToastKind.ERROR)
    }
}

/**
 * « Enregistrer » (iOS `.saveMedia`) : la seule photo ou vidéo du message part dans la galerie par [GalleryImageSaver],
 * hors de la feuille d'actions qui se referme ; le résultat se dit par le toast du kit et son haptique, comme iOS.
 */
@Composable
internal fun rememberSaveMessageMedia(): (BubbleContent) -> Unit {
    val saveToGallery = rememberSaveToGallery()
    return remember(saveToGallery) { { bubble -> saveToGallery(bubble.onlyGallerySource) } }
}

/** Dit le sort d'un geste : le toast du kit et son haptique ; sans pile de toasts, celui du système. */
@Composable
internal fun rememberFeedbackAnnouncer(): (message: String, kind: FeedbackToastKind) -> Unit {
    val context = LocalContext.current
    val toasts = LocalFeedbackToastCenter.current
    val haptics = rememberMeeshyHaptics()
    return remember(context, toasts, haptics) {
        { message, kind ->
            if (kind == FeedbackToastKind.SUCCESS) haptics.success() else haptics.error()
            if (toasts != null) toasts.show(message, kind) else Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
        }
    }
}

/** Range [GallerySource] dans la galerie et le dit par le toast du kit et son haptique ; `null` : un échec, dit de même. */
@Composable
internal fun rememberSaveToGallery(): (GallerySource?) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val say = rememberFeedbackAnnouncer()
    return remember(context, scope, say) {
        val announce = { saved: Boolean -> SaveMediaFeedback.of(saved).let { say(context.getString(it.message), it.kind) } }
        { source ->
            if (source == null || !GalleryImageSaver.isSupported) {
                announce(false)
            } else {
                scope.launch {
                    val result = GalleryImageSaver.save(context, source.url, source.mimeHint)
                    if (!result.isAlreadyInPhone) announce(result.isSuccess)
                }
            }
        }
    }
}

/** « Partager » le texte d'un message (iOS `.share`) : la feuille de partage du système. */
internal fun shareMessageText(context: Context, text: String, chooserTitle: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, text)
    }
    try {
        context.startActivity(Intent.createChooser(send, chooserTitle))
    } catch (_: ActivityNotFoundException) {
        Unit
    }
}
