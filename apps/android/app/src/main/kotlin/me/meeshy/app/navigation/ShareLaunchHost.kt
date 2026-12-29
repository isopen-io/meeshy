package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import me.meeshy.app.chat.AppShareSheetHost
import me.meeshy.app.chat.UniversalComposerHost
import me.meeshy.app.settings.LocationSharingSettingsSheet
import me.meeshy.app.chat.export.CommentCardExportSheet
import me.meeshy.app.feed.CommentCardExporter
import me.meeshy.app.feed.LocalCommentCardExporter
import me.meeshy.app.feed.LocalPostSceneCardRenderer
import me.meeshy.app.feed.LocalPostSceneExportRenderer
import me.meeshy.app.feed.LocalPostCardImager
import me.meeshy.app.feed.LocalPostSceneReaderRenderer
import me.meeshy.app.feed.LocalReelSceneRenderer
import me.meeshy.app.feed.LocalRepostSceneRenderer
import me.meeshy.app.feed.LocalSceneItemExportHost
import me.meeshy.app.feed.LocalStoryOpener
import me.meeshy.app.feed.PostSceneExportRenderer
import me.meeshy.app.feed.PostCardImager
import me.meeshy.app.feed.PostImagerRequest
import me.meeshy.app.feed.PostSceneReaderRenderer
import me.meeshy.app.feed.ReelSceneRenderer
import me.meeshy.app.feed.RepostSceneRenderer
import me.meeshy.app.feed.SceneItemExportHost
import me.meeshy.app.stories.PostSceneCard
import me.meeshy.app.stories.PostSceneExportMenu
import me.meeshy.app.stories.PostSceneReaderScene
import me.meeshy.app.stories.ReelCardScene
import me.meeshy.app.stories.RepostSceneCard
import me.meeshy.app.stories.rememberSceneCardRender
import me.meeshy.app.chat.export.SceneCardExportSheet
import me.meeshy.app.chat.export.SceneCardRender
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.File
import me.meeshy.app.stories.rememberStoryItemExport
import me.meeshy.sdk.model.share.ShareSubject
import me.meeshy.ui.component.composer.LocalUniversalComposer
import me.meeshy.ui.component.composer.ComposerStickerPage
import me.meeshy.ui.component.composer.LocalComposerKernelPage
import me.meeshy.ui.component.composer.LocalComposerStickerPage
import me.meeshy.app.stories.ConversationStickerPage
import me.meeshy.app.stories.ConversationStickerPainter
import me.meeshy.app.stories.ConversationStickerPainterHost
import me.meeshy.ui.component.composer.UniversalComposer
import me.meeshy.ui.component.export.ExportAnnouncer
import me.meeshy.ui.component.export.ExportAnnouncerHost
import me.meeshy.ui.component.export.ImagerPresence
import me.meeshy.ui.component.export.LocalExportAnnouncer
import me.meeshy.ui.component.export.LocalImagerPresence
import me.meeshy.ui.share.LocalShareLauncher
import me.meeshy.ui.share.ShareLauncher
import me.meeshy.ui.story.LocalSceneCardReading
import me.meeshy.ui.story.sceneReading

private const val POST_CARD_RENDER_KEY = "post-card-render"

/**
 * **La racine de la feuille de partage unique** (#13474) : fournit [LocalShareLauncher] à toute l'application
 * et monte LA feuille quand une porte (story, post, réel, profil, lien) y pose son [ShareSubject]. L'état
 * « quelle feuille est ouverte » est lu ICI seulement — l'ouvrir ou la fermer ne recompose pas `MeeshyApp`.
 * « Envoyé à X · Ouvrir » ouvre la conversation servie.
 */
@Composable
fun ShareLaunchHost(
    navController: NavHostController,
    shareState: ShareSheetHostState = hiltViewModel<ShareSheetHostViewModel>().state,
    content: @Composable () -> Unit,
) {
    val pending by shareState.pending.collectAsStateWithLifecycle()
    val launcher = remember(shareState) { ShareLauncher { subject, onDismissed -> shareState.present(subject, onDismissed) } }
    // Ouvrir une conversation, par la feuille ou par n'importe quelle porte, ferme la feuille de partage.
    LaunchedEffect(navController, shareState) {
        navController.currentBackStackEntryFlow.collect { entry ->
            if (entry.destination.route == Routes.CHAT) shareState.dismiss()
        }
    }
    // La scène d'une story reposté se dessine dans le fil par le lecteur du module des stories (#13654).
    val repostScene: RepostSceneRenderer = remember { { item, author, live, open, modifier -> RepostSceneCard(item, author, live, open, modifier) } }
    // La scène d'un réel remplit sa carte (iOS `ReelCardSceneBackdrop`), au lieu de la carte 9:16 d'une story. Elle n'ouvre rien : son
    // toucher ouvre le réel ; une publication qu'elle montre compte quand même (iOS `SceneOpeningsMount(opens: false)`).
    val reelScene: ReelSceneRenderer = remember { { item, accent, live, muted, modifier -> ReelCardScene(item, accent, live, modifier, muted = muted, reading = sceneReading(opens = false)) } }
    // La scène d'un post a le cadre d'un réel et le sol d'une story : sans fond déclaré, le dégradé de son auteur (#14223).
    val postSceneCard: ReelSceneRenderer = remember { { item, accent, live, muted, modifier -> PostSceneCard(item, accent, live, modifier, muted = muted, reading = LocalSceneCardReading.current) } }
    // Une scène de post touchée s'ouvre en plein écran, entière et sonore (iOS `PostSceneCardContainer`).
    val postSceneReader: PostSceneReaderRenderer = remember { { item, accent, playing, modifier -> PostSceneReaderScene(item, accent, playing, modifier) } }
    // Son menu « … » exporte le post entier, toutes ses scènes, par le moteur d'export des stories (#13896).
    val postSceneExport: PostSceneExportRenderer = remember { { scenes, accent, modifier, onImager -> PostSceneExportMenu(scenes, accent, modifier, onImager) } }
    // Le média d'un commentaire, ouvert en plein écran, s'image et sort entier par ce même moteur (#13915).
    val sceneItemExport: SceneItemExportHost = remember { { key -> rememberStoryItemExport(key) } }
    // Tout « Imager » d'un post, d'un réel ou d'une story ouvre l'atelier de carte ; une œuvre composée y arrive rendue (#16393).
    val sceneRender = rememberSceneCardRender(POST_CARD_RENDER_KEY)
    var imaging by remember { mutableStateOf<PostImagerRequest?>(null) }
    var sceneCard by remember { mutableStateOf<SceneCardRender?>(null) }
    val postCardImager: PostCardImager = remember(sceneRender) {
        { request ->
            imaging = request
            sceneCard = if (request.rendersScene) SceneCardRender.Pending else null
            val rendered: (File?) -> Unit = { file ->
                if (imaging?.key == request.key) sceneCard = file?.let { SceneCardRender.Ready(it.path) } ?: SceneCardRender.Failed
            }
            val own = request.render
            val scenes = request.scenes
            if (own != null) own(rendered) else if (scenes != null) sceneRender(scenes.items, scenes.accentHex, rendered)
        }
    }
    // « Imager » un commentaire peint sa carte par l'atelier des conversations, que le fil ne connaît pas (#13922).
    val commentCardExport: CommentCardExporter = remember { { key, card, onDismiss -> CommentCardExportSheet(key, card, onDismiss) } }
    // Les commentaires s'écrivent dans le composeur des conversations, réglé pour un commentaire (#14265).
    val universalComposer: UniversalComposer = remember { { spec, modifier -> UniversalComposerHost(spec, modifier, locationSettingsSheet = { accent, onDismiss -> LocationSharingSettingsSheet(accent = accent, onDismiss = onDismiss) }) } }
    // Son onglet Stickers montre ceux de la scène des stories, que la conversation ne connaît pas (#14320, #24440).
    val stickerPainter = remember { ConversationStickerPainter() }
    val composerStickerPage: ComposerStickerPage = remember(stickerPainter) { { current, onPick -> ConversationStickerPage(current, stickerPainter, onPick) } }
    // Toucher une story republiée l'ouvre en plein écran, comme iOS : le lecteur de stories de son auteur, pas la fiche du post.
    // La fin d'un export (compositeur, « Imager ») s'annonce ici, une fois pour l'application : elle survit à l'écran qui l'a dite (#14557).
    val exportAnnouncer = remember { ExportAnnouncer() }
    val imagerPresence = remember { ImagerPresence() }
    val openStory: (String, String) -> Unit = remember(navController) { { authorId, storyId -> navController.navigateSingleTop(Routes.story(authorId, storyId)) } }
    CompositionLocalProvider(
        LocalShareLauncher provides launcher,
        LocalRepostSceneRenderer provides repostScene,
        LocalReelSceneRenderer provides reelScene,
        LocalPostSceneCardRenderer provides postSceneCard,
        LocalPostSceneReaderRenderer provides postSceneReader,
        LocalPostSceneExportRenderer provides postSceneExport,
        LocalSceneItemExportHost provides sceneItemExport,
        LocalPostCardImager provides postCardImager,
        LocalCommentCardExporter provides commentCardExport,
        LocalStoryOpener provides openStory,
        LocalUniversalComposer provides universalComposer,
        LocalComposerStickerPage provides composerStickerPage,
        LocalComposerKernelPage provides rememberComposerKernelPage(navController),
        LocalExportAnnouncer provides exportAnnouncer,
        LocalImagerPresence provides imagerPresence,
    ) {
        content()
        ConversationStickerPainterHost(stickerPainter)
        imaging?.let { request ->
            SceneCardExportSheet(request.key, request.card, sceneCard, onDismiss = {
                imaging = null
                sceneCard = null
            })
        }
    }
    ExportAnnouncerHost(exportAnnouncer)
    pending?.let { share ->
        AppShareSheetHost(
            subject = share.subject,
            onDismiss = shareState::dismiss,
            onOpenConversation = rememberRootConversationOpener(navController),
        )
    }
}
