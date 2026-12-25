package me.meeshy.app.feed

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf

/**
 * Le média que le carrousel d'une carte MONTRE, pour « ce média » de « Ajouter au Kernel » (#24654). Ce n'est pas un état
 * observable : la carte ne se recompose jamais à la pagination, son menu ne le lit qu'au toucher.
 */
internal class PostShownMedia {
    var mediaId: String? = null
}

internal val LocalPostShownMedia = staticCompositionLocalOf<PostShownMedia?> { null }

@Composable
internal fun ProvidePostShownMedia(postId: String, content: @Composable () -> Unit) {
    val shown = remember(postId) { PostShownMedia() }
    CompositionLocalProvider(LocalPostShownMedia provides shown, content = content)
}
