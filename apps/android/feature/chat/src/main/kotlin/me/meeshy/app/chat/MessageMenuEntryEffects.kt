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
import me.meeshy.sdk.feedback.HapticKind
import me.meeshy.sdk.model.MediaSaveOutcome
import me.meeshy.sdk.model.MimeTypeResolver
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.feedback.LocalFeedbackToastCenter
import me.meeshy.ui.component.viewer.GalleryImageSaver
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

/**
 * Ce qu'« Enregistrer » dit une fois fini (iOS `MediaSaveFlowHost`, #22596) : enregistré, déjà dans la galerie, ou
 * l'erreur — le toast du kit et son haptique, jamais un toast système.
 */
internal data class SaveMediaFeedback(@StringRes val message: Int, val kind: FeedbackToastKind, val haptic: HapticKind) {
    companion object {
        fun of(outcome: MediaSaveOutcome): SaveMediaFeedback = when (outcome) {
            MediaSaveOutcome.SAVED -> SaveMediaFeedback(R.string.image_saved_to_gallery, FeedbackToastKind.SUCCESS, HapticKind.SUCCESS)
            MediaSaveOutcome.ALREADY_PRESENT ->
                SaveMediaFeedback(R.string.image_already_in_gallery, FeedbackToastKind.SUCCESS, HapticKind.LIGHT)
            MediaSaveOutcome.FAILED -> SaveMediaFeedback(R.string.image_save_failed, FeedbackToastKind.ERROR, HapticKind.ERROR)
        }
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

/** Range [GallerySource] dans la galerie et le dit par le toast du kit et son haptique ; `null` : un échec, dit de même. */
@Composable
internal fun rememberSaveToGallery(): (GallerySource?) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val toasts = LocalFeedbackToastCenter.current
    val haptics = rememberMeeshyHaptics()
    return remember(context, scope, toasts, haptics) {
        val announce = { outcome: MediaSaveOutcome ->
            val feedback = SaveMediaFeedback.of(outcome)
            when (feedback.haptic) {
                HapticKind.SUCCESS -> haptics.success()
                HapticKind.ERROR -> haptics.error()
                else -> haptics.light()
            }
            val message = context.getString(feedback.message)
            if (toasts != null) toasts.show(message, feedback.kind) else Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
        }
        { source ->
            if (source == null || !GalleryImageSaver.isSupported) {
                announce(MediaSaveOutcome.FAILED)
            } else {
                scope.launch { announce(GalleryImageSaver.saveOutcome(context, source.url, source.mimeHint)) }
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
