package me.meeshy.app.kernel

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.KernelNameLaw

/**
 * Le nom d'un élément partout où il se dit — grille, liste, visionneuse, recherche — et celui sous lequel il part (#26578,
 * iOS `KernelManifest.shownName`) : celui qu'une personne a choisi, sinon son genre et l'instant de son ajout.
 */
internal class KernelShownNames(private val labels: KernelKeepLabels) {
    fun of(manifest: KernelManifest): String =
        KernelNameLaw.shown(manifest.name, manifest.mimeType) { "${labels.untitled(it)} ${labels.stamp(manifest.addedAtEpochMillis)}" }
}

/** Dans la langue de l'écran : elle change, les noms se redisent. */
@Composable
internal fun rememberKernelShownNames(): KernelShownNames {
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    return remember(context, configuration) { KernelShownNames(ContextKernelKeepLabels(context)) }
}

@Composable
internal fun shownName(manifest: KernelManifest): String {
    val names = rememberKernelShownNames()
    return remember(names, manifest.name, manifest.mimeType, manifest.addedAtEpochMillis) { names.of(manifest) }
}
