package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import me.meeshy.core.kernel.keep.KernelKeepAddress
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.sdk.model.composer.RecentMediaSelection
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.component.kernel.kernelKeepOffered

/** Un média de la pellicule à garder (#24617, G5), lu sur l'appareil ; `null` : aucune adresse que la garde sache lire. */
internal val RecentMediaItem.kernelKeepRequest: KernelKeepRequest?
    get() = uri.toString().takeIf(KernelKeepAddress::isOnDevice)?.let { address ->
        KernelKeepRequest(
            address,
            KernelKeepSource.GALLERY,
            mimeType = if (isVideo) "video/*" else "image/*",
            width = width.takeIf { it > 0 },
            height = height.takeIf { it > 0 },
            durationMs = durationMs.takeIf { isVideo && it > 0 },
        )
    }

/** Les médias choisis, dans l'ordre où le doigt les a numérotés. */
internal fun RecentMediaSelection.pickedAmong(items: List<RecentMediaItem>): List<RecentMediaItem> {
    val byId = items.associateBy { it.id }
    return ids.mapNotNull(byId::get)
}

/** « Ajouter au Kernel » des médias récents, d'un lot ou d'un seul ; `null` quand le Kernel n'est pas là. */
@Composable
internal fun rememberRecentMediaKernelKeep(): ((List<RecentMediaItem>) -> Unit)? {
    val keeping = LocalKernelKeep.current
    if (!kernelKeepOffered()) return null
    return remember(keeping) {
        { items: List<RecentMediaItem> ->
            val requests = items.mapNotNull { it.kernelKeepRequest }
            if (requests.isNotEmpty()) keeping.keep(requests)
        }
    }
}
