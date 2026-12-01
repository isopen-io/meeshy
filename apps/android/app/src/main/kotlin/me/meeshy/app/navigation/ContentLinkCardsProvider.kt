package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import me.meeshy.app.startup.AppLocalsProvider
import me.meeshy.app.stories.StoryViewersSheet
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.PublicationViewersAccess
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.post.PostGesture
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.linkcard.ContentCardService
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.ui.component.contentcard.ContentCardViewersSheet
import me.meeshy.ui.component.contentcard.ContentLinkCardGestureMemory
import me.meeshy.ui.component.contentcard.ContentLinkCardGestures
import me.meeshy.ui.component.contentcard.ContentLinkCards
import me.meeshy.ui.component.contentcard.LocalContentCardViewersSheet
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.contentcard.LocalContentCardScenePainter
import me.meeshy.ui.component.contentcard.LocalContentCardSoundPlayer
import me.meeshy.ui.component.contentcard.LocalContentLinkCards

/**
 * La route qu'ouvre le toucher d'une carte de contenu (#19331, #20233) : là où le contenu vit, comme iOS — la story dans
 * la visionneuse de son auteur, et sinon celle que la table unique du routeur de liens ([DeepLinkRouter]) donne à
 * l'adresse canonique du contenu (post au détail, réel au lecteur de réels, humeur en plein écran) ; jamais un
 * navigateur. Une story dont l'auteur n'est pas servi s'ouvre à son post.
 */
internal object ContentLinkRoute {
    fun of(card: ContentCard): String? {
        val author = card.author.id?.takeIf { it.isNotBlank() }
        if (card.type == PostType.STORY && author != null) return Routes.story(author, card.postId)
        return (DeepLinkRouter.action(publicUrl(card)) as? DeepLinkAction.Navigate)?.route
    }

    /** L'adresse publique canonique du contenu (`contentWebUrl`) : celle que « Copier le lien » écrit (#21175). */
    fun publicUrl(card: ContentCard): String = ContentLinkTarget.webUrl(DeepLinkRouter.WEB_ORIGIN, card.type, card.postId)
}

/**
 * Les cartes de contenu de toute l'application : la mémoire et la relecture de [ContentCardService], et le toucher
 * qui empile le contenu par le routeur de l'application ([AppNavigator]) au-dessus de l'écran qui le montre — le
 * retour y revient. Le toucher d'une carte de lien suivi compte son clic, comme le lien ouvert par le routeur.
 *
 * Le j'aime et le favori de la face (#21165) passent par les MÊMES chemins que le fil et le détail : l'état voulu part
 * dans la file durable ([PostRepository.setLiked], [PostRepository.setBookmarked] — hors ligne, il reste affiché et part
 * au retour du réseau) et se reflète dans le cache du fil ; la mémoire [gestureMemory] le montre sur toutes les cartes
 * du même post jusqu'à la réponse du serveur.
 */
internal class AppContentLinkCards(
    private val service: ContentCardService,
    private val appNavigator: AppNavigator?,
    private val scope: CoroutineScope,
    private val posts: PostRepository? = null,
    private val viewer: () -> MeeshyUser? = { null },
    private val gestureMemory: ContentLinkCardGestures = ContentLinkCardGestures(),
    private val onLinkCopied: () -> Unit = {},
) : ContentLinkCards {
    override fun initial(target: ContentLinkTarget): ContentLinkCardState = service.initial(target)

    override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = service.states(target)

    override fun open(card: ContentCard, target: ContentLinkTarget) {
        val navigator = appNavigator ?: return
        val route = ContentLinkRoute.of(card) ?: return
        scope.launch { service.recordOpen(target) }
        navigator.navigate(route)
    }

    override val gestures: StateFlow<ContentLinkCardGestureMemory> get() = gestureMemory.memory

    override fun toggleLike(card: ContentCard) {
        val wanted = gestureMemory.toggleLike(card)
        val repository = posts ?: return
        scope.launch { repository.setLiked(card.postId, wanted.isLiked) }
    }

    override fun toggleBookmark(card: ContentCard) {
        val wanted = gestureMemory.toggleBookmark(card)
        val repository = posts ?: return
        scope.launch { repository.setBookmarked(card.postId, wanted.isBookmarked) }
    }

    override fun openProfile(card: ContentCard) {
        val navigator = appNavigator ?: return
        val author = card.author.id?.takeIf { it.isNotBlank() } ?: return
        navigator.navigate(Routes.profile(author))
    }

    override fun viewsOpenViewers(card: ContentCard): Boolean = ContentCardViewersAccess.opens(card, viewer())

    override fun publicUrl(card: ContentCard): String = ContentLinkRoute.publicUrl(card)

    override fun linkCopied(card: ContentCard) = onLinkCopied()
}

/**
 * Les vues d'une carte ouvrent ses spectateurs sur MA publication quand la passerelle les sert (iOS
 * `ContentLinkCardViewModel.viewsOpenViewers`) : l'auteur du contenu lié pour une story ou une humeur, ADMIN et BIGBOSS
 * pour tout contenu. Ailleurs, elles ne sont pas une commande et le toucher ouvre la feuille.
 */
internal object ContentCardViewersAccess {
    fun opens(card: ContentCard, viewer: MeeshyUser?): Boolean {
        val isAuthor = viewer?.id?.takeIf { it.isNotBlank() }?.let { it == card.ownerId } ?: false
        return PublicationViewersAccess.mayList(card.type.name, isAuthor, viewer?.role)
    }
}

/** Fournit `LocalContentLinkCards` à tout l'arbre de navigation (lot carte-de-contenu-19333). */
class ContentLinkCardsProvider @Inject constructor(
    private val service: ContentCardService,
    private val posts: PostRepository,
    private val session: SessionRepository,
    private val toasts: FeedbackToastCenter,
) : AppLocalsProvider {
    private val gestures = ContentLinkCardGestures()

    @Composable
    override fun Provide(content: @Composable () -> Unit) {
        val appNavigator = LocalAppNavigator.current
        val scope = rememberCoroutineScope()
        val context = LocalContext.current
        val cards = remember(service, appNavigator, scope) {
            AppContentLinkCards(service, appNavigator, scope, posts, { session.currentUser.value }, gestures) {
                toasts.show(context.getString(UiR.string.content_card_link_copied), FeedbackToastKind.SUCCESS)
            }
        }
        LaunchedEffect(posts) {
            posts.gestureRefusals.collect { refusal ->
                when (refusal.gesture) {
                    PostGesture.LIKE -> if (gestures.refuseLike(refusal.postId)) {
                        toasts.show(context.getString(UiR.string.content_card_like_failure), FeedbackToastKind.ERROR)
                    }
                    PostGesture.BOOKMARK -> gestures.refuseBookmark(refusal.postId)
                }
            }
        }
        CompositionLocalProvider(
            LocalContentLinkCards provides cards,
            LocalContentCardScenePainter provides contentCardScenePainter,
            LocalContentCardSoundPlayer provides contentCardSoundPlayer,
            LocalContentCardViewersSheet provides contentCardViewersSheet,
            content = content,
        )
    }
}

/** La feuille des spectateurs, celle des stories et du détail d'un post. */
private val contentCardViewersSheet: ContentCardViewersSheet = { card, accentHex, onDismiss ->
    StoryViewersSheet(storyId = card.postId, accentHex = accentHex.removePrefix("#"), onDismiss = onDismiss)
}

@Module
@InstallIn(SingletonComponent::class)
abstract class ContentLinkCardsModule {
    @Binds
    @IntoSet
    abstract fun bindContentLinkCardsProvider(provider: ContentLinkCardsProvider): AppLocalsProvider
}
