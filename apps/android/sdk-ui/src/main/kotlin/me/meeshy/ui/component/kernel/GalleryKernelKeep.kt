package me.meeshy.ui.component.kernel

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.sdk.model.GalleryPage

/** Ce qu'une page de la galerie sociale demande au Kernel (#24654) ; `null` : elle n'offre pas « Ajouter au Kernel ». */
public fun interface GalleryKernelKeep {
    public fun requestFor(page: GalleryPage): KernelKeepRequest?
}

/** Le geste de garde de [page], ou `null` : Kernel absent, garde en préparation, page retenue ou page qui ne s'exporte pas. */
@Composable
internal fun rememberGalleryPageKeep(keep: GalleryKernelKeep?, page: GalleryPage?): (() -> Unit)? {
    val kernel = LocalKernelKeep.current
    val offered = kernelKeepOffered()
    return remember(keep, page, kernel, offered) {
        val request = if (offered && page?.isExportable == true) keep?.requestFor(page) else null
        request?.let { { kernel.keep(listOf(it)) } }
    }
}
