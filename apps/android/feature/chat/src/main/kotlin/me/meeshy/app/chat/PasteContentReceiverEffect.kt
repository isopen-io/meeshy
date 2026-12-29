package me.meeshy.app.chat

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalView

/** Pose le récepteur de contenu riche sur la vue du composeur tant que celui-ci est à l'écran. */
@Composable
internal fun PasteContentReceiverEffect(
    onPickUris: (uris: List<Uri>, mimeType: String?) -> Unit,
    onPastedText: () -> Unit = {},
) {
    val view = LocalView.current
    val pick = rememberUpdatedState(onPickUris)
    val pastedText = rememberUpdatedState(onPastedText)
    DisposableEffect(view) {
        val receiver = PasteContentReceiver(
            onPickUris = { uris, mimeType -> pick.value(uris, mimeType) },
            onPastedText = { pastedText.value() },
        )
        PasteContentReceiver.install(view, receiver)
        onDispose { PasteContentReceiver.uninstall(view) }
    }
}
