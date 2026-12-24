package me.meeshy.app.chat

import java.io.File
import me.meeshy.app.chat.export.LocalLinkPreviews
import me.meeshy.ui.component.chrome.LocalGlassScene
import me.meeshy.ui.component.chrome.glassScene
import me.meeshy.ui.component.chrome.rememberGlassScene
import me.meeshy.ui.component.bubble.LocalUploadProgress
import me.meeshy.sdk.media.MediaUploadSource
import me.meeshy.sdk.media.MediaIntake
import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.graphics.graphicsLayer
import me.meeshy.sdk.model.PlainSignalAdmission
import me.meeshy.sdk.model.reading.focal.FocalMetrics
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Alignment
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleEdge
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleHost
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleHostHaptic
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleKind
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.chat.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.ui.component.bubble.LocalBubbleContactCardAccounts
import me.meeshy.ui.component.motion.rememberMotionCallGate
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.hexColor
import me.meeshy.app.chat.appearance.rememberConversationAppearance
import me.meeshy.ui.component.bubble.BubbleSkin
import me.meeshy.ui.component.bubble.LocalBubbleSkin
import me.meeshy.sdk.model.composer.ComposerAttachmentLimits

/**
 * The conversation screen: an assembly of five hosts drawn in layer order — background,
 * header, list, bottom bar and sheets — sharing one [ChatHostContext]. Each host owns its own
 * slice of the screen; this function only wires the ViewModel to them.
 */
@Composable
fun ChatScreen(
    onBack: () -> Unit,
    /** Un appel lancé depuis le fil, avec la conversation de groupe que le fil connaît (#23632). */
    onStartCall: (ChatCallRequest) -> Unit = {},
    /** Rejoindre un appel encore vivant, avec la conversation de groupe que le fil connaît (#23745). */
    onRejoinCall: (ChatRejoinRequest) -> Unit = {},
    onCreateShareLink: () -> Unit = {},
    /** True when THIS device is already engaged in a live call — suppresses the
     * « Rejoindre » pill so a minimised call viewing its own chat isn't offered
     * to rejoin the call it's already in. */
    hasLocalLiveCall: Boolean = false,
    localCall: ChatLocalCall = ChatLocalCall.NONE,
    /** Ouvre le post (story) cité par un message : le toucher de la carte de citation (#13296). */
    onOpenCitedPost: (postId: String) -> Unit = {},
    onOpenConversation: (conversationId: String) -> Unit = {},
    /** Ouvre la Progression : « Voir le jeu » dans la carte de la Flamme (#17770). */
    onOpenProgression: () -> Unit = {},
    /**
     * #16420 — la configuration de la voix (gestion du profil existant, sinon l'assistant), ouverte par la note de
     * consentement d'un vocal, la feuille des langues d'un vocal et « Configurer » du popup d'envoi.
     */
    onOpenVoiceSettings: () -> Unit = {},
    /** La feuille de réglages du partage de position, fournie par l'application (voir [ChatNavigationActions]). */
    locationSettingsSheet: @Composable (accent: Color, onDismiss: () -> Unit) -> Unit = { _, _ -> },
    viewModel: ChatViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // Un seul retour par fil : la fin de la conversation (#14645) peut arriver deux fois — la feuille
    // d'infos qui l'a rendue obsolète, puis l'événement socket — et un second pop sortirait de la liste.
    val leave = remember(onBack, state.conversationId) { OnceAction(onBack) }
    val endController = remember(viewModel) { viewModel.controllers.find<ConversationEndController>() }
    val conversationEnded by (endController?.ended ?: NOT_ENDED).collectAsStateWithLifecycle()
    LaunchedEffect(conversationEnded) { if (conversationEnded) leave() }
    ChatShellEffects(viewModel, remember(viewModel) { ChatLifecycleHooks() }, leave)
    ChatWindowCaptureShield(remember(state.messages) { ChatCaptureShield.shields(state.messages.map { it.exitOffer }) })
    val endToEndSendRefusals by viewModel.endToEndSendRefusals.collectAsStateWithLifecycle()
    val callEntry by viewModel.callEntry.collectAsStateWithLifecycle()
    val mayInviteFriends by viewModel.mayInviteFriends.collectAsStateWithLifecycle()

    // Re-probe the server for a still-active call each time the screen resumes
    // (returning from the call itself, an app relaunch mid-call) so the
    // « Rejoindre » pill reflects the server truth. Parité iOS ConversationView.
    LifecycleResumeEffect(Unit) {
        viewModel.refreshActiveCall()
        onPauseOrDispose { }
    }

    val appearance = rememberConversationAppearance(state.conversationId, state.accentColorHex)
    val accentColor = appearance.accentHex
        ?.let { hexColor(it) }
        ?.takeIf { it != Color.Unspecified }
        ?: MeeshyPalette.Indigo500
    val actions = remember(viewModel) { viewModel.hostActions() }
    val pendingPlace by viewModel.pendingPlace.collectAsStateWithLifecycle()
    val pendingTray = remember(viewModel) { viewModel.controllers.find<ComposerTrayController>() }
    val pending by (pendingTray?.state ?: NO_PENDING).collectAsStateWithLifecycle()
    val headerController = remember(viewModel) { viewModel.controllers.find<ChatHeaderController>() }
    val header by (headerController?.state ?: NO_HEADER).collectAsStateWithLifecycle()
    val selectionController = remember(viewModel) { viewModel.controllers.find<MessageSelectionController>() }
    val selection by (selectionController?.selection ?: NO_SELECTION).collectAsStateWithLifecycle()
    BackHandler(enabled = selection.isActive, onBack = actions.endSelection)
    val engagementController = remember(viewModel) { viewModel.controllers.find<ChatEngagementController>() }
    val engagementSnapshot by (engagementController?.snapshot ?: NO_ENGAGEMENT).collectAsStateWithLifecycle()
    val engagement = remember(engagementSnapshot, engagementController) {
        ChatEngagementBinding(engagementSnapshot, engagementController?.sent ?: NO_SENT)
    }
    val readingModeController = remember(viewModel) { viewModel.controllers.find<ReadingModeController>()?.let(::ThreadReadingModeViewModel) }
    val readingModeState by (readingModeController?.state ?: NO_READING_MODE).collectAsStateWithLifecycle()
    val summaryController = remember(viewModel) { viewModel.controllers.find<LivingSummaryController>() }
    val summaryBinding = remember(summaryController) {
        summaryController?.let { LivingSummaryBinding(it.agent, it.viewer, it::refreshAgent) } ?: LivingSummaryBinding.NONE
    }
    val readingMode = readingModeState?.let { modeState ->
        ChatReadingModeBinding(
            state = modeState,
            select = { readingModeController?.select(it) },
            resetToAuto = { readingModeController?.resetToAuto() },
            summary = summaryBinding,
        )
    }
    val downloadedFileIds by viewModel.downloadedFileIds.collectAsStateWithLifecycle()
    val landingState by viewModel.landingState.collectAsStateWithLifecycle()
    val governance = remember(viewModel) { viewModel.controllers.find<ConversationGovernanceController>() }
    val composerClosure by (governance?.composerClosure ?: NO_CLOSURE).collectAsStateWithLifecycle()
    val capabilities by (governance?.capabilities ?: NO_CAPABILITIES).collectAsStateWithLifecycle()
    val viewerRole by (governance?.viewerRole ?: NO_VIEWER_ROLE).collectAsStateWithLifecycle()
    val unreadAtOpening by viewModel.unreadAtOpening.collectAsStateWithLifecycle()
    val peerWithoutDevice = remember(viewModel) { viewModel.controllers.find<EndToEndPeerWithoutDeviceController>() }
    val peerSecurityKey = remember(viewModel) { viewModel.controllers.find<PeerSecurityKeyController>() }
    EndToEndPeerWithoutDeviceEffect(peerWithoutDevice, onOpenConversation)
    // « Peut-être au volant » (#18754, ACT-02) : un direct dont le pair roule en voiture fait précéder l'appel d'un second geste.
    val drivingGate = rememberMotionCallGate(
        userId = state.directPeerUserId?.takeIf { !state.isGroup },
        name = header.peerDisplayName ?: state.conversationTitle.orEmpty(),
    )
    val voiceConsent = rememberChatVoiceConsent(state.isEndToEnd, onOpenVoiceSettings)
    val host = rememberChatHostContext(
        state = state,
        composerText = viewModel.composerText,
        pending = pending,
        accentColor = accentColor,
        actions = actions,
        navigation = ChatNavigationActions(
            onBack = leave,
            onStartCall = { peerName, isVideo -> drivingGate { onStartCall(ChatCallRequest.of(callEntry, peerName, isVideo)) } },
            onRejoinCall = { call, peerName -> onRejoinCall(ChatRejoinRequest.of(callEntry, call, peerName)) },
            onCreateShareLink = onCreateShareLink,
            hasLocalLiveCall = hasLocalLiveCall,
            localCall = localCall,
            onOpenCitedPost = onOpenCitedPost,
            onOpenConversation = onOpenConversation,
            onOpenProgression = onOpenProgression,
            callEntry = callEntry,
            mayInviteFriends = mayInviteFriends,
            locationSettingsSheet = locationSettingsSheet,
        ),
        header = header,
        readingMode = readingMode,
        pendingPlace = pendingPlace,
        selection = selection,
        engagement = engagement,
        downloadedFileIds = downloadedFileIds,
        takeLandingMessageId = viewModel::takeLandingMessageId,
        landing = landingState,
        composerClosure = composerClosure,
        capabilities = capabilities,
        listGate = viewModel.listGate,
        viewerRole = viewerRole,
        unreadAtOpening = unreadAtOpening,
        peerWithoutDevice = peerWithoutDevice,
        peerSecurityKey = peerSecurityKey,
        voiceConsent = voiceConsent,
    )
    val encryptionSwitched = stringResource(R.string.conversation_encryption_switched_enabled)
    EncryptionSwitchAnnouncementEffect(remember(viewModel) { viewModel.controllers.find<EncryptionSwitchAnnouncementController>() }) {
        host.chrome.announceUnderHeader(id = "e2ee-switched", message = encryptionSwitched)
    }
    val endToEndNotSent = stringResource(R.string.chat_e2ee_send_not_sent)
    EndToEndSendRefusalEffect(endToEndSendRefusals) {
        host.chrome.announceNearComposer(id = "e2ee-send-refused", message = endToEndNotSent, kind = MeeshyStatusCapsuleKind.Failure)
    }
    val gestureRefusals by (remember(viewModel) { viewModel.controllers.find<ChatSealedGesturesController>()?.refusals } ?: NO_REFUSALS)
        .collectAsStateWithLifecycle()
    val gestureNotSent = stringResource(R.string.chat_e2ee_gesture_not_sent)
    EndToEndSendRefusalEffect(gestureRefusals) {
        host.chrome.announceNearComposer(id = "e2ee-gesture-refused", message = gestureNotSent, kind = MeeshyStatusCapsuleKind.Failure)
    }

    val cardsViewModel: ChatContactCardsViewModel = hiltViewModel()
    val uploadProgress = hiltViewModel<ChatUploadProgressViewModel>().progress
    val voicePlayback: ChatAudioViewModel = hiltViewModel()
    val transcriptionRequests: ChatTranscriptionRequestsViewModel = hiltViewModel()
    val isEndToEnd = state.isEndToEnd
    val clearance = remember(cardsViewModel, state.conversationId, state.encryptionMode, isEndToEnd) {
        cardsViewModel.clearance(state.conversationId, state.encryptionMode)
    }
    val contactCards = remember(cardsViewModel, viewModel, isEndToEnd, clearance) {
        ChatContactCardAccounts(cardsViewModel.lookup, isEndToEnd, clearance, viewModel::downloadedFileUri)
    }
    // #13790 — relu à chaque recomposition, jamais retenu : une conversation confirmée claire en cours d'écran ouvre aussitôt
    // ses gestes, et un fil qui montre du bout en bout les ferme.
    val signalClearance = PlainSignalAdmission.clearanceOf(
        cardsViewModel.clearance(state.conversationId, state.encryptionMode),
        threadShowsEndToEnd = isEndToEnd,
        sealsSignals = state.endToEndTextOpen,
    )
    // Async OpenGraph link previews: the store dies with the screen — nothing leaks to the next user.
    val linkPreviewScope = rememberCoroutineScope()
    val linkPreviews = remember { LinkPreviewStore(linkPreviewScope) }
    CompositionLocalProvider(
        LocalLinkPreviews provides linkPreviews,
        LocalBubbleContactCardAccounts provides contactCards,
        LocalUploadProgress provides uploadProgress,
        LocalChatContactCardScope provides contactCards::underConversation,
        LocalChatSignalClearance provides signalClearance,
        LocalChatVoicePlayback provides voicePlayback,
        LocalChatTranscriptionRequests provides transcriptionRequests.offeredIn(isEndToEnd),
        LocalChatPolls provides remember(viewModel) { viewModel.controllers.find<ChatPollController>() },
        LocalBubbleSkin provides remember(appearance.personalAccentHex) { BubbleSkin.of(appearance.personalAccentHex) },
    ) {
    ChatBackgroundHost(appearance, state, host.chrome.backdropDrift) {
        // L'en-tête est une bande FLOTTANTE posée au-dessus du fil (iOS : ZStack, zIndex 100) :
        // sa hauteur mesurée décale le haut du fil (`bandHeight`), et les bulles passent dessous.
        var headerHeightPx by remember { mutableIntStateOf(0) }
        val headerHeight = with(LocalDensity.current) { headerHeightPx.toDp() }
        // La barre de composition FLOTTE aussi (iOS : `ConversationComposerDock` superposé au fil) :
        // sa hauteur mesurée, clavier compris, devient la réserve basse du fil, et les bulles
        // défilent sous le verre.
        var composerHeightPx by remember { mutableIntStateOf(0) }
        // Le panneau d'ajout que le doigt porte ne refait pas le fil à chaque image (#26142) : la réserve suit une fois posé, et
        // l'onglet qui couvre toute la fenêtre la laisse telle quelle.
        var composerMeasuredPx by remember { mutableIntStateOf(0) }
        val composerPanel = host.chrome.composerPanel
        val threadWaits = composerPanel.moving || composerPanel.whole
        LaunchedEffect(threadWaits) { if (!threadWaits) composerHeightPx = composerMeasuredPx }
        val composerHeight = with(LocalDensity.current) { composerHeightPx.toDp() }
        val listBottomInset = rememberKeyboardFollowingInset(composerHeight + MeeshySpacing.sm, rememberComposerKeyboardState())
        val threadScene = rememberGlassScene(motion = { host.chrome.backdropDrift.distancePx })
        Scaffold(containerColor = Color.Transparent) { _ ->
            Box(Modifier.fillMaxSize()) {
                Box(Modifier.glassScene(threadScene)) {
                    ChatListHost(
                        host,
                        topInset = headerHeight,
                        bottomInset = listBottomInset,
                    )
                }
                // Pendant le geste du doigt l'en-tête et la barre de saisie glissent vers leur bord en se
                // fondant, et reviennent doigt levé (iOS `EdgeHiddenChrome`, `FocalChromeReturn`) ; sauf
                // recherche ouverte ou suggestions de mention.
                val chromeHidden = host.chrome.threadScroll.chromeHidden && !state.search.isActive && !state.mention.isActive
                Box(
                    Modifier
                        .onSizeChanged { headerHeightPx = it.height }
                        .hiddenTowardsEdge(chromeHidden, ChromeEdge.Top)
                        .yieldsToPanel(composerPanel),
                ) {
                    ChatHeaderHost(host, remember(viewModel) { viewModel.controllers.find<ChatServerSearch>() })
                }
                MeeshyStatusCapsuleHost(
                    item = host.chrome.headerNotice,
                    onDismiss = { id -> if (host.chrome.headerNotice?.id == id) host.chrome.headerNotice = null },
                    modifier = Modifier.padding(top = headerHeight),
                    edge = MeeshyStatusCapsuleEdge.Top,
                )
                // Ce que le fil dit d'un geste fait près de la saisie se pose juste au-dessus du composeur.
                MeeshyStatusCapsuleHost(
                    item = host.chrome.composerNotice,
                    onDismiss = { id -> if (host.chrome.composerNotice?.id == id) host.chrome.composerNotice = null },
                    modifier = Modifier.padding(bottom = composerHeight),
                    edge = MeeshyStatusCapsuleEdge.Bottom,
                    haptic = MeeshyStatusCapsuleHostHaptic.None,
                )
                Box(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .onSizeChanged {
                            composerMeasuredPx = it.height
                            if (!composerPanel.moving && !composerPanel.whole) composerHeightPx = it.height
                        }
                        .hiddenTowardsEdge(chromeHidden, ChromeEdge.Bottom),
                ) {
                    CompositionLocalProvider(LocalGlassScene provides threadScene) { ChatBottomBarHost(host) }
                }
            }
        }
        ChatSheetsHost(host)
    }
    }
}

/**
 * The bytes + display name + declared content-type read back from a picked content Uri.
 */
internal data class PickedAttachment(
    val file: File,
    val fileName: String,
    val mimeType: String?,
) {
    /** Les octets, pour une IMAGE à retoucher seulement : un média plus gros reste sur son fichier. */
    val bytes: ByteArray get() = file.readBytes()
}

/**
 * Copies a document/photo the user picked from the system picker, IN A STREAM, into a private file
 * ([MediaIntake]), resolving its display name and the platform's declared content-type. Returns
 * `null` when the stream cannot be opened (a revoked grant / deleted document) or when the file is
 * above the upload ceiling ([ComposerAttachmentLimits.MAX_UPLOAD_BYTES]), which stops the copy at
 * the first octet over: a long video is never pulled into memory nor fully copied.
 */
internal fun readPickedAttachment(context: Context, uri: Uri): PickedAttachment? {
    val resolver = context.contentResolver
    val fileName = queryDisplayName(resolver, uri) ?: uri.lastPathSegment ?: "attachment"
    val mimeType = resolver.getType(uri)
    val item = runCatching {
        resolver.openInputStream(uri)?.use { MediaIntake.copy(it, context.cacheDir, fileName, mimeType.orEmpty(), ComposerAttachmentLimits.MAX_UPLOAD_BYTES) }
    }.getOrNull() ?: return null
    val file = (item.source as? MediaUploadSource.OnDisk)?.file ?: return null
    return PickedAttachment(file = file, fileName = fileName, mimeType = mimeType)
}

private fun queryDisplayName(resolver: ContentResolver, uri: Uri): String? =
    runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (!cursor.moveToFirst()) return@use null
            val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (index >= 0) cursor.getString(index) else null
        }
    }.getOrNull()

private val NO_CLOSURE: kotlinx.coroutines.flow.StateFlow<me.meeshy.sdk.model.ComposerClosure?> = kotlinx.coroutines.flow.MutableStateFlow(null)
private val NO_CAPABILITIES: kotlinx.coroutines.flow.StateFlow<me.meeshy.sdk.model.conversationlist.ConversationRowMenuCapabilities?> = kotlinx.coroutines.flow.MutableStateFlow(null)
private val NO_VIEWER_ROLE: kotlinx.coroutines.flow.StateFlow<String?> = kotlinx.coroutines.flow.MutableStateFlow(null)
private val NOT_ENDED: kotlinx.coroutines.flow.StateFlow<Boolean> = kotlinx.coroutines.flow.MutableStateFlow(false)
private val NO_REFUSALS: kotlinx.coroutines.flow.StateFlow<Int> = kotlinx.coroutines.flow.MutableStateFlow(0)

/** Une action qui ne s'exécute qu'une fois : le retour d'un fil qui se ferme (#14645). */
internal class OnceAction(private val action: () -> Unit) : () -> Unit {
    private var done = false

    override fun invoke() {
        if (done) return
        done = true
        action()
    }
}

/**
 * #16420 — le consentement vocal du fil, lu à l'ouverture et RELU à chaque retour au premier plan (la configuration de la
 * voix vient peut-être de l'accorder) ; un octroi refusé depuis le popup d'envoi se dit (iOS `conversation.voiceConsent.failed`).
 */
@Composable
private fun rememberChatVoiceConsent(
    isEndToEnd: Boolean,
    onOpenVoiceSettings: () -> Unit,
    viewModel: ChatVoiceConsentViewModel = hiltViewModel(),
): ChatVoiceConsentBinding {
    LifecycleResumeEffect(viewModel) {
        viewModel.refresh()
        onPauseOrDispose { }
    }
    val context = LocalContext.current
    val failed = stringResource(R.string.chat_voice_consent_failed)
    LaunchedEffect(viewModel, failed) {
        viewModel.grantFailures.collect { Toast.makeText(context, failed, Toast.LENGTH_LONG).show() }
    }
    val missing by viewModel.missing.collectAsStateWithLifecycle()
    val granting by viewModel.granting.collectAsStateWithLifecycle()
    val open by rememberUpdatedState(onOpenVoiceSettings)
    val refusal by viewModel.refusal.collectAsStateWithLifecycle()
    refusal?.takeIf { !isEndToEnd }?.let { waiting ->
        ChatVoiceConsentDialog(
            onAccept = { viewModel.grantThenTranscribe(waiting) },
            onLater = viewModel::dismissRefusal,
            onConfigure = {
                viewModel.dismissRefusal()
                open()
            },
            onDismiss = viewModel::dismissRefusal,
        )
    }
    return remember(viewModel, missing, granting, isEndToEnd) {
        if (isEndToEnd) ChatVoiceConsentBinding.NONE else ChatVoiceConsentBinding(
            missing = missing,
            openSettings = { open() },
            claimSendPrompt = viewModel::claimSendPrompt,
            grantThenSend = viewModel::grantThenSend,
            granting = granting,
        )
    }
}

/** #13794 — le passage au bout en bout fait sous les yeux du fil s'annonce, avec le libellé d'iOS, sous l'en-tête. */
@Composable
private fun EncryptionSwitchAnnouncementEffect(announcer: EncryptionSwitchAnnouncementController?, onSwitched: () -> Unit) {
    val announce by rememberUpdatedState(onSwitched)
    LaunchedEffect(announcer) {
        announcer?.announcements?.collect { announce() }
    }
}

/**
 * #18975 — un envoi chiffré qui n'a pas pu partir se dit, traduit, UNE fois : ni une recomposition ni l'écran recréé
 * (rotation, retour au fil) ne rejouent l'avis (audit de #19077, P10). Son texte est déjà revenu dans le composeur ;
 * l'avis se pose juste au-dessus de lui ([onRefused]).
 */
@Composable
internal fun EndToEndSendRefusalEffect(refusals: Int, onRefused: () -> Unit) {
    val announce by rememberUpdatedState(onRefused)
    var announced by rememberSaveable { mutableIntStateOf(refusals) }
    LaunchedEffect(refusals) {
        if (refusals > announced) announce()
        announced = refusals
    }
}
