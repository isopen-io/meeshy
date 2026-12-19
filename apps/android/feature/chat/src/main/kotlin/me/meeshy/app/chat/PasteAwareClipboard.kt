package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString

/**
 * Le presse-papiers vu par le champ du composeur (#21177) : le menu « Coller » et Ctrl+V du champ le LISENT, et cette
 * lecture est le seul signe sûr d'un collage. Rien n'est lu en dehors d'un collage demandé : aucune alerte système.
 */
internal class PasteAwareClipboard(
    private val base: ClipboardManager,
    private val onPaste: () -> Unit,
) : ClipboardManager by base {

    override fun getText(): AnnotatedString? = base.getText()?.also { if (it.isNotEmpty()) onPaste() }

    override fun getClip(): ClipEntry? = base.getClip()?.also { onPaste() }
}

/** Pose [PasteAwareClipboard] autour du composeur tant qu'il est à l'écran. */
@Composable
internal fun PasteAwareClipboardScope(onPaste: () -> Unit, content: @Composable () -> Unit) {
    val base = LocalClipboardManager.current
    val latest = rememberUpdatedState(onPaste)
    val clipboard = remember(base) { PasteAwareClipboard(base) { latest.value() } }
    CompositionLocalProvider(LocalClipboardManager provides clipboard, content = content)
}
