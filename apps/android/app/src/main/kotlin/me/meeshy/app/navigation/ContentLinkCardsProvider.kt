package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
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
import me.meeshy.app.navigation.graph.StoryRoutes
import me.meeshy.app.startup.AppLocalsProvider
import me.meeshy.app.stories.StoryViewersSheet
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.PublicationViewersAccess
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.post.PostGesture
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.post.ReaderEvents
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.linkcard.ContentCardService
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.analytics.ContentSurface
import me.meeshy.sdk.model.analytics.ImpressionSource
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.contentcard.ContentCardFlow
import me.meeshy.sdk.model.contentcard.ContentCardViewsVisibility
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.share.ShareCard
import me.meeshy.sdk.model.share.ShareCards
import me.meeshy.sdk.model.share.ShareSubject
import me.meeshy.ui.share.LocalShareLauncher
import me.meeshy.ui.share.open
import android.content.Context
import android.net.Uri
import me.meeshy.feature.feed.R as FeedR
import me.meeshy.feature.reels.R as ReelsR
import me.meeshy.feature.stories.R as StoriesR
import me.meeshy.ui.component.contentcard.ContentCardViewersSheet
import me.meeshy.ui.component.contentcard.ContentLinkCardGestureMemory
import me.meeshy.ui.component.contentcard.ContentLinkCardGestures
import me.meeshy.ui.component.contentcard.ContentLinkCards
import me.meeshy.ui.component.contentcard.LocalContentCardViewersSheet
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.contentcard.LocalContentCardScenePainter
import me.meeshy.ui.component.contentcard.LocalContentCardSoundPlayer
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import me.meeshy.ui.story.LocalSceneOpenings
import me.meeshy.ui.story.SceneOpenings

/**
 * **Toucher la carte ouvre le FLUX, jamais le détail** (#21338, iOS `ContentCardFlow`) : le post dans le Feed positionné
 * sur lui, le réel dans le lecteur de réels, la story dans le groupe de son auteur, l'humeur sur son écran. La route est
 * EMPILÉE au-dessus de la conversation : le retour système y ramène, à sa position (#21339).
 */
internal object ContentLinkRoute {
    /** Ce que l'ouverture demande : la route, et le post sur lequel le Feed se place quand c'est le Feed. */
    data class Opening(val route: String, val feedFocusPostId: String? = null)

    fun of(card: ContentCard): Opening = when (val flow = ContentCardFlow.destination(card.type, card.postId, card.author.id)) {
        is ContentCardFlow.Feed -> Opening(Routes.FEED, feedFocusPostId = flow.postId)
        is ContentCardFlow.Reels -> Opening(Routes.reels(seed = flow.postId))
        is ContentCardFlow.Stories -> Opening(
            flow.authorId?.let { Routes.story(it, flow.postId) } ?: StoryRoutes.storyPost(flow.postId),
        )
        is ContentCardFlow.Mood -> Opening(Routes.moodSpotlight(flow.postId))
    }

    /** L'adresse publique canonique du contenu (`contentWebUrl`) : celle qui part avec « Envoyer ». */
    fun publicUrl(card: ContentCard): String = ContentLinkTarget.webUrl(DeepLinkRouter.WEB_ORIGIN, card.type, card.postId)
}

/**
 * Les cartes de contenu de toute l'application : la mémoire et la relecture de [ContentCardService], et le toucher
 * qui empile le FLUX du contenu par le routeur de l'application ([AppNavigator]) au-dessus de l'écran qui le montre — le
 * retour y revient. Le toucher d'une carte de lien suivi compte son clic, comme le lien ouvert par le routeur.
 *
 * Le j'aime et le favori de la face (#21165) passent par les MÊMES chemins que le fil et le détail : l'état voulu part
 * dans la file durable ([PostRepository.setLiked], [PostRepository.setBookmarked] — hors ligne, il reste affiché et part
 * au retour du réseau) et se reflète dans le cache du fil ; la mémoire [gestureMemory] le montre sur toutes les cartes
 * du même post jusqu'à la réponse du serveur. « Envoyer » ([send]) remet la carte à la vue d'envoi Meeshy ([sendSheet]).
 */
internal class AppContentLinkCards(
    private val service: ContentCardService,
    private val appNavigator: AppNavigator?,
    private val scope: CoroutineScope,
    private val posts: PostRepository? = null,
    private val viewer: () -> MeeshyUser? = { null },
    private val gestureMemory: ContentLinkCardGestures = ContentLinkCardGestures(),
    private val sendSheet: (ContentCard) -> Unit = {},
) : ContentLinkCards {
    override fun initial(target: ContentLinkTarget): ContentLinkCardState = service.initial(target)

    override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = service.states(target)

    override fun open(card: ContentCard, target: ContentLinkTarget) {
        val navigator = appNavigator ?: return
        val opening = ContentLinkRoute.of(card)
        scope.launch { service.recordOpen(target) }
        opening.feedFocusPostId?.let(navigator.requests::requestFeedFocus)
        navigator.navigate(opening.route)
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

    override fun showsViews(card: ContentCard): Boolean = ContentCardViewsVisibility.shows(card.ownerId, viewer()?.id)

    override fun send(card: ContentCard) = sendSheet(card)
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

/** La carte de partage d'un contenu : « 🔗 {Genre} de {Auteur} : lien », la phrase des autres portes « Envoyer ». */
internal object ContentCardSend {
    fun shareCard(card: ContentCard, context: Context): ShareCard {
        val url = ContentLinkRoute.publicUrl(card)
        val author = card.author.name.takeIf { it.isNotBlank() }
        val sentence = author?.let { context.getString(sentenceOf(card.type), it, url) } ?: url
        return ShareCards.content(card.type, card.postId, title = card.text, authorId = card.author.id, url = url, messageText = sentence)
    }

    private fun sentenceOf(type: PostType): Int = when (type) {
        PostType.REEL -> ReelsR.string.share_reel_text
        PostType.STORY -> StoriesR.string.share_story_text
        PostType.POST, PostType.STATUS -> FeedR.string.share_post_text
    }
}

/**
 * Ce qu'une scène lue ouvre (#25072, #26805, #26806), par les chemins qui existent : un lien par [openUrl], comme celui d'une
 * bulle ; une publication par [cards], comme la carte d'un message ; un profil par la route du profil. Une carte montrée compte
 * UNE impression de la publication, jamais une vue.
 */
internal class AppSceneOpenings(
    private val cards: ContentLinkCards,
    private val openUrl: (String) -> Unit,
    private val openRoute: (String) -> Unit,
    private val recordImpression: (String) -> Unit,
) : SceneOpenings {
    override fun openLink(url: String) {
        SceneLink.safe(url)?.let(openUrl)
    }

    override fun openPublication(ref: SceneContentRef, card: ContentCard) = cards.open(card, ref.target)

    /** L'identifiant vient d'une charge : encodé, il ne peut désigner qu'un profil, jamais une autre route. */
    override fun openProfile(userId: String) = openRoute(Routes.profile(Uri.encode(userId)))

    override fun publicationShown(postId: String) = recordImpression(postId)
}

/** Fournit `LocalContentLinkCards` et `LocalSceneOpenings` à tout l'arbre de navigation (lot carte-de-contenu-19333). */
class ContentLinkCardsProvider @Inject constructor(
    private val service: ContentCardService,
    private val posts: PostRepository,
    private val session: SessionRepository,
    private val toasts: FeedbackToastCenter,
    private val readerEvents: ReaderEvents,
) : AppLocalsProvider {
    private val gestures = ContentLinkCardGestures()

    @Composable
    override fun Provide(content: @Composable () -> Unit) {
        val appNavigator = LocalAppNavigator.current
        val scope = rememberCoroutineScope()
        val context = LocalContext.current
        val shareLauncher = LocalShareLauncher.current
        val cards = remember(service, appNavigator, scope, shareLauncher) {
            AppContentLinkCards(service, appNavigator, scope, posts, { session.currentUser.value }, gestures) { card ->
                shareLauncher?.open(ShareSubject.Card(ContentCardSend.shareCard(card, context)))
            }
        }
        val uriHandler = LocalUriHandler.current
        val openings = remember(cards, uriHandler, appNavigator) {
            AppSceneOpenings(
                cards = cards,
                openUrl = { url -> runCatching { uriHandler.openUri(url) } },
                openRoute = { route -> appNavigator?.navigate(route) },
                recordImpression = { postId -> readerEvents.impression(postId, ImpressionSource.SHARED_LINK, ContentSurface.CITATION) },
            )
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
            LocalSceneOpenings provides openings,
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
