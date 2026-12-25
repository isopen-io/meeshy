package me.meeshy.ui.component.kernel

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import me.meeshy.core.kernel.keep.KernelKeepAddress
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource

/**
 * Un fichier de travail de Meeshy, à son adresse `content:` (#23874, iOS `KernelLocalFile`) : une pièce en attente d'envoi,
 * ou la copie d'un fichier déjà passé par Meeshy. [release] est appelé une fois la garde finie de lire.
 */
public class KernelWorkFile(
    public val address: String,
    public val name: String?,
    public val mimeType: String?,
    public val width: Int? = null,
    public val height: Int? = null,
    public val durationMs: Long? = null,
    public val release: () -> Unit = {},
)

/** « Ajouter au Kernel » d'un fichier de travail ; `null` : le Kernel n'est pas là, le verbe n'existe pas. */
@Composable
public fun rememberWorkFileKernelKeep(): ((KernelWorkFile) -> Unit)? {
    val keeping = LocalKernelKeep.current
    if (!kernelKeepOffered()) return null
    return remember(keeping) {
        { file: KernelWorkFile ->
            if (KernelKeepAddress.isOnDevice(file.address)) {
                keeping.keep(
                    listOf(
                        KernelKeepRequest(
                            url = file.address,
                            source = KernelKeepSource.FILES,
                            name = file.name,
                            mimeType = file.mimeType,
                            width = file.width,
                            height = file.height,
                            durationMs = file.durationMs,
                            release = file.release,
                        ),
                    ),
                )
            } else {
                file.release()
            }
        }
    }
}
