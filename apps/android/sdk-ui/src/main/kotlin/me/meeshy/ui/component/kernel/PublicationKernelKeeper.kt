package me.meeshy.ui.component.kernel

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import me.meeshy.core.kernel.keep.KernelKeepAddress
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.sdk.model.KeepProvenance
import me.meeshy.sdk.model.PublicationKeepMedia
import me.meeshy.sdk.model.PublicationKernelKeep
import me.meeshy.ui.R
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce qu'un média de publication demande au Kernel ; une adresse qui n'est pas du réseau n'en est pas une. */
public fun PublicationKeepMedia.kernelKeepRequest(): KernelKeepRequest? = KernelKeepRequest(
    url = url,
    source = KernelKeepSource.PUBLICATION,
    name = name,
    mimeType = mimeType,
    width = width,
    height = height,
    durationMs = durationMs,
    provenance = provenance,
).takeIf { KernelKeepAddress.isFetchable(url) }

/**
 * « Ajouter au Kernel » du « ⋯ » d'une publication, d'un réel ou d'une story (#24654) : une publication à plusieurs médias
 * dont l'hôte sait lequel il montre demande d'abord « la publication ou ce média » ; sinon elle part en entier. Un média
 * dont l'adresse ne se lit pas ferme la garde ENTIÈRE : « la publication » ne se dit jamais d'une partie.
 */
@Stable
public class PublicationKernelKeeper internal constructor(private val keeping: KernelKeeping, private val isAvailable: Boolean) {
    /** Ce que le choix ouvert propose ; `null` : aucun choix à l'écran. */
    public var asking: PublicationKernelKeep? by mutableStateOf(null)
        private set

    public fun offers(keep: PublicationKernelKeep?): Boolean = isAvailable && keep != null && requests(keep.whole) != null

    public fun tap(keep: PublicationKernelKeep) {
        if (keep.asksFirst) asking = keep else send(keep.whole)
    }

    /** Le Kernel est là : le RENDU d'une œuvre dont l'auteur le permet peut s'y garder (#22821). */
    public val offersRendered: Boolean get() = isAvailable

    /**
     * Le geste qui LANCE un rendu : ce qu'il rend prend le fichier une fois écrit, à une adresse `content:` de Meeshy, et le
     * garde chez le compte du geste. Le fichier est lu, puis `release` l'efface ; une adresse illisible l'efface aussitôt.
     * [isStillPermitted] relit la permission au serveur juste avant de garder : `false`, rien n'est gardé ; elle lève quand elle ne se lit pas.
     */
    public fun rendering(
        provenance: KeepProvenance? = null,
        isStillPermitted: suspend () -> Boolean,
    ): (address: String, mimeType: String, release: () -> Unit) -> Unit {
        if (!isAvailable) return { _, _, release -> release() }
        val keep = keeping.gesture()
        return { address, mimeType, release ->
            if (KernelKeepAddress.isOnDevice(address)) {
                val rendered = KernelKeepRequest(
                    url = address, source = KernelKeepSource.PUBLICATION, mimeType = mimeType, release = release,
                    provenance = provenance, isStillPermitted = isStillPermitted,
                )
                keep(listOf(rendered))
            } else {
                release()
            }
        }
    }

    public fun choose(choice: PublicationKernelKeep.Choice) {
        val keep = asking ?: return
        asking = null
        send(keep.medias(choice))
    }

    public fun dismiss() {
        asking = null
    }

    private fun send(medias: List<PublicationKeepMedia>) {
        requests(medias)?.let(keeping::keep)
    }

    private fun requests(medias: List<PublicationKeepMedia>): List<KernelKeepRequest>? =
        medias.mapNotNull { it.kernelKeepRequest() }.takeIf { it.isNotEmpty() && it.size == medias.size }
}

/** Le verbe d'une publication et son choix, posé par l'hôte à côté de son menu : le menu se referme, le choix reste. */
@Composable
public fun rememberPublicationKernelKeeper(): PublicationKernelKeeper {
    val keeping = LocalKernelKeep.current
    val offered = kernelKeepOffered()
    val keeper = remember(keeping, offered) { PublicationKernelKeeper(keeping, offered) }
    keeper.asking?.let { keep -> PublicationKernelKeepChoice(keep, onChoose = keeper::choose, onDismiss = keeper::dismiss) }
    return keeper
}

@Composable
private fun PublicationKernelKeepChoice(
    keep: PublicationKernelKeep,
    onChoose: (PublicationKernelKeep.Choice) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.kernel_keep_choice_title)) },
        text = {
            Column {
                ChoiceRow(stringResource(R.string.kernel_keep_choice_whole, keep.whole.size)) { onChoose(PublicationKernelKeep.Choice.WHOLE) }
                keep.shownPosition?.let { position ->
                    ChoiceRow(stringResource(R.string.kernel_keep_choice_shown, position, keep.whole.size)) { onChoose(PublicationKernelKeep.Choice.SHOWN) }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

@Composable
private fun ChoiceRow(label: String, onClick: () -> Unit) {
    Text(
        text = label,
        style = MaterialTheme.typography.bodyLarge,
        color = MeeshyTheme.tokens.textPrimary,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = MeeshySpacing.md),
    )
}
