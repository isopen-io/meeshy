package me.meeshy.app.chat

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import me.meeshy.sdk.link.LinkPreviewFetcher

@EntryPoint
@InstallIn(SingletonComponent::class)
internal interface LinkPreviewEntryPoint {
    fun linkPreviews(): LinkPreviewFetcher
}

/**
 * Le magasin d'aperçus d'un écran. Les pages sont lues par la passerelle (#26656), qui garde l'adresse du lecteur ; hors
 * application Hilt (aperçus, tests), le magasin garde sa lecture par défaut.
 */
@Composable
internal fun rememberLinkPreviewStore(scope: CoroutineScope): LinkPreviewStore {
    val context: Context = LocalContext.current.applicationContext
    return remember {
        runCatching { EntryPointAccessors.fromApplication(context, LinkPreviewEntryPoint::class.java).linkPreviews() }
            .getOrNull()
            ?.let { LinkPreviewStore(scope, it) }
            ?: LinkPreviewStore(scope)
    }
}
