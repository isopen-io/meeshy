package me.meeshy.app.kernel

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.core.kernel.kept.KernelKeptAuthor
import me.meeshy.core.kernel.kept.KernelKeptLinks
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.kept.KernelKeptText
import me.meeshy.core.kernel.vault.KernelKeptEntry
import me.meeshy.core.kernel.vault.KernelKeptOpening
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.bubble.RichMessageText
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionSize
import me.meeshy.ui.component.kit.MeeshyNote
import me.meeshy.ui.component.kit.MeeshyNoteLead
import me.meeshy.ui.component.kit.MeeshyStateArt
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Un message gardé, en entier (#26055, miroir de `KernelKeptReaderView` d'iOS), sans rien demander au serveur d'où il vient :
 * l'original peut avoir disparu, la copie se lit. Tout reste en mémoire et part avec lui. [onDelete] `null` : on lit seulement.
 */
@Composable
internal fun KernelKeptReader(entry: KernelKeptEntry, actions: KernelKeptActions, onClose: () -> Unit, onDelete: (() -> Unit)?) {
    BackHandler(onBack = onClose)
    var attempt by remember(entry.id) { mutableIntStateOf(0) }
    var opening by remember(entry.id) { mutableStateOf<KernelKeptOpening?>(null) }
    var asksDelete by remember { mutableStateOf(false) }
    var shown by remember(entry.id) { mutableStateOf<KernelKeptPiece?>(null) }
    LaunchedEffect(entry.id, attempt) {
        opening = null
        opening = actions.open(entry) ?: return@LaunchedEffect onClose()
    }
    MeeshyBackground {
        Column(modifier = Modifier.fillMaxSize().hiddenBehind(shown != null)) {
            ReaderBar(onClose, onDelete?.let { { asksDelete = true } })
            when (val current = opening) {
                null -> KernelKeptPlaceholders()
                is KernelKeptOpening.Opened -> KernelKeptMessageView(
                    message = current.content.message,
                    languages = remember(current) { actions.languages() },
                    isDeposit = entry.isDeposit,
                    read = { piece, progress -> actions.bytes(current.content, piece, progress) },
                    onOpen = { shown = it },
                    exit = { KernelOpenConversationButton(current.content.message.ref, actions) },
                )
                KernelKeptOpening.Newer, is KernelKeptOpening.Link -> ReaderState(R.string.kernel_kept_newer, R.string.kernel_close, onClose)
                KernelKeptOpening.Unreadable -> ReaderState(R.string.kernel_kept_unreadable, R.string.kernel_close, onClose)
                is KernelKeptOpening.Failed -> ReaderState(R.string.kernel_kept_open_failed, R.string.kernel_retry) { attempt += 1 }
            }
        }
        val contents = (opening as? KernelKeptOpening.Opened)?.content
        val piece = shown
        if (contents != null && piece != null) {
            KernelViewer(
                id = "${contents.id}@${piece.offset}",
                piece = piece,
                read = { asked, progress -> actions.bytes(contents, asked, progress) },
                onClose = { shown = null },
            )
        }
    }
    if (asksDelete && onDelete != null) {
        KernelKeptDeleteQuestion(
            onDelete = {
                asksDelete = false
                onDelete()
            },
            onDismiss = { asksDelete = false },
        )
    }
}

@Composable
private fun ReaderBar(onClose: () -> Unit, onDelete: (() -> Unit)?) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.xs)) {
        Text(
            text = stringResource(R.string.kernel_kept_kind_text),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        if (onDelete != null) {
            IconButton(onClick = onDelete) { Icon(MeeshyIcons.Delete, contentDescription = stringResource(R.string.kernel_takeOut), tint = MeeshyTheme.tokens.error) }
        }
        IconButton(onClick = onClose) { Icon(MeeshyIcons.Close, contentDescription = stringResource(R.string.kernel_close), tint = MeeshyTheme.tokens.textPrimary) }
    }
}

@Composable
private fun ReaderState(title: Int, action: Int, onAction: () -> Unit) {
    MeeshyStateBlock(
        kind = MeeshyStateBlockKind.Error,
        title = stringResource(title),
        primary = MeeshyStateBlockAction(stringResource(action), perform = onAction),
        art = MeeshyStateArt.None,
        modifier = Modifier.fillMaxSize(),
    )
}

/** Qui, à quoi il répondait, ce qu'il disait, ses pièces, puis la date de la copie. */
@Composable
internal fun KernelKeptMessageView(
    message: KernelKeptMessage,
    languages: List<String>,
    isDeposit: Boolean,
    read: KernelKeptRead,
    onOpen: (KernelKeptPiece) -> Unit,
    exit: @Composable () -> Unit = {},
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(MeeshySpacing.lg).navigationBarsPadding(),
    ) {
        KeptAuthorHeader(message.author, message.sentAt)
        message.forward?.let {
            val from = it.author?.let { author -> stringResource(R.string.kernel_kept_forwarded_from, author) } ?: stringResource(R.string.kernel_kept_forwarded)
            MeeshyNote(from, lead = MeeshyNoteLead.Icon(MeeshyIcons.ForwardMessage))
        }
        message.quote?.let { KernelKeptQuoteView(it) }
        message.sticker?.takeIf { message.pieces.isEmpty() }?.let { KernelKeptStickerView(it) }
        KernelKeptPieces(message, languages, read, onOpen)
        message.text?.takeIf { message.poll == null && message.sticker == null }?.let { KeptText(it, languages) }
        message.poll?.let { KernelKeptPollView(it) }
        message.place?.let { KernelKeptPlaceView(it) }
        KeptDates(message, isDeposit)
        exit()
    }
}

@Composable
private fun KeptDates(message: KernelKeptMessage, isDeposit: Boolean) = Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
    message.editedAt?.let { KeptDetail(stringResource(R.string.kernel_kept_editedOn, keptInstant(it))) }
    KeptDetail(stringResource(R.string.kernel_kept_keptOn, keptInstant(message.keptAt)))
    if (isDeposit) KeptDetail(stringResource(R.string.kernel_item_addedWithoutCode))
}

@Composable
private fun KeptAuthorHeader(author: KernelKeptAuthor, sentAt: String) {
    val name = author.displayName.ifBlank { stringResource(R.string.kernel_kept_author_unknown) }
    val sent = stringResource(R.string.kernel_kept_sentOn, keptInstant(sentAt))
    val detail = if (author.isGuest == true) "${stringResource(R.string.kernel_kept_author_guest)} · $sent" else sent
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        modifier = Modifier.semantics(mergeDescendants = true) {},
    ) {
        KeptPortrait(author, name)
        Column {
            Text(text = name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary)
            KeptDetail(detail)
        }
    }
}

/** Le visage gardé avec le message, sinon sa première lettre. */
@Composable
private fun KeptPortrait(author: KernelKeptAuthor, name: String) {
    val portrait = keptPreview(remember(author) { author.avatar?.bytes() })
    if (portrait == null) {
        MeeshyMedallion(value = name.substring(0, name.offsetByCodePoints(0, 1)).uppercase())
    } else {
        Image(
            bitmap = portrait,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(MeeshyMedallionSize.S44.diameterDp.dp).clip(CircleShape).testTag(KEPT_PORTRAIT_TAG),
        )
    }
}

internal const val KEPT_PORTRAIT_TAG = "kernel-kept-portrait"

@Composable
private fun KeptText(kept: KernelKeptText, languages: List<String>) {
    var showsOriginal by remember(kept) { mutableStateOf(false) }
    val served = remember(kept, languages) { kept.served(languages) }
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        KernelKeptWords(if (showsOriginal) kept.content else served)
        if (served != kept.content) KernelKeptOriginalToggle(showsOriginal) { showsOriginal = !showsOriginal }
    }
}

@Composable
internal fun KernelKeptOriginalToggle(showsOriginal: Boolean, onToggle: () -> Unit) {
    MeeshyButton(
        title = stringResource(if (showsOriginal) R.string.kernel_kept_showTranslation else R.string.kernel_kept_showOriginal),
        onClick = onToggle,
        icon = MeeshyIcons.Translate,
        kind = MeeshyButtonKind.Text,
        size = MeeshyButtonSize.S36,
    )
}

/** Un texte gardé : ses adresses s'ouvrent ; un lien suivi resté inconnu ne s'ouvre pas, il dirait qui ouvre quoi. */
@Composable
internal fun KernelKeptWords(text: String) = SelectionContainer {
    val style = MaterialTheme.typography.bodyLarge
    if (remember(text) { KernelKeptLinks.tracks(text) }) {
        Text(text = text, style = style, color = MeeshyTheme.tokens.textPrimary)
    } else {
        RichMessageText(text = text, color = MeeshyTheme.tokens.textPrimary, style = style, linkColor = MeeshyPalette.Indigo500, validUsernames = emptySet())
    }
}

@Composable
internal fun KeptDetail(text: String, modifier: Modifier = Modifier) {
    Text(text = text, style = MaterialTheme.typography.bodySmall, color = MeeshyTheme.tokens.textSecondary, modifier = modifier)
}
