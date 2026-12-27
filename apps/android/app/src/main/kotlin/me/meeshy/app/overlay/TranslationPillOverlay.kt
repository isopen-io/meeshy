package me.meeshy.app.overlay

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalContext
import androidx.navigation.NavHostController
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.navigation.LocalAppNavigator
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.graph.StoryRoutes
import me.meeshy.app.navigation.navigateSingleTop
import me.meeshy.app.startup.AppOverlay
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.StoryViewerInitialAction
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.translation.TranslationAnnouncement
import me.meeshy.sdk.translation.TranslationPillCenter
import me.meeshy.sdk.translation.TranslationPlace
import me.meeshy.sdk.translation.TranslationQualityReporter
import me.meeshy.sdk.translation.TranslationRequestCenter
import me.meeshy.ui.component.kit.translationPillText
import me.meeshy.ui.component.kit.translationReportedText

/**
 * La pilule des traductions demandées, depuis n'importe quel écran : la toucher ouvre le contenu dans la langue demandée,
 * ou la feuille sur la rangée qui a échoué. Le rendu passe par le présentateur unique des toasts ([FeedbackToastCenter]).
 */
class TranslationPillOverlay @Inject constructor(
    private val pills: TranslationPillCenter,
    private val requests: TranslationRequestCenter,
    private val quality: TranslationQualityReporter,
    private val toasts: FeedbackToastCenter,
) : AppOverlay {
    override val order: Int = 810

    @Composable
    override fun Content(navController: NavHostController) {
        val context = LocalContext.current
        val navigator = LocalAppNavigator.current
        LaunchedEffect(pills, context) {
            pills.pills.collect { pill ->
                toasts.show(translationPillText(context, pill.tone, pill.language, pill.count), kindOf(pill.tone), onTap = pill.open)
            }
        }
        LaunchedEffect(quality, context) {
            quality.thanks.collect { toasts.show(translationReportedText(context), FeedbackToastKind.SUCCESS) }
        }
        LaunchedEffect(requests, navigator) {
            requests.placesToOpen.collect { place ->
                when (place) {
                    is TranslationPlace.Message -> navigator?.openConversation(place.conversationId, place.messageId)
                    is TranslationPlace.Post -> navController.navigateSingleTop(
                        Routes.postDetail(place.postId, showComments = place.commentId != null, commentId = place.commentId),
                    )
                    is TranslationPlace.Story -> navController.navigateSingleTop(
                        StoryRoutes.storyPost(
                            place.storyId,
                            action = StoryViewerInitialAction.COMMENTS.takeIf { place.commentId != null },
                            commentId = place.commentId,
                        ),
                    )
                }
            }
        }
    }

    private fun kindOf(tone: TranslationAnnouncement.Tone): FeedbackToastKind = when (tone) {
        TranslationAnnouncement.Tone.SUCCESS -> FeedbackToastKind.SUCCESS
        TranslationAnnouncement.Tone.WARNING -> FeedbackToastKind.WARNING
        TranslationAnnouncement.Tone.ERROR -> FeedbackToastKind.ERROR
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface TranslationPillOverlayModule {
    @Binds
    @IntoSet
    fun bind(overlay: TranslationPillOverlay): AppOverlay
}
