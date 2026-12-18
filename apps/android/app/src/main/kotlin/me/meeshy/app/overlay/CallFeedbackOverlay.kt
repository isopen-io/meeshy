package me.meeshy.app.overlay

import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.calls.ActiveCallSnapshotHolder
import me.meeshy.app.calls.CallFeedbackController
import me.meeshy.app.calls.CallFeedbackPrompt
import me.meeshy.app.calls.CallQualityFeedbackSheet
import me.meeshy.app.startup.AppOverlay
import me.meeshy.ui.motion.MeeshyAnimatedVisibility

/** La carte n'apparaît qu'au repos : jamais par-dessus un appel en cours ni l'écran de fin. */
internal fun callFeedbackShown(prompt: CallFeedbackPrompt?, callIsActive: Boolean): Boolean =
    prompt != null && !callIsActive

/**
 * La note d'après-appel, posée en bas de l'écran au-dessus de toute la navigation (jumelle de iOS
 * `CallFeedbackLayer`) : elle monte du bas et s'en va par le bas (un fondu court sous « Réduire les animations »),
 * ne couvre rien d'autre que sa carte et ne bloque aucun geste ailleurs.
 */
class CallFeedbackOverlay @Inject constructor(
    private val feedback: CallFeedbackController,
    private val callHolder: ActiveCallSnapshotHolder,
) : AppOverlay {
    override val order: Int = 600

    @Composable
    override fun Content(navController: NavHostController) {
        val prompt by feedback.prompt.collectAsState()
        val call by callHolder.snapshot.collectAsState()
        val shown = prompt?.takeIf { callFeedbackShown(it, callIsActive = call != null) }
        Box(Modifier.fillMaxSize().navigationBarsPadding(), contentAlignment = Alignment.BottomCenter) {
            MeeshyAnimatedVisibility(
                value = shown,
                enter = slideInVertically { it } + fadeIn(),
                exit = slideOutVertically { it } + fadeOut(),
                label = "callFeedback",
            ) { current ->
                Surface(
                    modifier = Modifier.padding(horizontal = 16.dp).padding(bottom = 88.dp).widthIn(max = 420.dp),
                    shape = MaterialTheme.shapes.extraLarge,
                    tonalElevation = 6.dp,
                    shadowElevation = 8.dp,
                ) {
                    CallQualityFeedbackSheet(
                        callId = current.callId,
                        isVideo = current.isVideo,
                        peerName = current.peerName,
                        onSubmit = feedback::submit,
                        onSkip = feedback::dismiss,
                    )
                }
            }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface CallFeedbackOverlayModule {
    @Binds
    @IntoSet
    fun bind(overlay: CallFeedbackOverlay): AppOverlay
}
