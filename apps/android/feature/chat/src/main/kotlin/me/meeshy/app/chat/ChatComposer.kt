package me.meeshy.app.chat

import me.meeshy.sdk.media.MediaUploadSource
import me.meeshy.sdk.media.MediaIntake
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import java.io.File
import kotlinx.coroutines.Dispatchers
import me.meeshy.ui.component.composer.AttachmentTileKind
import me.meeshy.ui.component.composer.ComposerAttachmentLadder
import me.meeshy.ui.component.composer.ComposerAttachmentOffer
import me.meeshy.ui.component.composer.ComposerAttachmentTray
import me.meeshy.ui.component.composer.ComposerDrawerTab
import me.meeshy.ui.component.composer.ComposerDrawerTabs
import me.meeshy.ui.component.composer.ComposerKernelDelivery
import me.meeshy.ui.component.composer.ComposerPlusBadge
import me.meeshy.ui.component.composer.ComposerStickerPick
import me.meeshy.ui.component.composer.LocalComposerKernelPage
import me.meeshy.ui.component.composer.LocalComposerStickerPage
import me.meeshy.ui.component.composer.composerKernelServed
import me.meeshy.ui.component.kit.MeeshyAddPanelRequest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.guest.GuestAttachmentAllowance
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.composer.ComposerCapability
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.sdk.model.composer.ComposerConfiguration
import me.meeshy.sdk.model.composer.ComposerFieldAfterSend
import me.meeshy.sdk.model.composer.ComposerFieldBandOccupant
import me.meeshy.sdk.model.composer.ComposerPlateLaw
import me.meeshy.sdk.model.composer.ComposerTextEmojis
import me.meeshy.sdk.model.composer.ComposerTextReadingMemo
import me.meeshy.sdk.model.composer.UnicodeEmojiNames
import me.meeshy.sdk.model.composer.ComposerSendAlignment
import me.meeshy.sdk.model.composer.ComposerTextFormat
import me.meeshy.sdk.model.composer.ComposerToolbarLaw
import me.meeshy.sdk.model.composer.ComposerOneLineLayout
import me.meeshy.sdk.model.composer.ComposerTrailingSlot
import me.meeshy.sdk.model.composer.ComposerVoiceBandLaw
import me.meeshy.sdk.model.composer.RecordingGestureEffect
import me.meeshy.sdk.model.composer.ComposerWandMenu
import me.meeshy.sdk.mention.MentionComposer
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

/**
 * La barre de composition : un simple assemblage autour d'UNE plaque de verre ([ComposerGlassPlate])
 * qui porte bandeaux, plateau, rails et rangée de saisie, et d'un état minimisé en bouton flottant.
 * L'hôte (le chat, ou une autre surface) la pilote par ses rappels : [hostCallbacks] (interaction,
 * contenu présent), [focusTrigger] (focus à la demande), [emojiInjection] et [externalAttachments]
 * (injections externes), [foldSlot] (chevron de repli en surimpression), [foldable] (le ⌄ de la
 * conversation tout à droite de la rangée d'outils, iOS #9955). Le texte externe (édition, brouillon) passe
 * par [draft] + [draftRevision].
 */
@Composable
internal fun ChatComposer(
    draft: String,
    draftRevision: Int,
    canSend: Boolean,
    isEditing: Boolean,
    affordances: ComposerAffordances,
    slowMode: SlowModeState,
    isEndToEnd: Boolean = false,
    closure: me.meeshy.sdk.model.ComposerClosure? = null,
    replyBanner: ComposerReplyBanner?,
    clipboardContent: ClipboardContent?,
    languageCode: String,
    accentColor: Color,
    onDraftChange: (String) -> Unit,
    onPickLanguage: (String) -> Unit,
    onSend: () -> Unit,
    onClearEffects: () -> Unit = {},
    onCancelEdit: () -> Unit,
    onCancelReply: () -> Unit,
    onRemoveClipboard: () -> Unit,
    onPickFile: (file: File, fileName: String, mimeType: String?) -> Unit,
    /** #21177 — un fichier COLLÉ dans le champ ; `null` = [onPickFile]. */
    onPickPastedFile: ((file: File, fileName: String, mimeType: String?) -> Unit)? = null,
    /** #21177 — un texte collé dans le champ, pour que le brouillon se déclare `pasted`. */
    onTextPasted: () -> Unit = {},
    hasPendingAttachments: Boolean = false,
    onPickUris: ((List<Uri>) -> Unit)? = null,
    editingOriginalText: String? = null,
    onStageVoiceFile: ((File) -> Unit)? = null,
    /** #21180 — « Laisser un message » : le dictaphone s'ouvre de lui-même, une fois ; [onVoiceAutoStarted] le dit. */
    voiceAutoStart: Boolean = false,
    onVoiceAutoStarted: () -> Unit = {},
    /** #22022 — l'appareil photo ou la feuille des pièces jointes s'ouvre de lui-même, une fois ; [onAutoLaunchConsumed] le dit. */
    autoLaunch: ComposerLaunch? = null,
    onAutoLaunchConsumed: () -> Unit = {},
    onStageCapturedUris: (suspend (List<Uri>) -> Unit)? = null,
    selfAuthor: me.meeshy.sdk.model.composer.look.ComposerLookPerson? = null,
    secondaryColor: Color = MeeshyPalette.Indigo600,
    hostCallbacks: ComposerHostCallbacks = ComposerHostCallbacks(),
    focusTrigger: Int = 0,
    emojiInjection: ComposerEmojiInjection? = null,
    externalAttachments: ComposerExternalAttachments? = null,
    foldSlot: (@Composable () -> Unit)? = null,
    foldable: Boolean = false,
    effects: MessageEffects = MessageEffects(),
    onToggleEffect: (Long) -> Unit = {},
    onSelectEphemeralDuration: (EphemeralDuration) -> Unit = {},
    onSelectEphemeralChoice: (EphemeralChoice?) -> Unit = {},
    quickEmojis: List<String> = ComposerToolbarLaw.QUICK_EMOJI_DEFAULTS,
    /** L'hôte sert les mentions (décision 5) : (@) se pose ; sinon il est absent (loi 8). */
    offersMentions: Boolean = false,
    pendingSlot: (@Composable () -> Unit)? = null,
    pendingAttachmentCount: Int = 0,
    audioAttached: Boolean = false,
    /**
     * Une pièce du plateau se prépare encore (sa copie se fait hors du fil principal) : le contrôleur refuse alors tout
     * envoi. Le vocal envoyé pendant sa prise attend qu'elle soit en place (I8).
     */
    pendingPreparing: Boolean = false,
    /** La carte que l'onglet Position montre (#24440), `onDone` refermant le panneau ; `null` = l'onglet n'est pas offert. */
    placePage: (@Composable (current: Boolean, onDone: () -> Unit) -> Unit)? = null,
    /** Le formulaire que l'onglet Sondage montre (#24440), `onSent` refermant le panneau ; `null` = l'onglet n'est pas offert. */
    pollPage: (@Composable (current: Boolean, onSent: () -> Unit) -> Unit)? = null,
    /** Les familles que le lien d'un invité ouvre ; restreintes, la porte « Fichier » ouvre la feuille de l'invité (#10006). */
    guestAllowance: GuestAttachmentAllowance = GuestAttachmentAllowance.UNRESTRICTED,
    conversationTitle: String = "",
    /** Le réglage du composeur universel (#14265) : une porte qu'il ferme ne s'affiche pas ; la conversation les ouvre toutes. */
    configuration: ComposerConfiguration = ComposerConfiguration.CONVERSATION,
    /** Le texte indicatif du champ ; `null` = celui d'un message. */
    placeholder: String? = null,
    /**
     * Une conversation (#14334, iOS `sendStickerImage`) et un commentaire (#22970, web `onSendSticker`) envoient le sticker
     * choisi d'un geste, avec sa recette ; `null` : son image rejoint les pièces.
     */
    onSendSticker: ((ComposerStickerPick) -> Unit)? = null,
    /**
     * #24432 — le sticker que [onSendSticker] envoie emporte le texte en cours (un commentaire) : au-delà de la limite, il
     * est refusé comme Envoyer. `false` (une conversation, `content = ""`) : il part seul, et aucune limite ne le touche.
     */
    stickerCarriesDraft: Boolean = false,
    /** #16341 — la barre s'ouvre repliée si on l'a laissée ainsi dans cette conversation ; chaque repli ou dépliage est remonté. */
    startsMinimized: Boolean = false,
    onMinimizedChange: (Boolean) -> Unit = {},
    /** #14661 — un panneau du verre ou un vocal est ouvert (iOS `attachmentPanelOpen`) ; remonté à chaque bascule. */
    onPanelOpenChange: (Boolean) -> Unit = {},
    /** #26142 — l'écran qui cède toute sa fenêtre à l'onglet ouvert ; `null` : le panneau s'arrête sous la barre. */
    panelLink: ComposerPanelHostLink? = null,
    /** #23090 — les pièces de la zone, reconnues par l'onglet dont elles viennent ; `null` : il joint sans numéroter. */
    joinedPieces: ComposerJoinedPieces? = null,
    /** #24444 — ce qu'une pièce du Kernel devient dans la zone ; `null` : l'hôte n'en prend pas, l'onglet n'est pas offert. */
    onKernelPick: ComposerKernelDelivery? = null,
) {
    val context = LocalContext.current
    var guestSheetOpen by rememberSaveable { mutableStateOf(false) }
    val ioScope = rememberCoroutineScope()
    val haptics = rememberMeeshyHaptics()
    val focusManager = rememberComposerFocusManager()
    val focusRequester = remember { FocusRequester() }
    val receivePicked: (List<Uri>) -> Unit = receive@{ uris ->
        if (uris.isEmpty()) return@receive
        if (onPickUris != null) return@receive onPickUris(uris)
        ioScope.launch {
            uris.forEach { uri ->
                val picked = withContext(Dispatchers.IO) { readPickedAttachment(context, uri) } ?: return@forEach
                onPickFile(picked.file, picked.fileName, picked.mimeType)
            }
        }
    }
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents(), receivePicked)
    // La photothèque est le sélecteur de photos du système (#14286), comme la grille des médias récents — jamais
    // celui des fichiers, qui ouvrait documentsui.
    val photoPicker = rememberLauncherForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(RecentMediaSource.HEAD_SAMPLE_COUNT),
        receivePicked,
    )
    val openPhotos: () -> Unit = { photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) }
    PasteContentReceiverEffect(onPickPastedFile ?: onPickFile, onTextPasted)
    val voice = rememberComposerVoice(onStageVoiceFile, onPickFile, conversationTitle = conversationTitle)
    val hold = rememberComposerHold(voice.isRecording)
    val reportVoiceAutoStarted by rememberUpdatedState(onVoiceAutoStarted)
    // Un composeur FERMÉ (conversation terminée, E2EE, lecture seule) montre l'avis à la place de la rangée.
    val composerOpen = closure == null && !isEndToEnd && !affordances.isReadOnly
    // Fermé, ou ouvert sans le vocal (texte seul d'un tête-à-tête chiffré) : la prise ne partirait pas, la messagerie
    // n'en démarre aucune. Ne pas offrir le vocal ne ferme pas la barre.
    val voiceStartable = composerOpen && affordances.canSendAudios && configuration.offers(ComposerCapability.VOICE)
    LaunchedEffect(voiceAutoStart) {
        if (!voiceAutoStart) return@LaunchedEffect
        reportVoiceAutoStarted()
        if (!voice.isRecording && voiceStartable) voice.request()
    }
    me.meeshy.ui.component.permission.PermissionFlowHost(voice.permissions, accent = accentColor)
    var minimized by rememberSaveable { mutableStateOf(startsMinimized) }
    val reportMinimized by rememberUpdatedState(onMinimizedChange)
    LaunchedEffect(minimized) { reportMinimized(minimized) }
    var fieldFocused by remember { mutableStateOf(false) }
    var panelFieldFocused by remember { mutableStateOf(false) }
    // Clavier baissé (retour système) = le champ rend la main, comme `resignFirstResponder` sur
    // iOS : sans cela le champ resterait focalisé et le ⌄ ne reviendrait jamais.
    val dock = rememberComposerDock(rememberComposerKeyboardState())
    val attachmentTrayOpen = dock.attachmentPanelOpen
    val emojiPickerOpen = dock.emojiPanelOpen
    val panelSize = rememberComposerPanelSize()
    val selectDoor = remember { RecentMediaSelectDoor() }
    val panelSpring = composerPanelSpring()
    if (panelLink != null) ComposerPanelHostLinkEffect(panelSize, open = attachmentTrayOpen, link = panelLink, onClose = dock::closePanels)
    val panelSearches = remember { ComposerPanelSearches() }
    val panelContacts = rememberComposerContacts(panelSearches)
    val panelFiles = rememberComposerFiles(panelSearches)
    // L'onglet Emoji ne vient que demandé (#23181), le temps que le panneau reste ouvert (#26281).
    var tabRequest by remember { mutableStateOf<MeeshyAddPanelRequest<ComposerDrawerTab>?>(null) }
    val panelRoom = remember(panelSize) { panelSize.searchRoom() }
    LaunchedEffect(attachmentTrayOpen) {
        if (attachmentTrayOpen) return@LaunchedEffect
        panelSize.reset()
        panelSearches.reset()
        panelContacts.reset()
        panelFiles.reset()
        tabRequest = null
    }
    BackHandler(enabled = attachmentTrayOpen) {
        if (panelSize.isWhole) ioScope.launch { panelSize.leaveTop(panelSpring) } else dock.closePanels()
    }
    val density = LocalDensity.current
    val imeVisible = WindowInsets.ime.getBottom(density) > 0
    var imeWasVisible by remember { mutableStateOf(false) }
    LaunchedEffect(imeVisible) {
        if (imeWasVisible && !imeVisible) dock.keyboardHidden()
        if (imeWasVisible && !imeVisible && (fieldFocused || panelFieldFocused)) focusManager.clearFocus()
        imeWasVisible = imeVisible
    }
    // La baguette ouvre son menu dans la bande au-dessus du champ (E1) ; l'emoji du champ y ouvre sa rangée (F1).
    var wandPage by remember { mutableStateOf<ComposerWandMenu.Page?>(null) }
    // La page que la bande dessine encore pendant sa sortie : fermer le menu ne la relit jamais à `null` (#24537).
    val wandPageShown = remember { RetainedWandPage() }
    wandPage?.let { wandPageShown.page = it }
    var emojiRailOpen by remember { mutableStateOf(false) }
    // Envoyer, Retour ou le relâcher pendant une prise l'envoient TOUT DE SUITE (iOS) : la prise rejoint le plateau, puis
    // part dès que sa préparation est finie ; le stop, lui, la laisse au plateau.
    var sendVoiceWhenStaged by remember { mutableStateOf(false) }
    var pendingCountAtVoiceSend by remember { mutableStateOf(0) }
    var cameraChooserOpen by remember { mutableStateOf(false) }
    me.meeshy.app.chat.camera.ComposerCameraPrewarm(offered = configuration.offers(ComposerCapability.CAMERA))
    val stickerPage = LocalComposerStickerPage.current
    // La feuille de stickers a UNE porte, à tout palier : l'onglet Stickers du panneau de (+) (iOS : l'onglet Stickers du tiroir).
    val offersStickers = stickerPage != null && affordances.canSendImages && configuration.offers(ComposerCapability.STICKER)
    val canCapture = affordances.canSendImages || affordances.canSendVideos
    // Une modification n'enregistre que son texte (`ChatComposerController.send`) : rien ne s'y joint, donc ni (+), ni
    // caméra, ni photothèque tant qu'elle dure — une pièce ajoutée partirait en silence avec le message suivant.
    val joinsPieces = !isEditing
    val offersCamera = joinsPieces && canCapture && configuration.offers(ComposerCapability.CAMERA)
    val offersLibrary = joinsPieces && canCapture && configuration.offers(ComposerCapability.PHOTO_LIBRARY)
    // La caméra garde un chemin VISIBLE (G5, loi 1) : la puce « Caméra » de la Galerie du panneau, quand l'icône photo du
    // champ a cédé sa place au texte d'une ligne étroite ou à la langue du champ en focus.
    val panelOffersCamera = offersCamera &&
        ComposerVoiceBandLaw.photoDoor(voice.isRecording) == ComposerVoiceBandLaw.PhotoDoor.CAMERA
    val ladderTiles = remember(affordances, placePage != null, guestAllowance, configuration, pollPage != null, offersStickers, panelOffersCamera) {
        ComposerAttachmentLadder.tiles(
            affordances,
            hasRecentMediaStrip = true,
            showContact = guestAllowance.offersContactsAndPlaces,
            showLocation = placePage != null,
            showPoll = pollPage != null,
            showSticker = offersStickers,
            configuration = configuration,
            showCamera = panelOffersCamera,
        )
    }
    // Chaque tuile de l'échelle est la porte d'un onglet du panneau d'ajout (#24434) : l'offre s'en DÉRIVE.
    val kernelPage = LocalComposerKernelPage.current.takeIf {
        composerKernelServed() && onKernelPick != null && joinsPieces && !guestAllowance.isRestricted && affordances.canSendFiles
    }
    val attachmentOffer = remember(ladderTiles, canCapture, affordances, configuration, kernelPage != null) {
        ComposerAttachmentOffer.of(
            tiles = ladderTiles,
            recentMediaStrip = canCapture && configuration.offers(ComposerCapability.PHOTO_LIBRARY),
            emoji = affordances.canSendText && configuration.offers(ComposerCapability.EMOJI),
            kernel = kernelPage != null,
        )
    }
    val drawerTabs = remember(attachmentOffer, tabRequest) { ComposerDrawerTabs.tabs(attachmentOffer, asking = tabRequest?.tab) }
    val contactCards = rememberContactCardPicker(onCard = onPickFile)
    // Cursor-aware mirror of `draft` so the Emoji tile inserts at the caret; `draft` stays the source of truth.
    var fieldValue by remember { mutableStateOf(TextFieldValue(draft, selection = TextRange(draft.length))) }
    LaunchedEffect(draftRevision) { fieldValue = TextFieldValue(draft, selection = TextRange(draft.length)) }
    // Le texte se lit UNE fois par frappe (décision 14) ; la table des noms d'emojis se construit hors du fil principal.
    var namesReady by remember { mutableStateOf(UnicodeEmojiNames.indexIfReady() != null) }
    LaunchedEffect(Unit) {
        withContext(Dispatchers.Default) { UnicodeEmojiNames.index }
        namesReady = true
    }
    val textReading = remember { ComposerTextReadingMemo() }.reading(fieldValue.text, namesReady)
    val bandEmojis = remember(textReading, emojiRailOpen, quickEmojis) {
        ComposerTextEmojis.band(textReading, railOpen = emojiRailOpen, recents = quickEmojis, defaults = ComposerTextEmojis.EVERYDAY)
    }
    val protectionNotice = rememberComposerProtectionNotice(effects)
    fun insertEmoji(emoji: String) {
        val r = ComposerEmojiInsertion.insert(fieldValue.text, fieldValue.selection.start, fieldValue.selection.end, emoji)
        fieldValue = TextFieldValue(r.text, TextRange(r.cursor))
        onDraftChange(r.text)
    }
    val returnKey = remember { ComposerReturnKeyHandler() }
    var awaitingHostEmpty by remember { mutableStateOf(false) }
    LaunchedEffect(draft, awaitingHostEmpty) {
        if (awaitingHostEmpty && ComposerSendAlignment.shouldClearLocalText(hostText = draft, localText = fieldValue.text)) {
            fieldValue = TextFieldValue(ComposerFieldAfterSend.resolve(fieldValue.text, draft, ComposerFieldAfterSend.Sender.HOST))
            awaitingHostEmpty = false
        }
    }
    fun applyEmphasis(style: ComposerTextFormat.Style) {
        val text = fieldValue.text
        val start = ComposerTextFormat.graphemeIndex(text, fieldValue.selection.min)
        val end = ComposerTextFormat.graphemeIndex(text, fieldValue.selection.max)
        val r = ComposerTextFormat.toggle(text, start, end, style)
        fieldValue = TextFieldValue(
            r.text,
            TextRange(ComposerTextFormat.utf16Offset(r.text, r.start), ComposerTextFormat.utf16Offset(r.text, r.end)),
        )
        onDraftChange(r.text)
    }
    val hasContent = draft.isNotBlank() || hasPendingAttachments || clipboardContent != null
    LaunchedEffect(hasContent) { hostCallbacks.onHasContentChange(hasContent) }
    LaunchedEffect(focusTrigger) {
        if (focusTrigger > 0) {
            // Une saisie demandée (réponse, édition) rouvre une barre repliée (iOS `reopens`) ; le
            // champ ne revient qu'à la frame suivante, d'où l'attente avant de lui donner le focus.
            val wasFolded = minimized
            minimized = false
            repeat(if (wasFolded) FOCUS_RETRY_FRAMES else 1) {
                if (runCatching { focusRequester.requestFocus() }.isSuccess) return@LaunchedEffect
                withFrameNanos { }
            }
        }
    }
    LaunchedEffect(emojiInjection?.nonce) { emojiInjection?.let { insertEmoji(it.emoji) } }
    LaunchedEffect(externalAttachments?.nonce) {
        externalAttachments?.takeIf { it.uris.isNotEmpty() }?.let { onPickUris?.invoke(it.uris) }
    }
    var retouch by remember { mutableStateOf<ChatRetouchPending?>(null) }
    suspend fun deliverCapture(file: ChatRetouchedFile) {
        val stage = onStageCapturedUris ?: return onPickFile(withContext(Dispatchers.IO) { context.writeRetouchedCaptureFile(file) }, file.fileName, file.mimeType)
        val uri = context.writeRetouchedCapture(file)
        stage(listOf(uri))
        withContext(Dispatchers.IO) { runCatching { context.contentResolver.delete(uri, null, null) } }
    }
    var videoRetouch by remember { mutableStateOf<ChatVideoRetouchPending?>(null) }
    suspend fun deliverVideo(pending: ChatVideoRetouchPending, file: File) {
        val stage = onStageCapturedUris
        if (stage != null) {
            stage(listOf(context.captureUri(file)))
        } else {
            withContext(Dispatchers.IO) { MediaIntake.adopt(file, context.cacheDir, file.name, ChatRetouchDelivery.VIDEO_MIME) }?.let { item ->
                (item.source as? MediaUploadSource.OnDisk)?.let { onPickFile(it.file, file.name, ChatRetouchDelivery.VIDEO_MIME) }
            }
        }
        withContext(Dispatchers.IO) { pending.discard() }
    }
    val handleCapture: suspend (Uri, Boolean) -> Unit = { uri, isVideo ->
        val stage = onStageCapturedUris
        val picked = if (isVideo) null else withContext(Dispatchers.IO) { readPickedAttachment(context, uri) }
        val pending = picked?.let { withContext(Dispatchers.Default) { ChatRetouchPending.of(it.bytes, it.fileName, it.mimeType) } }
        val video = if (isVideo) ChatVideoRetouchPending.of(context, uri, System.currentTimeMillis()) else null
        if (video != null || pending != null || stage != null) picked?.file?.delete()
        when {
            video != null -> videoRetouch = video
            pending != null -> retouch = pending
            stage != null -> stage(listOf(uri))
            else -> (picked ?: withContext(Dispatchers.IO) { readPickedAttachment(context, uri) })?.let { file ->
                onPickFile(file.file, file.fileName, file.mimeType)
            }
        }
    }
    retouch?.let { pending ->
        ChatCaptureRetouchHost(
            pending = pending,
            person = selfAuthor,
            onDeliver = { file ->
                ioScope.launch { deliverCapture(file) }
                retouch = null
            },
            onDismiss = { retouch = null },
        )
    }
    videoRetouch?.let { pending ->
        ChatVideoRetouchHost(
            pending = pending,
            person = selfAuthor,
            onDeliver = { file ->
                ioScope.launch { deliverVideo(pending, file) }
                videoRetouch = null
            },
            onDismiss = {
                pending.discard()
                videoRetouch = null
            },
        )
    }
    // Le texte ne retire pas le micro : c'est la loi de la ligne qui le fait partir, au palier long (B1, B2). Le retirer
    // au premier caractère déplaçait la baguette et changeait la hauteur de la barre sur un téléphone étroit (#24556).
    val showMic = !isEditing && clipboardContent == null && !hasPendingAttachments && affordances.canSendAudios &&
        configuration.offers(ComposerCapability.VOICE)
    LaunchedEffect(joinsPieces) { if (!joinsPieces && dock.attachmentPanelOpen) dock.closePanels() }
    val interact = hostCallbacks.onAnyInteraction
    val openCamera: (() -> Unit)? = if (offersCamera) {
        { interact(); cameraChooserOpen = true }
    } else {
        null
    }
    val reportLaunchConsumed by rememberUpdatedState(onAutoLaunchConsumed)
    LaunchedEffect(autoLaunch) {
        when (autoLaunch ?: return@LaunchedEffect) {
            ComposerLaunch.Camera -> if (canCapture && configuration.offers(ComposerCapability.CAMERA)) {
                minimized = false
                cameraChooserOpen = true
            }
            ComposerLaunch.Attachments -> if (drawerTabs.isNotEmpty() && !affordances.isReadOnly) {
                minimized = false
                focusManager.clearFocus()
                if (!dock.attachmentPanelOpen) dock.toggleAttachmentPanel()
            }
        }
        reportLaunchConsumed()
    }
    // Le compteur et la porte lisent le CHAMP, comme la bande (décision 14) et iOS (`text` local) : une seule lecture
    // par frappe, jamais l'écho de l'hôte, qui arrive une frame plus tard ou transformé (collage capturé).
    val overLimit = configuration.exceeds(fieldValue.text)
    // La porte d'envoi unique (iOS `handleSend`, #24432) : au-delà de la limite rien ne part, l'appareil vibre, et la
    // frappe continue. Bouton, Retour, touche d'action du clavier, pastille du vocal et sticker la consultent tous.
    fun refusedOverLimit(): Boolean {
        if (!overLimit) return false
        haptics.error()
        return true
    }
    fun sendNow() {
        if (refusedOverLimit()) return
        interact()
        haptics.light()
        awaitingHostEmpty = true
        onSend()
    }
    // La limite d'abord, comme iOS `handleSend` : un autre refus (mode lent, pièce qui monte) n'éteint pas sa vibration.
    fun sendFromKeyboard() {
        if (refusedOverLimit()) return
        if (!(hasContent || isEditing) || !(canSend && (isEditing || slowMode.canSend))) return
        sendNow()
    }
    // L'envoi du vocal passe par la porte AVANT de clore la prise : refusé, la prise continue (iOS `handleSend`). Admis, il
    // prévient l'hôte et vibre d'un coup moyen, comme iOS `sendRecording`, qu'il vienne du relâcher, d'Envoyer ou de Retour.
    fun sendVoice() {
        if (refusedOverLimit()) return
        interact()
        pendingCountAtVoiceSend = pendingAttachmentCount
        voice.finishForSend()
        sendVoiceWhenStaged = true
    }
    // En prise, Envoyer et Retour emportent la prise, le texte et les pièces ENSEMBLE (I8, iOS `handleSend`) ; sous la
    // durée minimale rien ne part et l'appareil vibre (I11).
    fun sendRecording() {
        if (!ComposerVoiceBandLaw.outlasts(voice.session().elapsedSeconds)) return haptics.error()
        sendVoice()
    }
    fun sendFromLine() = if (voice.isRecording) sendRecording() else sendFromKeyboard()
    // Le micro maintenu (I1, iOS `ComposerRecordingHoldArea.play`) : l'annulation vibre déjà par la prise elle-même.
    val onHoldEffect: (RecordingGestureEffect) -> Unit = { effect ->
        when (effect) {
            RecordingGestureEffect.START -> {
                interact()
                voice.request()
            }
            RecordingGestureEffect.CANCEL -> voice.cancel()
            RecordingGestureEffect.LOCK -> haptics.light()
            RecordingGestureEffect.SEND -> sendVoice()
        }
    }
    // La prise est EN PLACE quand elle a rejoint le plateau ET que plus rien ne s'y prépare : le texte rend l'envoi
    // possible dès avant, et partir à cet instant serait refusé en silence par le contrôleur, la prise restant au plateau.
    LaunchedEffect(sendVoiceWhenStaged, pendingAttachmentCount, pendingPreparing, canSend) {
        if (!sendVoiceWhenStaged) return@LaunchedEffect
        if (pendingAttachmentCount > pendingCountAtVoiceSend && !pendingPreparing && canSend) {
            sendVoiceWhenStaged = false
            if (!refusedOverLimit()) {
                awaitingHostEmpty = true
                onSend()
            }
        } else {
            kotlinx.coroutines.delay(VOICE_SEND_TIMEOUT_MS)
            sendVoiceWhenStaged = false
        }
    }
    // Seul un sticker qui EMPORTE le texte en est l'envoi : au-delà de la limite, le choix vibre et rien ne part.
    // Celui d'une conversation part seul, et celui qui rejoint les pièces part plus tard par Envoyer. iOS n'éteint de même
    // qu'Envoyer et la coche (`isEnabled: !blocksSend`) ; son sticker de commentaire rejoint les pièces, puis `handleSend`.
    fun stickerRefused(): Boolean = stickerCarriesDraft && onSendSticker != null && refusedOverLimit()
    val pickSticker: (ComposerStickerPick) -> Unit = { pick ->
        interact()
        val send = onSendSticker
        when {
            send == null -> onPickFile(pick.file, pick.file.name, pick.mimeType)
            stickerRefused() -> pick.file.delete()
            else -> send(pick)
        }
    }
    val panelOpen = attachmentTrayOpen || emojiPickerOpen || wandPage != null || cameraChooserOpen || voice.isRecording
    val reportPanelOpen by rememberUpdatedState(onPanelOpenChange)
    LaunchedEffect(panelOpen) { reportPanelOpen(panelOpen) }
    // Le ⌄ (iOS `CommentComposerFoldModifier.fold`) : ferme le clavier et ce qui est ouvert dans le
    // verre, haptique légère, puis replie. Brouillon, réponse et pièces jointes vivent au-dessus.
    val fold: () -> Unit = {
        interact()
        focusManager.clearFocus()
        haptics.light()
        dock.closePanels()
        wandPage = null
        emojiRailOpen = false
        cameraChooserOpen = false
        fieldFocused = false
        minimized = true
    }
    val line = rememberComposerLine(
        text = fieldValue.text,
        fieldFocused = fieldFocused,
        recording = voice.isRecording,
        audioAttached = audioAttached,
        offer = ComposerOneLineLayout.Offer(
            voice = showMic,
            effects = !isEditing && wandOffer(configuration).offersAnything,
            emoji = affordances.canSendText && configuration.offers(ComposerCapability.EMOJI),
            mentions = offersMentions,
            camera = offersCamera,
            language = configuration.offers(ComposerCapability.LANGUAGE),
        ),
        editing = isEditing,
    )
    val reduceDrag = remember { ComposerReduceDrag() }
    val reduceNow by rememberUpdatedState(fold)
    val reduceOffered = foldable && configuration.offers(ComposerCapability.FOLD)
    val reduce = remember(reduceOffered) { if (reduceOffered) ComposerReduce(reduceDrag) { reduceNow() } else null }
    val openLargeEmojis: () -> Unit = {
        interact()
        emojiRailOpen = false
        focusManager.clearFocus()
        if (joinsPieces) {
            if (attachmentTrayOpen) ioScope.launch { panelSize.growToLarge(panelSpring) } else panelSize.openLarge()
            tabRequest = MeeshyAddPanelRequest(ComposerDrawerTab.Emoji)
            if (!attachmentTrayOpen) dock.toggleAttachmentPanel()
        } else {
            dock.openEmojiPanel()
        }
    }
    val toggleEmojiRail: () -> Unit = {
        interact()
        haptics.light()
        wandPage = null
        emojiRailOpen = !emojiRailOpen
    }

    ComposerDropBand(
        enabled = canSend && !affordances.isReadOnly,
        accentColor = accentColor,
        onPickFile = onPickFile,
        onText = ::insertEmoji,
    ) {
    ComposerShellLayout(
        minimized = minimized,
        reduceOffsetDp = { reduceDrag.offsetDp },
        minimizedContent = {
            ComposerUnfoldButton(
                onTap = {
                    interact()
                    haptics.light()
                    minimized = false
                },
            )
        },
        expandedContent = {
            val protection = ComposerToolbarLaw.dominant(effects.flags)
            val protectionTint = protection?.let { composerProtectionColor(it) }
            val iconTint = composerIconTint(effects.flags)
            // La bande reste composée pendant une prise vocale : sa loi la vide, et sa sortie se joue (iOS `.empty`).
            val bandAvailable = !isEndToEnd && !affordances.isReadOnly
            val bandOccupant = ComposerFieldBandOccupant.resolve(
                recording = voice.isRecording,
                panelOpen = attachmentTrayOpen || emojiPickerOpen || cameraChooserOpen,
                optionsOpen = !isEditing && wandPage != null,
                mentionsOpen = false,
                mentionTyped = MentionComposer.extractQuery(fieldValue.text) != null,
                noticeShowing = protectionNotice.notice != null,
                translationOffer = rememberTranslationOffer(fieldValue.text, bandAvailable && composerOpen && !isEditing && !minimized),
                textEmojis = if (line.offer.emoji) bandEmojis else emptyList(),
            )
            val slowed = composerOpen && !isEditing && slowMode.isActive && !slowMode.canSend
            val formatting = composerOpen && fieldFocused && !fieldValue.selection.collapsed
            val plateShown = ComposerPlateLaw.isShown(
                ComposerPlateLaw.Context(
                    recording = voice.isRecording,
                    panelOpen = attachmentTrayOpen || emojiPickerOpen || cameraChooserOpen,
                    quoted = isEditing || replyBanner != null,
                    attached = pendingSlot != null || clipboardContent != null,
                    bandOpen = bandAvailable && bandOccupant != ComposerFieldBandOccupant.Empty,
                    formatting = formatting,
                    notice = !composerOpen || slowed,
                ),
            )
            val trayOffered = attachmentTrayOpen && joinsPieces && drawerTabs.isNotEmpty() && !affordances.isReadOnly
            val attachmentPanel: @Composable () -> Unit = {
                val emojiSearch = panelSearches.rememberPageSearch(ComposerDrawerTab.Emoji, accentColor)
                val recentStrip: @Composable () -> Unit = {
                    ComposerRecentMedia(
                        canCapture = canCapture,
                        search = panelSearches.rememberPageSearch(ComposerDrawerTab.Gallery, accentColor),
                        accentColor = accentColor,
                        selectDoor = selectDoor,
                        onPickFile = onPickFile,
                        onPickUri = onPickUris?.let { stage -> { uri: Uri -> stage(listOf(uri)) } },
                        onOpenLibrary = openPhotos,
                        expanded = panelSize.isLarge,
                        onEnterSelection = { ioScope.launch { panelSize.growToLarge(panelSpring) } },
                        onEdit = { picked ->
                            dock.closePanels()
                            ioScope.launch {
                                val now = System.currentTimeMillis()
                                val opened = when {
                                    picked.mimeType?.startsWith("video") == true ->
                                        ChatVideoRetouchPending.of(context, picked.file, now)?.also { videoRetouch = it }
                                    else -> withContext(Dispatchers.Default) { ChatRetouchPending.of(picked.bytes, picked.fileName, picked.mimeType) }
                                        ?.also { retouch = it }
                                }
                                if (opened == null) onPickFile(picked.file, picked.fileName, picked.mimeType) else picked.file.delete()
                            }
                        },
                    )
                }
                // Le panneau reste ouvert pendant qu'on choisit (#22110) : chaque porte rend sa pièce au panneau ouvert,
                // seuls la poignée tirée vers le bas et le clavier le referment.
                val browseFiles = {
                    interact()
                    if (guestAllowance.isRestricted) guestSheetOpen = true else filePicker.launch("*/*")
                }
                val keepFile = rememberFilesKernelKeep(panelFiles, ioScope)
                val filesPage: @Composable (Boolean) -> Unit = { current ->
                    ComposerFilesPage(
                        current = current,
                        accent = accentColor,
                        state = panelFiles,
                        rank = { file -> joinedPieces?.rank(file.sourceKey) },
                        onToggle = { file ->
                            interact()
                            ioScope.launch { panelFiles.toggle(file, joinedPieces, onPickFile, context) }
                        },
                        onBrowse = browseFiles,
                        onKeep = keepFile,
                    )
                }
                CompositionLocalProvider(LocalFocusManager provides focusManager) {
                    ComposerAttachmentTray(
                        tabs = drawerTabs,
                        offer = attachmentOffer,
                        modifier = Modifier.fillMaxWidth().pullsComposerPanel(panelSize, onClose = dock::closePanels)
                            .onFocusChanged { panelFieldFocused = it.hasFocus },
                        tint = accentColor,
                        recentMedia = recentStrip,
                        emoji = { ComposerEmojiPage(emojiSearch, accentColor, onSelect = { interact(); insertEmoji(it) }) },
                        kernel = kernelPage?.let { page ->
                            composerKernelTab(page, panelSearches, accentColor, isOpen = attachmentTrayOpen, onClosePanel = dock::closePanels) { onKernelPick?.invoke(it) }
                        },
                        cover = panelSize::cover,
                        galleryAction = selectDoor.open?.let { open -> { RecentMediaSelectButton(accentColor) { interact(); open() } } },
                        pages = composerPanelPages(
                            searches = panelSearches,
                            tint = accentColor,
                            poll = pollPage,
                            stickers = stickerPage?.let { page -> { current -> page(current, pickSticker) } },
                            place = placePage,
                            files = filesPage.takeIf { panelFiles.offered },
                            contact = { current ->
                                ComposerContactsPage(
                                    current = current,
                                    accent = accentColor,
                                    state = panelContacts,
                                    onPick = { uri -> interact(); contactCards.join(uri) },
                                    onPickFriend = { friend -> interact(); contactCards.joinFriend(friend) },
                                    onSystemPicker = { interact(); contactCards.open() },
                                )
                            },
                            onDone = dock::closePanels,
                        ),
                        tabFilters = listOfNotNull(
                            panelContacts.filters()?.let { ComposerDrawerTab.Contact to it },
                            panelFiles.filters(browseFiles)?.let { ComposerDrawerTab.Meeshy to it },
                        ).toMap(),
                        search = panelSearches.fields(
                            contact = panelContacts.search(),
                            files = panelFiles.search(),
                            pages = setOfNotNull(
                                ComposerDrawerTab.Emoji,
                                ComposerDrawerTab.Gallery.takeIf { canCapture },
                                ComposerDrawerTab.Stickers.takeIf { stickerPage != null },
                                ComposerDrawerTab.Location.takeIf { placePage != null },
                                ComposerDrawerTab.Kernel.takeIf(panelSearches::isSearchable),
                            ),
                        ),
                        searchRoom = panelRoom,
                        request = tabRequest,
                        handle = { tab, tabTitle, search, filters ->
                            ComposerPanelHandle(
                                size = panelSize,
                                tabTitle = tabTitle,
                                onClose = { dock.closePanels() },
                                onOpenLibrary = { interact(); openPhotos() }.takeIf { ComposerDrawerTabs.opensLibraryAtTop(tab, attachmentOffer) },
                                search = search,
                                filters = filters,
                            )
                        },
                        onDoor = { kind ->
                            interact()
                            when (kind) {
                                AttachmentTileKind.Photo -> openPhotos()
                                AttachmentTileKind.File -> browseFiles()
                                AttachmentTileKind.Location -> Unit
                                AttachmentTileKind.Contact -> contactCards.open()
                                AttachmentTileKind.Poll -> Unit
                                AttachmentTileKind.Sticker -> Unit
                                AttachmentTileKind.Camera -> openCamera?.invoke()
                            }
                        },
                    )
                }
            }
            ComposerGlassPlate(foldSlot = foldSlot, protectionTint = protectionTint, shown = plateShown, carriesPanel = trayOffered || emojiPickerOpen) {
                ComposerPanelStack(
                    size = panelSize,
                    resting = dock.attachmentPanelHeight(),
                    offersWhole = panelLink != null,
                    panel = if (trayOffered) attachmentPanel else null,
                ) {
                if (cameraChooserOpen) {
                    ComposerViewfinderHost(
                        canSendImages = affordances.canSendImages,
                        canSendVideos = affordances.canSendVideos,
                        captureScope = ioScope,
                        onCaptured = handleCapture,
                        onDismiss = { cameraChooserOpen = false },
                    )
                }
                ComposerContextBand(if (isEditing) editingOriginalText.orEmpty() else null) { ComposerEditRow(it, onCancelEdit) }
                ComposerContextBand(replyBanner) { ComposerReplyRow(it, accentColor, onCancelReply) }
                ComposerContextBand(pendingSlot) { it() }
                ComposerContextBand(clipboardContent) { clip ->
                    ClipboardContentPreview(
                        clip = clip,
                        accentColor = accentColor,
                        onRemove = onRemoveClipboard,
                        modifier = Modifier.padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs),
                    )
                }
                if (bandAvailable) {
                    ComposerFieldBand(
                        occupant = bandOccupant,
                        notice = protectionNotice.notice,
                        accentColor = accentColor,
                        onInsertEmoji = { emoji ->
                            interact()
                            haptics.light()
                            insertEmoji(emoji)
                        },
                        onMoreEmojis = openLargeEmojis,
                        onNoticeElapsed = protectionNotice::elapsed,
                    ) {
                        (wandPage ?: wandPageShown.page).let { page ->
                            ComposerWandBand(
                                page = page,
                                effects = effects,
                                configuration = configuration,
                                accentColor = accentColor,
                                onPickEphemeral = { choice ->
                                    haptics.light()
                                    onSelectEphemeralChoice(choice)
                                },
                                onRow = { row ->
                                    interact()
                                    haptics.light()
                                    ComposerWandMenu.intents(row, effects).forEach { intent ->
                                        when (intent) {
                                            is ComposerWandMenu.Intent.Toggle -> onToggleEffect(intent.flag)
                                            is ComposerWandMenu.Intent.Ephemeral -> onSelectEphemeralChoice(intent.choice)
                                            ComposerWandMenu.Intent.ClearPanel -> onClearEffects()
                                        }
                                    }
                                    wandPage = ComposerWandMenu.nextPage(row, page)
                                },
                            )
                        }
                    }
                }
                if (!composerOpen) {
                    // Fermé pendant une prise (une fermeture qui arrive) : seuls la bande (compteur, ■) et × restent, au-dessus
                    // de l'avis — rien de ce que l'avis dit fermé (champ, @, baguette, photothèque, Envoyer) n'est rouvert.
                    if (voice.isRecording) {
                        ComposerVoiceLine(voice = voice, hold = hold, accentColor = accentColor, onHoldEffect = onHoldEffect, formatBar = {}) {
                            ComposerClosedRecordingRow(onCancel = voice.cancel)
                        }
                    }
                    ComposerClosedNotice(closure = closure, isEndToEnd = isEndToEnd, accentColor = accentColor)
                } else {
                    if (slowed) {
                        ComposerSlowModeNotice(
                            remainingSeconds = slowMode.remainingSeconds,
                            modifier = Modifier.padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
                        )
                    }
                    ComposerVoiceLine(
                        voice = voice,
                        hold = hold,
                        accentColor = accentColor,
                        onHoldEffect = onHoldEffect,
                        formatBar = {
                            if (formatting) {
                                ComposerFormatBar(
                                    accentColor = accentColor,
                                    onFormat = { style ->
                                        interact()
                                        haptics.light()
                                        applyEmphasis(style)
                                    },
                                    modifier = Modifier.padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs),
                                )
                            }
                        },
                    ) {
                        // C1 : le sticker ne paraît à droite qu'au palier long, où l'emoji du champ y est monté.
                        val hasSticker = line.placement.stickerOnRight
                        ComposerInputRow(
                            fieldValue = fieldValue,
                            placement = line.placement,
                            trailing = ComposerTrailingSlot.visible(
                                items = ComposerTrailingSlot.items(
                                    isRecording = voice.isRecording,
                                    hasSticker = hasSticker,
                                    isEditing = isEditing,
                                    canSend = ComposerVoiceBandLaw.sendsWhileRecording(voice.isRecording) || hasContent,
                                ),
                                softwareKeyboardShown = imeVisible,
                                hasSticker = hasSticker,
                                emojiKeyboard = emojiPickerOpen,
                                recording = voice.isRecording,
                            ),
                            showsPlus = joinsPieces && drawerTabs.isNotEmpty(),
                            attachmentCount = ComposerPlusBadge.count(pendingAttachmentCount),
                            attachmentTrayOpen = attachmentTrayOpen,
                            sendEnabled = (voice.isRecording || canSend) && !overLimit && (isEditing || slowMode.canSend),
                            accentColor = accentColor,
                            secondaryColor = secondaryColor,
                            iconTint = iconTint,
                            protectionTint = protectionTint,
                            languageCode = languageCode,
                            wandCount = ComposerWandMenu.count(effects),
                            wandOpen = wandPage != null,
                            counter = configuration.counter(fieldValue.text),
                            actions = ComposerLineActions(
                                onToggleTray = {
                                    interact()
                                    if (attachmentTrayOpen) {
                                        dock.closePanels()
                                        runCatching { focusRequester.requestFocus() }
                                    } else {
                                        focusManager.clearFocus()
                                        dock.toggleAttachmentPanel()
                                    }
                                },
                                onRequestVoice = {
                                    interact()
                                    voice.request()
                                },
                                onWand = {
                                    interact()
                                    haptics.light()
                                    emojiRailOpen = false
                                    wandPage = if (wandPage == null) ComposerWandMenu.Page.ROOT else null
                                },
                                onMention = {
                                    interact()
                                    haptics.light()
                                    val opened = MentionComposer.opening(fieldValue.text)
                                    fieldValue = TextFieldValue(opened, TextRange(opened.length))
                                    onDraftChange(opened)
                                    runCatching { focusRequester.requestFocus() }
                                },
                                onEmojiRail = toggleEmojiRail,
                                onLargeEmojis = openLargeEmojis,
                                onPickLanguage = onPickLanguage,
                                onSend = { if (voice.isRecording) sendRecording() else sendNow() },
                                onCamera = openCamera,
                                onLibrary = if (offersLibrary) {
                                    { interact(); openPhotos() }
                                } else {
                                    null
                                },
                                reduce = reduce,
                                onReturn = { sendFromLine() },
                            ),
                            focusRequester = focusRequester,
                            placeholder = placeholder,
                            recording = voice.isRecording,
                            holdState = hold,
                            onFocusChange = { focused ->
                                fieldFocused = focused
                                if (focused) {
                                    interact()
                                    dock.fieldFocused()
                                }
                            },
                            onFieldChange = { typed ->
                                val resolved = returnKey.resolve(fieldValue, typed)
                                val newValue = resolved.value
                                val textChanged = newValue.text != fieldValue.text
                                if (textChanged && dock.state.isPanelOpen) dock.fieldFocused()
                                if (textChanged) awaitingHostEmpty = false
                                fieldValue = newValue
                                if (textChanged) onDraftChange(newValue.text)
                                if (resolved.sends) sendFromLine()
                            },
                            fieldModifier = returnKey.hardwareKeys { sendFromLine() }.yieldsClearedFocus(focusManager),
                        )
                    }
                }
                if (emojiPickerOpen && !voice.isRecording && !affordances.isReadOnly) {
                    ComposerEmojiPanel(accentColor = accentColor, onSelect = ::insertEmoji)
                }
                }
            }
        },
    )
    }
    if (guestSheetOpen) {
        GuestAttachmentSheet(
            conversationTitle = conversationTitle,
            allowance = guestAllowance,
            onAccepted = { uris ->
                if (onPickUris != null) {
                    onPickUris(uris)
                } else {
                    ioScope.launch {
                        val picked = withContext(Dispatchers.IO) { readPickedAttachment(context, uris.first()) } ?: return@launch
                        onPickFile(picked.file, picked.fileName, picked.mimeType)
                    }
                }
            },
            onDismiss = { guestSheetOpen = false },
        )
    }
}

/** Au-delà, une prise vocale qui n'a pas rejoint le plateau n'est plus envoyée d'office. */
private const val VOICE_SEND_TIMEOUT_MS = 15_000L

/** Les frames laissées au champ pour revenir d'une barre repliée avant de lui donner le focus. */
private const val FOCUS_RETRY_FRAMES = 6

/** La dernière page du menu de la baguette : la bande la dessine encore pendant que le menu sort. */
private class RetainedWandPage(var page: ComposerWandMenu.Page = ComposerWandMenu.Page.ROOT)
