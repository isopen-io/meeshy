package me.meeshy.app.kernel

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.feature.kernel.R
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette

/**
 * Ce que le Kernel garde en plus des médias (#26081, miroir de `KernelKeptShelf.Folder` et `KernelKeptLabel` d'iOS). Rien n'en
 * paraît tant que ce serveur ne les garde pas. [x], [diameter] : la pastille dans le coffre, en part de son côté.
 */
internal enum class KernelKeptFolder(@StringRes val title: Int, val icon: ImageVector, val tint: Color, val x: Float, val diameter: Float) {
    CONVERSATIONS(R.string.kernel_kept_folder, MeeshyIcons.ChatBubble, MeeshyPalette.TileSaffron, x = 0f, diameter = 0.27f),
    PUBLICATIONS(R.string.kernel_bookmark_folder, MeeshyIcons.Article, MeeshyPalette.TileCoral, x = -0.27f, diameter = 0.22f),
    COMMUNITIES(R.string.route_title_communities, MeeshyIcons.GroupsFilled, MeeshyPalette.TileTeal, x = 0.27f, diameter = 0.22f),
    ;

    /** Une conversation entière ne se garde pas encore : la présentation dit « Messages ». */
    @get:StringRes
    val presentedTitle: Int get() = if (this == CONVERSATIONS) R.string.kernel_intro_kept_messages else title

    /** Le même genre, quand il a son propre code (#26896). */
    val separate: KernelSeparateFolder
        get() = when (this) {
            CONVERSATIONS -> KernelSeparateFolder.MESSAGES
            PUBLICATIONS -> KernelSeparateFolder.PUBLICATIONS
            COMMUNITIES -> KernelSeparateFolder.COMMUNITIES
        }
}

@get:StringRes
internal val KernelSeparateFolder.title: Int get() = KernelKeptFolder.entries.first { it.separate == this }.title

internal fun kernelKeptDiscTag(folder: KernelKeptFolder): String = "kernel-kept-${folder.name}"

/**
 * Une pastille au croisement des quatre dossiers : un message y range son texte, ses pièces vont dans les leurs. Une
 * publication ou une communauté n'y laisse que son lien.
 */
@Composable
internal fun KernelKeptDisc(folder: KernelKeptFolder, side: Dp, modifier: Modifier = Modifier) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .testTag(kernelKeptDiscTag(folder))
            .size(side * folder.diameter)
            .background(folder.tint, CircleShape)
            .border(side * 0.02f, MeeshyPalette.Indigo950, CircleShape),
    ) {
        Icon(folder.icon, contentDescription = null, tint = Color.White, modifier = Modifier.size(side * folder.diameter * 0.48f))
    }
}
