package me.meeshy.app.chat

import android.content.Context
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import me.meeshy.app.chat.share.ShareCopies
import me.meeshy.app.chat.share.ShareSheetEffect
import me.meeshy.app.chat.share.ShareSheetHostCallbacks
import me.meeshy.app.chat.share.ShareSheetScreen
import me.meeshy.app.chat.share.ShareSheetViewModel
import me.meeshy.app.chat.share.ShareThumbnailDecoder
import me.meeshy.app.chat.share.ShareThumbnailLoader
import me.meeshy.app.chat.share.ShareToastViewModel
import me.meeshy.app.chat.share.commands
import me.meeshy.feature.chat.R
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.share.ShareMedia
import me.meeshy.sdk.model.share.SharePieceKind
import me.meeshy.sdk.model.share.ShareRequest
import me.meeshy.sdk.model.share.ShareSubject
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **L'hôte d'application de la feuille de partage unique** (#13474, #13477, #15688) : la même feuille que la
 * porte « message » du fil, hors du fil. Une feuille (jamais un écran empilé) : Annuler en tête, glissé vers le
 * bas pour la fermer. [onOpenConversation] sert « Envoyé à X · Ouvrir ».
 */
@Composable
fun AppShareSheetHost(
    subject: ShareSubject,
    onDismiss: () -> Unit,
    onOpenConversation: (conversationId: String) -> Unit,
    modifier: Modifier = Modifier,
    accentColor: Color = MeeshyPalette.Indigo500,
) {
    val viewModel: ShareSheetViewModel = hiltViewModel()
    LaunchedEffect(subject) { viewModel.bind(ShareRequest.of(subject)) }
    DisposableEffect(viewModel) { onDispose { viewModel.reset() } }
    ShareSheetSurface(viewModel, onDismiss, onOpenConversation, accentColor, modifier, announce = null)
}

/**
 * Le partage entrant (`ACTION_SEND` / `ACTION_SEND_MULTIPLE`, #13476), montré dès l'intent lu (#26812) : [pieces] ont leur
 * tuile tout de suite, leur copie les rejoint ensuite, et les destinataires se choisissent pendant ce temps. [text] est le
 * texte ou le lien joint, [notices] ce que le partage a laissé derrière lui (#13585). L'activité de partage se ferme sur
 * l'envoi : « Envoyé à X » se dit donc hors de la pile de toasts de l'application.
 */
@Composable
fun ArrivingShareSheetHost(
    text: String?,
    pieces: List<IncomingSharePiece>,
    notices: List<String>,
    onDismiss: () -> Unit,
    onOpenConversation: (conversationId: String) -> Unit,
    /** Les clés des pièces que la feuille montre encore : la copie d'une pièce retirée n'a plus lieu d'être. */
    onKept: (keys: Set<String>) -> Unit,
    modifier: Modifier = Modifier,
    accentColor: Color = MeeshyPalette.Indigo500,
    /** « Modifier dans le studio » les pièces encore montrées, par leur adresse d'origine ; absent, rien n'est offert. */
    onEditInStudio: ((sources: List<Uri>) -> Unit)? = null,
    /** Un envoi a été tenté depuis la feuille : l'hôte ne doit plus effacer les copies qu'il a préparées (Annuler n'a plus de sens). */
    onSendAttempted: () -> Unit = {},
    /** « Ajouter au Kernel » le texte et les fichiers encore montrés (#26192) ; absent, rien n'est offert. */
    onKeepInKernel: ((text: String?, items: List<MediaUploadItem>) -> Unit)? = null,
) {
    val viewModel: ShareSheetViewModel = hiltViewModel()
    val kept by rememberUpdatedState(onKept)
    LaunchedEffect(text, pieces, notices) { viewModel.bindArriving(text, pieces, notices) }
    LaunchedEffect(viewModel) { viewModel.keptIncoming.collect { keys -> kept(keys) } }
    val edit: (() -> Unit)? = onEditInStudio?.let { open -> { open(viewModel.remainingSources()) } }
    ShareSheetSurface(viewModel, onDismiss, onOpenConversation, accentColor, modifier, edit, ::toast, onSendAttempted, onKeepInKernel)
}

private fun toast(context: Context, message: String) = Toast.makeText(context, message, Toast.LENGTH_SHORT).show()

/**
 * Des fichiers déjà copiés dans le cache privé, à envoyer : même feuille, mêmes destinataires, plusieurs en un envoi.
 * [announce] dit « Envoyé à X » quand l'hôte n'a pas la pile de toasts de l'application.
 */
@Composable
fun IncomingShareSheetHost(
    text: String?,
    items: List<MediaUploadItem>,
    onDismiss: () -> Unit,
    onOpenConversation: (conversationId: String) -> Unit,
    modifier: Modifier = Modifier,
    accentColor: Color = MeeshyPalette.Indigo500,
    announce: ((Context, String) -> Unit)? = ::toast,
    /** À qui reviennent [items] : à la feuille, ou à un hôte qui les garde après elle et les lui prête. */
    copies: ShareCopies = ShareCopies.Owned,
) {
    val viewModel: ShareSheetViewModel = hiltViewModel()
    LaunchedEffect(text, items) { viewModel.bindIncoming(text, items, owner = copies) }
    DisposableEffect(viewModel, copies) { onDispose { viewModel.closeIncoming(copies) } }
    ShareSheetSurface(viewModel, onDismiss, onOpenConversation, accentColor, modifier, announce = announce)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ShareSheetSurface(
    viewModel: ShareSheetViewModel,
    onDismiss: () -> Unit,
    onOpenConversation: (String) -> Unit,
    accentColor: Color,
    modifier: Modifier,
    onEditInStudio: (() -> Unit)? = null,
    announce: ((Context, String) -> Unit)?,
    onSendAttempted: () -> Unit = {},
    onKeepInKernel: ((String?, List<MediaUploadItem>) -> Unit)? = null,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val sendAttempted = state.sheet.isSending || state.sheet.hasSent
    LaunchedEffect(sendAttempted) { if (sendAttempted) onSendAttempted() }
    val toasts: ShareToastViewModel = hiltViewModel()
    val context = LocalContext.current
    val haptics = rememberMeeshyHaptics()
    val dismiss by rememberUpdatedState(onDismiss)
    val sentTo = state.sheet.firstServed
    val sentMessage = sentTo?.let { context.getString(R.string.share_toast_sent_to, it.recipient.title) }
    val toastMessage by rememberUpdatedState(sentMessage)
    val servedConversationId by rememberUpdatedState(sentTo?.conversationId)
    LaunchedEffect(viewModel) {
        viewModel.effects.collect { effect ->
            when (effect) {
                ShareSheetEffect.AutoClose -> {
                    haptics.success()
                    delay(ShareSheetEffect.AUTO_CLOSE_DELAY_MILLIS)
                    toastMessage?.let { message ->
                        val open = servedConversationId?.let { id -> { onOpenConversation(id) } }
                        if (announce != null) announce(context, message) else toasts.announce(message, open)
                    }
                    dismiss()
                }
            }
        }
    }
    if (state.subject == null) return
    val commands = remember(viewModel) { viewModel.commands() }
    // Un envoi tenté libère les copies quand il finit : le Kernel ne pourrait plus les lire.
    val keep = onKeepInKernel?.takeUnless { sendAttempted }
    val host = remember(onDismiss, onEditInStudio, keep, viewModel) {
        ShareSheetHostCallbacks(
            onDismiss = onDismiss,
            onEditInStudio = onEditInStudio,
            onKeepInKernel = keep?.let { give ->
                {
                    val (text, items) = viewModel.remainingIncoming()
                    give(text, items)
                }
            },
        )
    }
    val loader = remember(viewModel, context) { thumbnailLoaderOf(viewModel, context) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MeeshyTheme.tokens.backgroundPrimary,
        modifier = modifier,
    ) {
        ShareSheetScreen(state, accentColor, commands, host, loader, Modifier.navigationBarsPadding())
    }
}

/** La vignette vient de la copie, sinon de l'adresse d'origine : elle n'attend pas que la copie finisse. */
private fun thumbnailLoaderOf(viewModel: ShareSheetViewModel, context: Context): ShareThumbnailLoader = { media: ShareMedia, maxPixels: Int ->
    val address = viewModel.thumbnailFile(media)?.let(Uri::fromFile) ?: viewModel.thumbnailSource(media)
    address?.let { ShareThumbnailDecoder.load(context, it, SharePieceKind.of(media.mimeType), maxPixels) }
}
