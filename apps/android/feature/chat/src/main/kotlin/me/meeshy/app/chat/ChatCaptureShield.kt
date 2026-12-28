package me.meeshy.app.chat

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import me.meeshy.sdk.model.MessageExitOffer
import me.meeshy.sdk.model.composer.PendingAttachmentsState
import me.meeshy.ui.component.capture.SecureWindows

/**
 * La capture du FIL (#18831, #18842) : un message flouté, éphémère ou à vue unique sort NOIR de toute capture d'écran.
 * Android ne protège qu'une fenêtre entière, jamais une bulle (même règle que le hub, [HubCaptureShield]) : un seul
 * message chargé dont le verdict RENDU protège suffit à fermer la fenêtre du fil. Le verdict rendu
 * ([MessageExitOffer.capture]) compte le flou ; ce qui se déclare à la passerelle ne le compte pas.
 */
object ChatCaptureShield {
    fun shields(offers: List<MessageExitOffer>): Boolean = offers.any { it.capture.shieldsCapture() }
}

/** Protège la fenêtre de l'activité tant que [active] ; le drapeau suit le compte des demandes, pas la dernière venue ([SecureWindows]). */
@Composable
internal fun ChatWindowCaptureShield(active: Boolean) {
    val activity = LocalContext.current.findActivity()
    DisposableEffect(active, activity) {
        val free = if (active) SecureWindows.protect(activity?.window) else null
        onDispose { free?.invoke() }
    }
}

/**
 * Tant que la zone de saisie tient une pièce du Kernel, sa vignette reste hors des captures, comme dans son aperçu agrandi et
 * dans le coffre (#26549). La protection survit à la fermeture du panneau d'où la pièce vient.
 */
@Composable
internal fun ChatTrayCaptureShield(tray: PendingAttachmentsState) = ChatWindowCaptureShield(active = tray.holdsInMemory)

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
