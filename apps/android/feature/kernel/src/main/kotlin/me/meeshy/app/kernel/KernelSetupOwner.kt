package me.meeshy.app.kernel

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.core.kernel.screen.KernelAlertAddress
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.session.SessionRepository

/**
 * Ce que l'assistant sait de la personne : les mots que son code ne doit pas contenir, et l'adresse, masquée, où partent
 * les alertes. Rien n'en sort de l'appareil.
 */
@Immutable
internal data class KernelSetupOwner(val personalWords: List<String> = emptyList(), val alertAddress: String? = null) {
    companion object {
        fun of(user: MeeshyUser?): KernelSetupOwner = KernelSetupOwner(
            personalWords = listOfNotNull(user?.username, user?.firstName, user?.lastName),
            alertAddress = KernelAlertAddress.masked(user?.email),
        )
    }
}

/** Posé par un hôte qui connaît déjà la personne ; sinon la session de l'application le dit. */
internal val LocalKernelSetupOwner = staticCompositionLocalOf<KernelSetupOwner?> { null }

@EntryPoint
@InstallIn(SingletonComponent::class)
internal interface KernelSetupEntryPoint {
    fun sessionRepository(): SessionRepository
}

@Composable
internal fun kernelSetupOwner(): KernelSetupOwner {
    LocalKernelSetupOwner.current?.let { return it }
    val context = LocalContext.current
    val user by remember(context) { sessionOf(context)?.currentUser ?: MutableStateFlow(null) }.collectAsStateWithLifecycle()
    return remember(user) { KernelSetupOwner.of(user) }
}

/** Nul dans une application sans graphe Hilt (un écran monté seul) : la règle personnelle n'a alors personne à qui se rapporter. */
private fun sessionOf(context: Context): SessionRepository? = try {
    EntryPointAccessors.fromApplication(context.applicationContext, KernelSetupEntryPoint::class.java).sessionRepository()
} catch (_: IllegalStateException) {
    null
}
