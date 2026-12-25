package me.meeshy.app.stories

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import java.io.File
import me.meeshy.sdk.media.scene.SceneExportFiles
import me.meeshy.sdk.model.KeepProvenance
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.composer.scene.SceneExportPlan
import me.meeshy.ui.component.kernel.rememberPublicationKernelKeeper

/**
 * **Garder le rendu** (#22821, miroir de `KernelRenderedKeep` d'iOS) : le fichier que l'export vient d'écrire part au Kernel
 * par l'adresse du `FileProvider`, est lu, puis effacé — gardé, refusé, abandonné, ou le compte du geste sorti. L'appeler,
 * c'est faire le geste ; ce qu'elle rend reçoit le fichier. `null` : l'export a échoué ou s'est arrêté, et l'a déjà dit.
 */
@Composable
fun rememberRenderedKernelKeep(): (KeepProvenance?) -> (File?) -> Unit {
    val context = LocalContext.current
    val keeper by rememberUpdatedState(rememberPublicationKernelKeeper())
    return remember(context) {
        { provenance ->
            val keep = keeper.rendering(provenance)
            val receive: (File?) -> Unit = { file ->
                if (file != null) {
                    val address = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                    keep(address.toString(), SceneExportPlan.mimeType(file.path)) { SceneExportFiles.discard(file) }
                }
            }
            receive
        }
    }
}

/** La même garde pour les scènes d'une publication du fil, projetées au geste par la projection du lecteur. */
@Composable
fun rememberSceneKernelKeep(key: String): (scenes: List<StoryItem>, accentHex: String?, provenance: KeepProvenance?) -> Unit {
    val projector: RepostSceneViewModel = hiltViewModel()
    val export by rememberUpdatedState(rememberSceneVideoExport(key) { emptyList() })
    val keep = rememberRenderedKernelKeep()
    return remember(projector, keep) {
        { items, accentHex, provenance ->
            val accent = accentHex ?: EXPORT_FALLBACK_ACCENT
            export.renderWhole(items.map { it to projector.slideOf(it, accentHex = accent) }, keep(provenance))
        }
    }
}
