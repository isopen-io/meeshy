package me.meeshy.ui.component.kernel

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import me.meeshy.sdk.model.KernelLinkMark

/**
 * « Ajouter au Kernel » d'une publication, d'une story, d'un réel ou d'une communauté (#26059) : son LIEN, jamais une copie.
 * `null` — le verbe n'existe pas : rien à garder, ou une passerelle qui ne garde pas de lien. Un hôte qui paraît relit une
 * porte restée muette, comme [kernelKeepOffered].
 */
@Composable
public fun rememberKernelLinkKeep(mark: KernelLinkMark?): (() -> Unit)? {
    val keeping = LocalKernelKeep.current
    LaunchedEffect(keeping) { keeping.refresh() }
    val servesKept by keeping.servesKept.collectAsState()
    return remember(keeping, mark, servesKept) { mark?.takeIf { servesKept }?.let { { keeping.keep(it) } } }
}
