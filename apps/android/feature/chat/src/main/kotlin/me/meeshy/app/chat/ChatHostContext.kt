package me.meeshy.app.chat

import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.media.UploadProvenance
import android.net.Uri
import java.io.File
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.app.chat.piece.PieceOverlayModel
import me.meeshy.app.chat.suggestedreplies.SuggestedRepliesController
import me.meeshy.ui.component.bubble.ViewOnceConsumer
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleItem
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleKind
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.MentionCandidate
import me.meeshy.sdk.model.MessageTranscriptionFiche
import me.meeshy.sdk.model.call.ActiveCallSession
import me.meeshy.sdk.model.call.HeaderCallEntry
import me.meeshy.sdk.model.composer.PendingAttachment
import me.meeshy.sdk.model.composer.PendingAttachmentsState
import me.meeshy.sdk.model.report.ReportReason
import me.meeshy.sdk.model.selection.MessageSelection
import me.meeshy.sdk.translation.TranslationSheetLaw
import me.meeshy.sdk.translation.TranslationSuite

/**
 * Navigation-level callbacks the screen receives from its host (the nav graph): leaving the
 * chat, placing or rejoining a call, opening the share-link creator.
 */
internal class ChatNavigationActions(
    val onBack: () -> Unit,
    val onStartCall: (peerName: String, isVideo: Boolean) -> Unit,
    val onRejoinCall: (call: ActiveCallSession, peerName: String) -> Unit,
    val onCreateShareLink: () -> Unit,
    val hasLocalLiveCall: Boolean,
    /** L'appel de cet appareil vu de l'en-tête (pastille « Toucher pour revenir »). */
    val localCall: ChatLocalCall = ChatLocalCall.NONE,
    /** Ouvre le post (story) cité par un message : la carte de citation du fil (#13296). */
    val onOpenCitedPost: (postId: String) -> Unit = {},
    /** Ouvre une autre conversation (« Écrire » depuis une carte de visite du fil, #13495). */
    val onOpenConversation: (conversationId: String) -> Unit = {},
    /** Ouvre la Progression (« Voir le jeu » dans la carte de la Flamme, #17770). */
    val onOpenProgression: () -> Unit = {},
    /** [ChatViewModel.callEntry]: which call buttons the header may show. */
    val callEntry: HeaderCallEntry? = null,
    /** [ChatViewModel.mayInviteFriends]: whether the info sheet offers « Inviter mes amis ». */
    val mayInviteFriends: Boolean = false,
    /**
     * La feuille « Partage de position » ouverte par le (i) du sélecteur de lieu. Elle vit dans
     * `:feature:settings`, que `:feature:chat` ne voit pas : l'application la fournit.
     */
    val locationSettingsSheet: @Composable (accent: androidx.compose.ui.graphics.Color, onDismiss: () -> Unit) -> Unit = { _, _ -> },
)

/**
 * Local visibility of the conversation-level sheets opened from the header and rendered by the
 * sheets host. Plain UI state: nothing here belongs to the ViewModel.
 */
@Stable
internal class ChatSheetVisibility {
    var settings by mutableStateOf(false)
    var members by mutableStateOf(false)
    var stats by mutableStateOf(false)

    /** La fiche Conversation, ouverte par l'avatar de l'en-tête (parité iOS `ConversationInfoSheet`). */
    var info by mutableStateOf(false)

    /** L'écran « Médias, liens et documents », ouvert depuis la fiche Conversation. */
    var media by mutableStateOf(false)

    /** « Fond et accent » : le choix personnel du fond de la conversation. */
    var appearance by mutableStateOf(false)

    /** La fiche Chiffrement (#13463). */
    var encryption by mutableStateOf(false)

    /** Le numéro de sécurité du contact d'un tête-à-tête chiffré de bout en bout (#12520, #24451). */
    var securityVerification by mutableStateOf(false)

    /** « Imager » demandé hors du menu — la baguette du plein écran audio (#16334) : l'atelier s'ouvre sur ce message. */
    var exportCardRequest by mutableStateOf<String?>(null)

    val openExportCard: (messageId: String) -> Unit = { exportCardRequest = it }

    val isAnyOpen: Boolean
        get() = settings || members || stats || info || media || appearance || encryption || securityVerification

    fun closeAll() {
        settings = false
        members = false
        stats = false
        info = false
        media = false
        appearance = false
        encryption = false
        securityVerification = false
    }
}

/**
 * L'état du chrome partagé entre la liste et l'en-tête : la liste dit qu'elle défile, l'en-tête
 * efface alors sa grappe d'actions (iOS `hiddenWhileScrolling`).
 */
@Stable
internal class ChatChromeState(val listGate: ChatListUpdateGate? = null) {
    var isScrolling by mutableStateOf(false)
    /**
     * Un défilement parti du DOIGT est en cours (glissé puis son élan) — jamais un saut
     * programmé (nouveau message, recherche). En rangée plate il efface l'en-tête et le
     * composeur par opacité (iOS `FocalChromeReturn`).
     */
    var isUserScrolling by mutableStateOf(false)
    /** L'en-tête est déplié : la pastille de jour flottante se retire (iOS `isHeaderExpanded`). */
    var isHeaderExpanded by mutableStateOf(false)
    /** Le panneau d'ajout tiré plus haut que le clavier (#26142). */
    val composerPanel = ComposerPanelHostLink()
    /** Le geste en cours : le clavier et le panneau ne partent que sur un lancé fort ; le chrome se replie sinon. */
    val threadScroll = ThreadChromeScroll(panelOpen = { composerPanel.panel != null }, closePanel = { composerPanel.close() })
    /** La distance défilée par le fil, que suit une tuile droite du fond (#24363) ; lue au dessin seulement. */
    val backdropDrift = me.meeshy.app.chat.appearance.ThreadBackdropDrift()
    /** Ce qu'un contrôle de l'en-tête a à dire (le Bring) : posé dans la capsule de statut juste sous la bande. */
    var headerNotice by mutableStateOf<MeeshyStatusCapsuleItem?>(null)
    /** Ce que le fil a à dire près de la saisie (envoi refusé, sélection pleine, pièce non retirée) : la capsule au-dessus du composeur. */
    var composerNotice by mutableStateOf<MeeshyStatusCapsuleItem?>(null)
    private var noticeOccurrence = 0

    /** Pose un avis sous l'en-tête ; un même avis redit se rejoue (`occurrence`). */
    fun announceUnderHeader(id: String, message: String, kind: MeeshyStatusCapsuleKind = MeeshyStatusCapsuleKind.Info) {
        headerNotice = MeeshyStatusCapsuleItem(id = id, message = message, kind = kind, occurrence = ++noticeOccurrence)
    }

    /** Pose un avis au-dessus du composeur, près du geste qui l'a causé ; un même avis redit se rejoue (`occurrence`). */
    fun announceNearComposer(id: String, message: String, kind: MeeshyStatusCapsuleKind) {
        composerNotice = MeeshyStatusCapsuleItem(id = id, message = message, kind = kind, occurrence = ++noticeOccurrence)
    }
}

/**
 * Everything the five hosts of the chat screen share: the collected [state], the composer's
 * [pending] attachments tray, the conversation
 * [accentColor], the ViewModel entry points reduced to [actions] (hosts never read the
 * ViewModel), the [navigation] callbacks, the [sheets] visibility and the window-space
 * [bubbleFrames] captured by the list for the long-press preview hero.
 */
@Stable
internal class ChatHostContext(
    val state: ChatUiState,
    val composerText: StateFlow<ComposerTextState>,
    val pending: PendingAttachmentsState,
    val accentColor: Color,
    val actions: ChatHostActions,
    val navigation: ChatNavigationActions,
    val sheets: ChatSheetVisibility,
    val bubbleFrames: MutableMap<String, Rect>,
    /** Ce que l'en-tête montre en plus de [state] : avatar, pair, non-lus des autres conversations. */
    val header: ChatHeaderState = ChatHeaderState(),
    val chrome: ChatChromeState = ChatChromeState(),
    /** Le mode de lecture et ses deux gestes (chip de l'en-tête) ; `null` tant qu'il n'est pas résolu. */
    val readingMode: ChatReadingModeBinding? = null,
    /** Le lieu choisi dans le sélecteur, en attente du prochain envoi. */
    val pendingPlace: me.meeshy.sdk.model.SharedPlace? = null,
    /** Le mode sélection multiple (#13294) : inactif tant qu'aucun appui long n'a choisi « Sélectionner ». */
    val selection: MessageSelection = MessageSelection.Inactive,
    /** La Flamme de l'en-tête (#13297) : l'instantané servi et l'annonce d'un envoi du lecteur. */
    val engagement: ChatEngagementBinding = ChatEngagementBinding.None,
    /** Les pièces-fichiers reçues pendant la session : la rangée dit « prêt » (#13492). */
    val downloadedFileIds: Set<String> = emptySet(),
    /** Le message sur lequel la conversation s'ouvre (argument `messageId` de la route), rendu UNE fois puis effacé. */
    val takeLandingMessageId: () -> String? = { null },
    /** #14670 — la fenêtre ancrée sur un message ancien et le message allumé à l'arrivée. */
    val landing: ChatLandingState = ChatLandingState(),
    /** #15269 — ce qui ferme le composeur (bandeau de lecture seule) et ce que le rang du lecteur permet. */
    val composerClosure: me.meeshy.sdk.model.ComposerClosure? = null,
    val capabilities: me.meeshy.sdk.model.conversationlist.ConversationRowMenuCapabilities? = null,
    /** [ConversationGovernanceController.viewerRole] : le rôle connu du lecteur, garde du cache de la fiche d'un participant. */
    val viewerRole: String? = null,
    /** [ChatViewModel.unreadAtOpening] : le compte serveur que le séparateur des non-lus annonce (#7525). */
    val unreadAtOpening: Int? = null,
    /**
     * #16465 — les longs messages dépliés pendant cette ouverture du fil, comme [bubbleFrames] : écrit par la liste,
     * lu seulement quand l'aperçu de l'appui long s'ouvre. Recréé à chaque ouverture : tout repart replié.
     */
    val expandedLongMessages: MutableSet<String> = mutableSetOf(),
    /** #20076 — le bandeau « ne peut pas recevoir de messages chiffrés » au-dessus du compositeur ; `null` sans contrôleur. */
    val peerWithoutDevice: EndToEndPeerWithoutDeviceController? = null,
    /** #18982 — le bandeau « la clé de sécurité a changé » ; `null` sans contrôleur. */
    val peerSecurityKey: PeerSecurityKeyController? = null,
    /** #22909 — la rangée des réponses suggérées au-dessus du compositeur ; `null` sans contrôleur. */
    val suggestedReplies: SuggestedRepliesController? = null,
)

/** Ce que l'en-tête lit du [ChatEngagementController], sans connaître le contrôleur. */
internal class ChatEngagementBinding(
    val snapshot: me.meeshy.sdk.model.ConversationEngagementSnapshot?,
    val sent: kotlinx.coroutines.flow.SharedFlow<Unit>,
) {
    companion object {
        val None = ChatEngagementBinding(null, NO_SENT)
    }
}

/** Le mode de lecture résolu à l'ouverture et les écritures du chip. */
internal class ChatReadingModeBinding(
    val state: ReadingModeUiState,
    val select: (me.meeshy.sdk.model.reading.mode.ConversationReadingMode) -> Unit,
    val resetToAuto: () -> Unit,
    val leaveEmptySummary: () -> Unit,
    /** Le Résumé vivant : l'enrichissement de l'agent, l'identité du lecteur, sa relance. */
    val summary: LivingSummaryBinding = LivingSummaryBinding.NONE,
)

/** Ce que le Résumé vivant lit du contrôleur, sans connaître le contrôleur. */
internal class LivingSummaryBinding(
    val agent: StateFlow<LivingSummaryAgentState>,
    val viewer: StateFlow<SummaryViewer?>,
    val refreshAgent: () -> Unit,
) {
    companion object {
        val NONE = LivingSummaryBinding(NO_SUMMARY_AGENT, NO_SUMMARY_VIEWER) {}
    }
}

@Composable
internal fun rememberChatHostContext(
    state: ChatUiState,
    composerText: StateFlow<ComposerTextState>,
    pending: PendingAttachmentsState,
    accentColor: Color,
    actions: ChatHostActions,
    navigation: ChatNavigationActions,
    header: ChatHeaderState = ChatHeaderState(),
    readingMode: ChatReadingModeBinding? = null,
    pendingPlace: me.meeshy.sdk.model.SharedPlace? = null,
    selection: MessageSelection = MessageSelection.Inactive,
    engagement: ChatEngagementBinding = ChatEngagementBinding.None,
    downloadedFileIds: Set<String> = emptySet(),
    takeLandingMessageId: () -> String? = { null },
    landing: ChatLandingState = ChatLandingState(),
    composerClosure: me.meeshy.sdk.model.ComposerClosure? = null,
    capabilities: me.meeshy.sdk.model.conversationlist.ConversationRowMenuCapabilities? = null,
    listGate: ChatListUpdateGate? = null,
    viewerRole: String? = null,
    unreadAtOpening: Int? = null,
    peerWithoutDevice: EndToEndPeerWithoutDeviceController? = null,
    peerSecurityKey: PeerSecurityKeyController? = null,
    suggestedReplies: SuggestedRepliesController? = null,
): ChatHostContext {
    val sheets = remember { ChatSheetVisibility() }
    // A plain map, not snapshot state: written from onGloballyPositioned without forcing
    // recomposition, read only when the overlay opens.
    val bubbleFrames = remember { mutableMapOf<String, Rect>() }
    val chrome = remember(listGate) { ChatChromeState(listGate) }
    val expandedLongMessages = remember { mutableSetOf<String>() }
    return ChatHostContext(state, composerText, pending, accentColor, actions, navigation, sheets, bubbleFrames, header, chrome, readingMode, pendingPlace, selection, engagement, downloadedFileIds, takeLandingMessageId, landing, composerClosure, capabilities, viewerRole, unreadAtOpening, expandedLongMessages, peerWithoutDevice, peerSecurityKey, suggestedReplies)
}

/** The ViewModel's user-intent entry points, as plain callbacks. */
internal class ChatHostActions(
    val refreshActiveCall: () -> Unit,
    val onScrollHandled: () -> Unit,
    val scrollToMessage: (String) -> Unit = {},
    val loadOlder: () -> Unit,
    val loadNewer: () -> Unit = {},
    val returnToPresent: () -> Unit = {},
    val refresh: () -> Unit,
    val openSearch: () -> Unit,
    val onSearchQueryChange: (String) -> Unit,
    val previousSearchMatch: () -> Unit,
    val nextSearchMatch: () -> Unit,
    val closeSearch: () -> Unit,
    val selectSearchResult: (String) -> Unit = {},
    val startReply: (String) -> Unit,
    val onMessageLongPress: (String) -> Unit,
    val toggleReaction: (String, String) -> Unit,
    val openReactionDetails: (String) -> Unit,
    val openImageViewer: (String, Int) -> Unit,
    val onFileAttachmentOpen: (String, String?) -> Unit,
    val onFileAttachmentTap: (String, String?) -> Unit,
    val onPieceSave: (String, String) -> Unit,
    val pieceOverlayFor: (String, String) -> PieceOverlayModel?,
    /** Les pièces d'un message chargé, telles que le serveur les sert : la fiche Transcription les lit (#13779). */
    val attachmentsOf: (String) -> List<ApiMessageAttachment> = { emptyList() },
    /** Le message accusé de la fenêtre qui porte une page du plein écran image ; `null` hors fenêtre ou en cours d'envoi (#21926). */
    val galleryCarrierOf: (String) -> me.meeshy.sdk.model.ApiMessage? = { null },
    /** La piste parlée d'une traduction se joue protégée : message protégé, inconnu ou conversation chiffrée. */
    val transcriptionPlaybackProtected: (String) -> Boolean = { true },
    val onPieceReact: (String, String, String) -> Unit,
    val onPieceDelete: (String, String) -> Unit,
    val openForwardPiece: (String, String) -> Unit,
    val pieceFailures: Flow<PieceFailure>,
    val onHubFileOpen: (String, ApiMessageAttachment) -> Unit,
    /** « Partager » de la feuille d'envoi (#25206) : le message, sa pièce, et la légende affichée qui part avec elle. */
    val onFileAttachmentShare: (messageId: String, attachmentId: String?, caption: String?) -> Unit,
    val onReplyPreviewTap: (String) -> Unit,
    /** Le message et la langue à montrer ; `null` : l'original (#26314). */
    val showLanguage: (String, String?) -> Unit = { _, _ -> },
    /** #24663 — le même geste pour toute une suite. */
    val showGroupLanguage: (List<TranslationSuite.Member>, String?) -> Unit = { _, _ -> },
    val onReplyCountTap: (String) -> Unit,
    val openReplyThread: (String) -> Unit,
    val retryMessage: (String) -> Unit,
    val onPinnedBannerTap: () -> Unit,
    val openPinnedSheet: () -> Unit,
    val onMentionSelected: (MentionCandidate) -> Unit,
    /** « Dis-lui salut » d'un message d'arrivée (#16338) : les @mentions des arrivants dans le composeur, et le focus. */
    val greetArrivals: (messageId: String) -> Unit = {},
    val onDraftChange: (String) -> Unit,
    val onComposerLanguagePicked: (String) -> Unit,
    val answerLanguageQuestion: (String) -> Unit = {},
    val dismissLanguageQuestion: () -> Unit = {},
    val send: () -> Unit,
    val openEffectsPicker: () -> Unit,
    val cancelEdit: () -> Unit,
    val cancelReply: () -> Unit,
    val removeClipboardContent: () -> Unit,
    val setPendingPlace: (me.meeshy.sdk.model.SharedPlace) -> Unit,
    val clearPendingPlace: () -> Unit,
    val pickFile: (java.io.File, String, String?) -> Unit,
    val sendSticker: (me.meeshy.ui.component.composer.ComposerStickerPick) -> Unit,
    val sendStickerReference: me.meeshy.ui.component.composer.ComposerStickerReferenceSend,
    val removePendingAttachment: (String) -> Unit,
    val stagePendingUris: (List<Uri>) -> Unit,
    val dismissImageViewer: () -> Unit,
    val openEmojiPicker: (String) -> Unit,
    val startEdit: (String) -> Unit,
    val deleteForEveryone: (String) -> Unit,
    val deleteForMe: (String) -> Unit,
    val openForward: (String) -> Unit,
    val togglePin: (String) -> Unit,
    val toggleStar: (String) -> Unit,
    val openTranslationSheet: (String) -> Unit = {},
    val openReport: (String) -> Unit,
    val dismissMessageActions: () -> Unit,
    val dismissFileDownload: () -> Unit,
    val retryFileDownload: () -> Unit,
    val selectReportReason: (ReportReason) -> Unit,
    val onReportDetailsChange: (String) -> Unit,
    val submitReport: () -> Unit,
    val confirmReportSubmit: () -> Unit,
    val cancelReportConfirmation: () -> Unit,
    val addReactionFromDetails: (String, String) -> Unit,
    val dismissReport: () -> Unit,
    val closeTranslationSheet: () -> Unit = {},
    val changeTranslationSetting: (TranslationSheetLaw.Setting) -> Unit = {},
    val incorrectTranslationReport: (String) -> (() -> Unit)? = { null },
    val dismissEmojiPicker: () -> Unit,
    val closeReactionDetails: () -> Unit,
    val selectReactionTab: (Int) -> Unit,
    val closePinnedSheet: () -> Unit,
    val onPinnedMessageTap: (String) -> Unit,
    val dismissEffectsPicker: () -> Unit,
    val toggleEffect: (Long) -> Unit,
    val selectEphemeralDuration: (EphemeralDuration) -> Unit,
    val selectEphemeralChoice: (EphemeralChoice?) -> Unit = {},
    /** #13995 — les ids serveur que le fil MONTRE (preuve d'affichage de la flamme-œil). */
    val noteDisplayed: (List<String>) -> Unit = {},
    /** #13995 — la sortie (arrière-plan) consomme les flammes-œil vues. */
    val consumeAfterReadOnExit: () -> Unit = {},
    /** #13995 — la vue unique lue et refermée consomme son compteur serveur. */
    val consumeViewOnce: (String) -> Unit = {},
    val noteViewOnceRevealed: (String) -> Unit = {},
    val leaveViewOnce: (String) -> Boolean = { true },
    /**
     * #22909 — une réponse suggérée touchée s'écrit dans le composeur, qui prend le focus ; rien ne part. Envoyée inchangée,
     * elle se déclare `suggested` (D8, #22890).
     */
    val insertSuggestedReply: (String) -> Unit = {},
    val clearEffects: () -> Unit,
    val clearPanelEffects: () -> Unit = {},
    val closeReplyThread: () -> Unit,
    val onReplyThreadReplyTap: (String) -> Unit,
    val closeForward: () -> Unit,
    val onForwardQueryChange: (String) -> Unit,
    /** The single share sheet (#13469): tick a recipient, caption, flame duration, then Send. */
    val toggleForwardRecipient: (String) -> Unit = {},
    val onForwardCaptionChange: (String) -> Unit = {},
    val onForwardDurationChange: (Int) -> Unit = {},
    val sendForward: () -> Unit = {},
    val stageFile: (File, String?) -> Unit = { _, _ -> },
    /** Un élément du panneau d'ajout rejoint la zone sous sa clé d'origine (#23090) : fichier, nom, type, clé. */
    val joinFile: (File, String, String?, String) -> Unit = { file, _, _, _ -> file.delete() },
    /** #24444 — une pièce choisie dans le Kernel s'annonce, puis arrive en mémoire. */
    val receiveKernelPiece: me.meeshy.ui.component.composer.ComposerKernelDelivery = {},
    /** #21177 — un fichier collé dans le champ rejoint le plateau en pièce `pasted`. */
    val pickPastedFile: (File, String, String?) -> Unit = { file, _, _ -> file.delete() },
    /** #21177 — un texte collé fait passer le brouillon à `pasted`. */
    val notePastedText: () -> Unit = {},
    val stageCapturedUris: suspend (List<Uri>) -> Unit = {},
    /** Une pièce en attente retouchée (#12735) : elle est remplacée à sa place. */
    val replacePendingAttachment: (id: String, bytes: ByteArray, fileName: String?, mimeType: String?) -> Unit = { _, _, _, _ -> },
    val readPendingBytes: suspend (PendingAttachment) -> ByteArray? = { null },
    /** Une vidéo en attente retouchée (#12735) : son rendu la remplace à sa place, puis s'efface. */
    val replacePendingVideo: (id: String, file: File) -> Unit = { _, file -> file.delete() },
    /** Un son en attente édité (#13462) : le fichier rendu le remplace à sa place, puis s'efface. */
    val replacePendingAudio: (id: String, file: File) -> Unit = { _, file -> file.delete() },
    /** L'auteur que les cadres de la retouche écrivent (#12734). */
    val selfAuthor: () -> me.meeshy.sdk.model.composer.look.ComposerLookPerson? = { null },
    val trayNotices: Flow<String> = emptyFlow(),
    /** #16341 — la barre de composition repliée ou dépliée, retenue par conversation ; `null` : aucune mémoire (aperçus). */
    val composerMinimized: StateFlow<Boolean>? = null,
    val setComposerMinimized: (Boolean) -> Unit = {},
    /** « Sélectionner » du menu d'appui long : entre dans le mode en semant ce message. */
    val beginSelection: (String) -> Unit = {},
    /** Coche ou décoche un message ; le verdict dit si le plafond de 100 est atteint. */
    val toggleSelection: (String) -> MessageSelection.Toggle = { MessageSelection.Toggle.Ignored },
    val endSelection: () -> Unit = {},
    /** Transférer la sélection (ids dans l'ordre du fil). */
    val forwardSelection: (List<String>) -> Unit = {},
    val deleteSelectionForEveryone: (List<String>) -> Unit = {},
    val deleteSelectionForMe: (List<String>) -> Unit = {},
    val toggleStars: (List<String>) -> Unit = {},
    /** Réagir, répondre et transférer depuis le plein écran d'un vocal (#16176). */
    val audioFullscreenReplies: me.meeshy.app.chat.audio.AudioFullscreenReplyController? = null,
    /** #21180 — « Laisser un message » : le dictaphone s'ouvre de lui-même quand l'écran de fin d'appel l'a demandé. */
    val voicemailAutoStart: StateFlow<Boolean>? = null,
    val voicemailAutoStartConsumed: () -> Unit = {},
    /** #22022 — ce que le composeur lance de lui-même à l'ouverture (caméra, pièces jointes), pris une fois. */
    val takeComposerLaunch: () -> me.meeshy.sdk.model.composer.ComposerLaunch? = { null },
)

internal fun ChatViewModel.hostActions(): ChatHostActions = ChatHostActions(
    refreshActiveCall = this::refreshActiveCall,
    onScrollHandled = this::onScrollHandled,
    scrollToMessage = this::scrollToMessage,
    loadOlder = this::loadOlder,
    loadNewer = this::loadNewer,
    returnToPresent = this::returnToPresent,
    refresh = this::refresh,
    openSearch = this::openSearch,
    onSearchQueryChange = this::onSearchQueryChange,
    previousSearchMatch = this::previousSearchMatch,
    nextSearchMatch = this::nextSearchMatch,
    closeSearch = this::closeSearch,
    selectSearchResult = this::selectSearchResult,
    startReply = this::startReply,
    onMessageLongPress = this::onMessageLongPress,
    toggleReaction = this::toggleReaction,
    openReactionDetails = this::openReactionDetails,
    openImageViewer = this::openImageViewer,
    onFileAttachmentOpen = this::onFileAttachmentOpen,
    onFileAttachmentTap = this::onFileAttachmentTap,
    onPieceSave = this::onPieceSave,
    pieceOverlayFor = this::pieceOverlayFor,
    attachmentsOf = { messageId -> messageOf(messageId)?.attachments.orEmpty() },
    galleryCarrierOf = { messageId -> controllers.find<me.meeshy.app.chat.audio.AudioFullscreenReplyController>()?.carrierOf(messageId) },
    transcriptionPlaybackProtected = { messageId ->
        MessageTranscriptionFiche.playbackIsProtected(messageOf(messageId), state.value.isEndToEnd)
    },
    onPieceReact = this::onPieceReact,
    onPieceDelete = this::onPieceDelete,
    openForwardPiece = this::openForwardPiece,
    pieceFailures = pieceFailures,
    onHubFileOpen = this::onHubFileOpen,
    onFileAttachmentShare = this::onFileAttachmentShare,
    onReplyPreviewTap = this::onReplyPreviewTap,
    showLanguage = translation::show,
    showGroupLanguage = translation::showGroup,
    onReplyCountTap = this::onReplyCountTap,
    openReplyThread = this::openReplyThread,
    retryMessage = this::retryMessage,
    onPinnedBannerTap = this::onPinnedBannerTap,
    openPinnedSheet = this::openPinnedSheet,
    onMentionSelected = this::onMentionSelected,
    greetArrivals = this::greetArrivals,
    onDraftChange = this::onDraftChange,
    onComposerLanguagePicked = this::onComposerLanguagePicked,
    answerLanguageQuestion = this::answerLanguageQuestion,
    dismissLanguageQuestion = this::dismissLanguageQuestion,
    send = this::send,
    openEffectsPicker = this::openEffectsPicker,
    cancelEdit = this::cancelEdit,
    cancelReply = this::cancelReply,
    removeClipboardContent = this::removeClipboardContent,
    setPendingPlace = this::setPendingPlace,
    clearPendingPlace = this::clearPendingPlace,
    pickFile = this::onPickFile,
    sendSticker = this::sendSticker,
    sendStickerReference = this::sendStickerReference,
    removePendingAttachment = { id -> controllers.find<ComposerTrayController>()?.remove(id) },
    stagePendingUris = { uris -> controllers.find<ComposerTrayController>()?.stageUris(uris) },
    stageFile = { file, mime ->
        val provenance = controllers.find<VoicemailComposerController>()?.voiceProvenance() ?: UploadProvenance(ContentOrigin.CAPTURED)
        controllers.find<ComposerTrayController>()?.stageFile(file, mime, provenance = provenance)
    },
    joinFile = { file, name, mime, key -> controllers.find<ComposerTrayController>()?.stageFile(file, mime, name, sourceKey = key) ?: file.delete() },
    receiveKernelPiece = { event -> controllers.find<ComposerTrayController>()?.receive(event) },
    pickPastedFile = { file, name, mime ->
        controllers.find<ComposerTrayController>()?.stageFile(file, mime, name, UploadProvenance(ContentOrigin.PASTED))
    },
    notePastedText = composerTextHolder::pasted,
    stageCapturedUris = { uris -> controllers.find<ComposerTrayController>()?.stageUrisAndWait(uris) },
    replacePendingAttachment = { id, bytes, name, mime -> controllers.find<ComposerTrayController>()?.replace(id, bytes, name, mime) },
    readPendingBytes = { item -> controllers.find<ComposerTrayController>()?.readBytes(item) },
    replacePendingVideo = { id, file -> controllers.find<ComposerTrayController>()?.replaceFile(id, file, ChatRetouchDelivery.VIDEO_MIME) ?: file.delete() },
    replacePendingAudio = { id, file -> controllers.find<ComposerTrayController>()?.replaceFile(id, file, EDITED_AUDIO_MIME) ?: file.delete() },
    selfAuthor = this::selfAuthor,
    trayNotices = controllers.find<ComposerTrayController>()?.notices ?: emptyFlow(),
    composerMinimized = controllers.find<ComposerFoldController>()?.minimized,
    setComposerMinimized = { minimized -> controllers.find<ComposerFoldController>()?.setMinimized(minimized) },
    dismissImageViewer = {
        val shown = state.value.imageViewer?.viewOnceMessageIds.orEmpty()
        dismissImageViewer()
        controllers.find<AfterReadController>()?.let { reader -> shown.forEach(reader::consumeViewOnce) }
    },
    openEmojiPicker = this::openEmojiPicker,
    startEdit = this::startEdit,
    deleteForEveryone = this::deleteForEveryone,
    deleteForMe = this::deleteForMe,
    openForward = this::openForward,
    togglePin = this::togglePin,
    toggleStar = this::toggleStar,
    openTranslationSheet = translation::openSheet,
    openReport = this::openReport,
    dismissMessageActions = this::dismissMessageActions,
    dismissFileDownload = this::dismissFileDownload,
    retryFileDownload = this::retryFileDownload,
    selectReportReason = this::selectReportReason,
    onReportDetailsChange = this::onReportDetailsChange,
    submitReport = this::submitReport,
    confirmReportSubmit = this::confirmReportSubmit,
    cancelReportConfirmation = this::cancelReportConfirmation,
    addReactionFromDetails = this::addReactionFromDetails,
    dismissReport = this::dismissReport,
    closeTranslationSheet = translation::closeSheet,
    changeTranslationSetting = translation::changeSetting,
    incorrectTranslationReport = translation::incorrectReport,
    dismissEmojiPicker = this::dismissEmojiPicker,
    closeReactionDetails = this::closeReactionDetails,
    selectReactionTab = this::selectReactionTab,
    closePinnedSheet = this::closePinnedSheet,
    onPinnedMessageTap = this::onPinnedMessageTap,
    dismissEffectsPicker = this::dismissEffectsPicker,
    toggleEffect = this::toggleEffect,
    selectEphemeralDuration = this::selectEphemeralDuration,
    selectEphemeralChoice = this::selectEphemeralChoice,
    noteDisplayed = { ids ->
        translation.noteShown(ids)
        controllers.find<AfterReadController>()?.noteDisplayed(ids)
        controllers.find<SuggestedRepliesController>()?.noteDisplayed(ids)
    },
    consumeAfterReadOnExit = { if (controllers.find<AfterReadController>()?.consumeOnExit() == true) dismissImageViewer() },
    consumeViewOnce = { id ->
        controllers.find<SuggestedRepliesController>()?.noteViewOnceClosed(id)
        controllers.find<AfterReadController>()?.consumeViewOnce(id)
    },
    noteViewOnceRevealed = { id ->
        controllers.find<AfterReadController>()?.noteViewOnceRevealed(id)
        controllers.find<SuggestedRepliesController>()?.noteViewOnceRevealed(id)
    },
    leaveViewOnce = { id ->
        controllers.find<SuggestedRepliesController>()?.noteViewOnceClosed(id)
        controllers.find<AfterReadController>()?.leaveViewOnce(id) ?: true
    },
    insertSuggestedReply = { text ->
        composerTextHolder.suggested(text)
        composerTextHolder.requestFocus()
    },
    clearEffects = this::clearEffects,
    clearPanelEffects = this::clearPanelEffects,
    closeReplyThread = this::closeReplyThread,
    onReplyThreadReplyTap = this::onReplyThreadReplyTap,
    closeForward = this::closeForward,
    onForwardQueryChange = this::onForwardQueryChange,
    toggleForwardRecipient = this::toggleForwardRecipient,
    onForwardCaptionChange = this::onForwardCaptionChange,
    onForwardDurationChange = this::onForwardDurationChange,
    sendForward = this::sendForward,
    beginSelection = { id -> controllers.find<MessageSelectionController>()?.begin(id) },
    toggleSelection = { id -> controllers.find<MessageSelectionController>()?.toggle(id) ?: MessageSelection.Toggle.Ignored },
    endSelection = { controllers.find<MessageSelectionController>()?.end() },
    forwardSelection = this::openForwardSelection,
    deleteSelectionForEveryone = this::deleteSelectionForEveryone,
    deleteSelectionForMe = this::deleteSelectionForMe,
    toggleStars = this::toggleStars,
    audioFullscreenReplies = controllers.find<me.meeshy.app.chat.audio.AudioFullscreenReplyController>(),
    voicemailAutoStart = controllers.find<VoicemailComposerController>()?.autoStart,
    voicemailAutoStartConsumed = { controllers.find<VoicemailComposerController>()?.autoStartConsumed() },
    takeComposerLaunch = { controllers.find<ComposerLaunchController>()?.take() },
)

/** Les trois portes d'une vue unique lue dans sa bulle : révélée, refermée, quittée (#26446). */
internal fun ChatHostActions.viewOnceConsumer(): ViewOnceConsumer = object : ViewOnceConsumer {
    override fun consume(messageId: String) = consumeViewOnce(messageId)
    override fun revealed(messageId: String) = noteViewOnceRevealed(messageId)
    override fun leave(messageId: String): Boolean = leaveViewOnce(messageId)
}

/** Le rendu de l'éditeur audio est un m4a (AAC), comme la prise du micro. */
private const val EDITED_AUDIO_MIME = "audio/mp4"
