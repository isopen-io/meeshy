package me.meeshy.app.chat

import me.meeshy.sdk.model.TypingNames
import me.meeshy.sdk.e2ee.libsignal.EndToEndThreadAccess
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.composer.look.ComposerLookPerson
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.work.WorkManager
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.onEach
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.model.ApiConversation
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.call.ActiveCallRepository
import me.meeshy.sdk.chat.ConversationDraftStore
import me.meeshy.sdk.chat.LocallyHiddenMessagesStore
import me.meeshy.sdk.chat.StarredMessagesStore
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.OpenConversationRegistry
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.lang.ComposeLanguageDefault
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.lang.LanguageIdentifying
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.media.NetworkConditionMonitor
import me.meeshy.sdk.mention.MentionContacts
import me.meeshy.sdk.mention.MentionSearch
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.LiveLocationEventFold
import me.meeshy.sdk.model.MentionCandidate
import me.meeshy.sdk.model.mention.MentionContext
import me.meeshy.sdk.model.mention.MentionLookupLaw
import me.meeshy.sdk.model.MessagePinToggle
import me.meeshy.sdk.model.NetworkCondition
import me.meeshy.sdk.model.PinAction
import me.meeshy.sdk.model.call.HeaderCallEntry
import me.meeshy.sdk.model.report.ReportReason
import me.meeshy.app.chat.piece.PieceCapabilities
import me.meeshy.app.chat.piece.PieceOverlayModel
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.util.resolveMediaUrl
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.outbox.OutboxFlushWorker
import me.meeshy.sdk.privacy.PrivacyPreferencesStore
import me.meeshy.sdk.reaction.EmojiUsageStore
import me.meeshy.sdk.outbox.OutOfThreadSendGate
import me.meeshy.sdk.reaction.InMemoryRecentEmojiStore
import me.meeshy.sdk.reaction.OwnReactionWithdrawals
import me.meeshy.sdk.reaction.ReactionRepository
import me.meeshy.sdk.reaction.RecentEmojiStore
import me.meeshy.sdk.report.ReportRepository
import me.meeshy.sdk.session.AnonymousSessionStore
import me.meeshy.sdk.friend.BlockCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.socket.collectArrived
import me.meeshy.ui.component.bubble.BubbleContent

/**
 * The conversation screen's ViewModel: it owns the single [ChatUiState] and the lifecycle
 * (init wiring, socket frames, teardown), and delegates each responsibility to a controller
 * built from its own constructor dependencies — [ChatComposerController] (draft, mentions,
 * send), [ChatReactionController], [ChatTranslationController] (Prisme gestures) and
 * [ChatReplyJumpController]. Its public functions keep their signatures; the screen never
 * knows which controller answers.
 *
 * Further slices are contributed as [ChatController]s through the `@IntoSet` multibinding
 * ([ChatControllerModule]); each holds its own state and is reached from [controllers] — no
 * lot adds a field to [ChatUiState].
 */
@HiltViewModel
class ChatViewModel @Inject constructor(
    private val messageRepository: MessageRepository,
    private val conversationRepository: ConversationRepository,
    private val sessionRepository: SessionRepository,
    reactionRepository: ReactionRepository,
    emojiUsageStore: EmojiUsageStore,
    private val locallyHiddenStore: LocallyHiddenMessagesStore,
    private val starredStore: StarredMessagesStore,
    private val messageSocketManager: MessageSocketManager,
    private val workManager: WorkManager,
    private val config: MeeshyConfig,
    private val clock: CacheClock,
    draftStore: ConversationDraftStore,
    private val activeCallRepository: ActiveCallRepository,
    private val reportRepository: ReportRepository,
    mediaUploadQueue: MediaUploadQueue,
    mentionSearch: MentionSearch,
    anonymousSessionStore: AnonymousSessionStore,
    private val privacyPreferencesStore: PrivacyPreferencesStore,
    private val networkConditionMonitor: NetworkConditionMonitor,
    private val fileAttachmentDownloader: FileAttachmentDownloader,
    savedStateHandle: SavedStateHandle,
    contributedControllers: Set<@JvmSuppressWildcards ChatController> = emptySet(),
    recentEmojiStore: RecentEmojiStore = InMemoryRecentEmojiStore(),
    languageIdentifier: LanguageIdentifying = LanguageIdentifying.Unavailable,
    private val blockCache: BlockCache = BlockCache(),
    ownReactionWithdrawals: OwnReactionWithdrawals,
    outOfThreadSendGate: OutOfThreadSendGate,
    mentionContacts: MentionContacts = MentionContacts.None,
    /** #14591 — le texte d'un tête-à-tête chiffré de bout en bout part scellé, et le fil relit son clair au coffre. */
    private val endToEnd: EndToEndThreadAccess = EndToEndThreadAccess.None,
    private val openConversations: OpenConversationRegistry,
    reactionRows: me.meeshy.sdk.reaction.ReactionRowStore? = null,
    private val pendingPreviews: me.meeshy.sdk.media.PendingMediaPreviewing = me.meeshy.sdk.media.PendingMediaPreviewing.None,
    translationsFetcher: me.meeshy.sdk.conversation.MessageTranslationsFetcher? = null,
    audioTranslationTracker: me.meeshy.sdk.attachment.AudioTranslationRequestTracker? = null,
    /** #21923 — la conversation et la dernière fenêtre déjà décodées : la première image du fil, sans attendre. */
    private val openingMemory: me.meeshy.sdk.conversation.ConversationOpeningMemory = me.meeshy.sdk.conversation.ConversationOpeningMemory(),
    shareFromDevice: me.meeshy.sdk.share.ShareDeviceSending = me.meeshy.sdk.share.ShareDeviceSending.None,
    /**
     * Où se projettent les bulles d'une fenêtre (#21928) : Hilt y pose `Dispatchers.Default`, hors du fil principal qui
     * ne fait que les poser. Le défaut ne sert qu'aux constructions directes (témoins), qui gardent leur répartiteur.
     */
    @me.meeshy.core.common.DefaultDispatcher
    private val projectionDispatcher: kotlinx.coroutines.CoroutineDispatcher = kotlinx.coroutines.Dispatchers.Main.immediate,
) : ViewModel() {

    private val conversationId: String = checkNotNull(savedStateHandle[CONVERSATION_ID_ARG]) {
        "ChatViewModel requires a '$CONVERSATION_ID_ARG' navigation argument"
    }

    /**
     * An incoming quick-reply/deep-link draft (`meeshy://conversation/{id}?draft=...`),
     * e.g. from a future Quick Reply widget. Seeded into [_state] below so it wins over
     * whatever [DraftAutosave.restore] would otherwise restore from the draft store — that
     * function's own idle guard (`currentDraft.isNotBlank() -> null`) already refuses to
     * clobber a non-empty composer, so no separate precedence rule is needed here; a
     * blank/absent arg leaves the composer empty exactly as before, letting the stored
     * draft restore normally. Navigation has already decoded the arg: it is taken verbatim (#23906).
     */
    private val initialDraft: String? = savedStateHandle.get<String>(DRAFT_ARG)?.takeIf { it.isNotBlank() }

    private var landingMessageId: String? = savedStateHandle.get<String>(LANDING_MESSAGE_ID_ARG)?.takeIf { it.isNotBlank() }

    /** The message this conversation was opened ON (route arg `messageId`), handed out ONCE: a later open or recomposition never replays the jump. */
    fun takeLandingMessageId(): String? = landingMessageId.also { landingMessageId = null }

    private val _state = MutableStateFlow(
        ChatUiState(conversationId = conversationId, endToEndAvailable = endToEnd !== EndToEndThreadAccess.None, showSkeleton = true),
    )
    val state: StateFlow<ChatUiState> = _state.asStateFlow()

    internal val composerTextHolder = ComposerTextHolder(initialDraft.orEmpty())

    /**
     * The composer's text, apart from [state]: typing moves only this flow, so the message
     * list (which reads [state]) is not recomposed per character.
     */
    val composerText: StateFlow<ComposerTextState> = composerTextHolder.flow
    private val _callEntry = MutableStateFlow<HeaderCallEntry?>(null)

    /** The header's call entry ([HeaderCallEntry.resolve], iOS parity): `null` hides every
     * call button (guest, global, broadcast…), `canStart == false` keeps only « Rejoindre ». */
    val callEntry: StateFlow<HeaderCallEntry?> = _callEntry.asStateFlow()

    private val _mayInviteFriends = MutableStateFlow(false)

    /** « Inviter mes amis » : le verdict de `ConversationActionPolicy.invite` (groupe modéré, publique, Global). */
    val mayInviteFriends: StateFlow<Boolean> = _mayInviteFriends.asStateFlow()

    private val recipientCount = MutableStateFlow(0)
    private val typingCleanupJobs = mutableMapOf<String, Job>()

    /**
     * #5189 — per-message memoization for [BubbleContentBuilder.build], owned
     * by this ViewModel instance (one cache per conversation screen). See its
     * own doc-comment for why the combine chain feeding the bubble projection must not
     * re-run Prisme resolution for a message none of the changed inputs concern.
     */
    private val bubbleMemo = BubbleMemoCache()

    /** Ce qui retient l'application des enrichissements de la liste : geste en cours, liste endormie. */
    internal val listGate = ChatListUpdateGate()

    /**
     * The cached message window behind the bubbles, mirrored from the cache stream — read
     * by the controllers and the language-explorer projection, which rebuilds live off it
     * (a translation landing → new content).
     */
    private val latestMessages = MutableStateFlow<List<LocalMessage>>(emptyList())

    /** Latches once the first load of the window answered (cache, revalidation, or its failure) — #13793. */
    private val windowAnswered = MutableStateFlow(false)
    private var avatarByUserId: Map<String, String?> = emptyMap()

    /** The unread count captured from the cache **before** the open marks it read — the [UnreadMarker] input. */
    private val initialUnreadCount = MutableStateFlow<Int?>(null)

    /** The SERVER count the unread separator announces (#7525), apart from [state]; `null` until the first emission. */
    val unreadAtOpening: StateFlow<Int?> = initialUnreadCount.asStateFlow()
    private var openingCursor = UnreadCursor.of(null, null)

    private val screenState = ChatStateAccess(_state)

    private val composer = ChatComposerController(
        scope = viewModelScope,
        state = screenState,
        conversationId = conversationId,
        messages = latestMessages,
        messageRepository = messageRepository,
        sessionRepository = sessionRepository,
        draftStore = draftStore,
        mediaUploadQueue = mediaUploadQueue,
        mentionSearch = mentionSearch,
        anonymousSessionStore = anonymousSessionStore,
        messageSocketManager = messageSocketManager,
        workManager = workManager,
        clock = clock,
        pendingTray = { controllers.find<ComposerTrayController>() },
        composerText = composerTextHolder,
        recentEmojis = recentEmojiStore,
        languageIdentifier = languageIdentifier,
        mentionContacts = mentionContacts,
        endToEnd = endToEnd,
        pendingPreviews = pendingPreviews,
        readMentionOpenness = { id -> conversationRepository.getById(id).getOrNull()?.openCommunity },
    )

    private val reactions = ChatReactionController(
        scope = viewModelScope,
        state = screenState,
        conversationId = conversationId,
        messageRepository = messageRepository,
        reactionRepository = reactionRepository,
        sessionRepository = sessionRepository,
        emojiUsageStore = emojiUsageStore,
        messageSocketManager = messageSocketManager,
        workManager = workManager,
        ownReactionWithdrawals = ownReactionWithdrawals,
        rowStore = reactionRows,
        endToEnd = endToEnd,
    )
    private val sealedGestures get() = controllers.find<ChatSealedGesturesController>()

    private val translation = ChatTranslationController(
        scope = viewModelScope,
        state = screenState,
        messages = latestMessages,
        messageRepository = messageRepository,
        sessionRepository = sessionRepository,
        messageSocketManager = messageSocketManager,
        conversationId = conversationId,
        requestAttachmentTranslation = audioTranslationTracker?.asExplorerRequest(),
        fetchTranslations = translationsFetcher?.asExplorerFetch(),
        audioPendingKeys = audioTranslationTracker?.pendingKeys ?: kotlinx.coroutines.flow.flowOf(emptySet()),
    )

    private val replyJump = ChatReplyJumpController(screenState)

    private val landing = ChatLandingController(conversationId, screenState, messageRepository, viewModelScope)

    private val forward = ChatForwardController(
        scope = viewModelScope,
        state = screenState,
        conversationId = conversationId,
        messages = latestMessages,
        messageRepository = messageRepository,
        sessionRepository = sessionRepository,
        workManager = workManager,
        outOfThread = outOfThreadSendGate,
        blockedUserIds = { blockCache.currentBlockedIds }, fromDevice = shareFromDevice,
    )

    private val fileDownload = ChatFileDownloadController(
        scope = viewModelScope,
        state = screenState,
        messages = latestMessages,
        downloader = fileAttachmentDownloader,
        config = config,
    )

    /** The controllers lots contributed to this conversation, looked up by type. */
    val controllers: ChatControllers = ChatControllers(contributedControllers)

    init {
        openConversations.open(conversationId)
        // #21923 — la première image : la conversation que la liste a décodée, et la dernière fenêtre montrée.
        openingMemory.conversation(conversationId)?.let(::applyConversation)?.takeIf { it.isPlain }
            ?.let { openingMemory.window(conversationId) }?.let(::paintRemembered)
        // Capture the unread count from the cached conversation BEFORE marking it
        // read (which zeroes it), then mark read. The first Room emission carries
        // the current cached value, so this never blocks beyond it.
        viewModelScope.launch {
            val opening = openingMemory.conversation(conversationId) ?: conversationRepository.conversationStream(conversationId).first()
            openingCursor = UnreadCursor.of(opening, sessionRepository.currentUser.value?.id)
            val unread = openingCursor.serverUnreadCount
            initialUnreadCount.value = unread
            if (unread > 0) {
                withTimeoutOrNull(ReadAcknowledgement.WINDOW_WAIT_MILLIS) { windowAnswered.first { it } }
            }
            markConversationReadOnOpening(unreadAtOpening = unread)
        }

        // Latch the "new messages" boundary once, when both the initial unread
        // count and a non-empty message window are known. A later message arrival
        // never re-derives it (the boundary is stable for the session).
        viewModelScope.launch {
            initialUnreadCount.filterNotNull().first()
            val bubbles = _state.map { it.messages }.first { it.isNotEmpty() }
            val firstUnread = UnreadMarker.firstUnreadId(bubbles, openingCursor, sessionRepository.currentUser.value?.id)
            _state.update {
                it.copy(firstUnreadMessageId = firstUnread, unreadBoundaryResolved = true)
            }
        }

        viewModelScope.launch { composer.loadComposerPermissions() }

        refreshActiveCall()

        viewModelScope.launch { composer.restoreStoredDraft() }

        reactions.start()

        // #14071, #14183 — la liste « @ » : le roster SERVI et la portée de la conversation ; pour un
        // invité de lien, les auteurs du fil qui lui sont servis (son roster ne porte que sa ligne).
        // #24605 — l'ouverture de la communauté, servie par le seul détail, lu au premier « @ » ; une ligne qui la tait ne l'efface pas.
        viewModelScope.launch {
            combine(
                conversationRepository.conversationStream(conversationId).filterNotNull(),
                latestMessages,
                composer.mentionOpenness,
            ) { conversation, messages, openness -> Triple(conversation, messages, openness) }.collect { (conversation, messages, openness) ->
                composer.rememberMentionOpenness(conversation.openCommunity)
                val currentUser = sessionRepository.currentUser.value
                val isGuest = currentUser?.isAnonymous == true
                composer.updateMentionRoster(
                    roster = MentionLookupLaw.knownRoster(
                        roster = MentionRoster.fromParticipants(conversation.participants, excludeUserId = currentUser?.id),
                        threadAuthors = MentionRoster.fromMessageAuthors(messages.map { it.message }, excludeUserId = currentUser?.id),
                        isGuest = isGuest,
                    ),
                    context = MentionContext.of(conversation, currentUser?.id, isGuest, knownOpenCommunity = openness),
                    participants = conversation.participants,
                    readsOpenness = MentionContext.readsOpenness(conversation, currentUser?.id, isGuest, openness),
                )
            }
        }

        viewModelScope.launch {
            conversationRepository.conversationStream(conversationId).filterNotNull().collect { applyConversation(it) }
        }

        forward.followConversationsWhileOpen { conversationRepository.conversationsStream() }

        viewModelScope.launch {
            combine(
                endToEnd.overlay(
                    conversationId,
                    messageRepository.messagesStream(
                        conversationId,
                        onSyncError = { error ->
                            windowAnswered.value = true
                            _state.update {
                                it.copy(errorMessage = error.message, showSkeleton = false, isSyncing = false)
                            }
                        },
                    ).onEach { result -> result.windowOrNull()?.let { openingMemory.rememberWindow(conversationId, it) } },
                ).coalesced(listGate, enriched = ChatUpdateCoalescer::enrichedIds),
                sessionRepository.currentUser,
                reactions.ownReactions,
                translation.showingOriginal,
                recipientCount,
            ) { result, user, own, originals, recipients ->
                BubbleInputs(result, user, own, originals, recipients)
            }
                .combine(locallyHiddenStore.hidden) { inputs, hidden -> inputs to hidden }
                .combine(starredStore.starred) { (inputs, hidden), starred ->
                    Triple(inputs, hidden, starred.ids)
                }
                .combine(translation.activeLanguageOverride) { triple, overrides -> triple to overrides }
                .combine(
                    privacyPreferencesStore.preferences
                        .map { it.showReadReceipts }
                        .distinctUntilChanged(),
                ) { pair, showReadReceipts -> pair to showReadReceipts }
                .combine(
                    networkConditionMonitor.condition
                        .map { it == NetworkCondition.OFFLINE }
                        .distinctUntilChanged(),
                ) { data, isOffline -> data to isOffline }
                .map { (data, isOffline) ->
                    val (pair, showReadReceipts) = data
                    val (triple, overrides) = pair
                    val (inputs, hidden, starredIds) = triple
                    val (result, user, own, originals, recipients) = inputs
                    ProjectedWindow(
                        result = result,
                        ownReactions = own,
                        bubbles = result.projectBubbles(
                            user, own, originals, config.apiBaseUrl, recipients, hidden, starredIds,
                            overrides, showReadReceipts, isOffline, bubbleMemo,
                        ),
                        showReadReceipts = showReadReceipts,
                        isOffline = isOffline,
                    )
                }
                .flowOn(projectionDispatcher)
                .collect { projected ->
                    val result = projected.result
                    latestMessages.value = result.windowOrNull() ?: latestMessages.value
                    if (ReadAcknowledgement.windowAnswered(result)) windowAnswered.value = true
                    _state.update { current ->
                        val next = current.applyProjection(result, projected.bubbles, projected.ownReactions)
                        next.copy(
                            search = next.search.reconciled(next.messages.toSearchable()),
                            isOffline = projected.isOffline,
                            showReadReceipts = projected.showReadReceipts,
                        )
                    }
                }
        }

        translation.start()
        landingMessageId?.let(landing::land)

        viewModelScope.launch {
            launch {
                messageSocketManager.messageReceived.collectArrived { event ->
                    if (event.conversationId == conversationId) {
                        if (IncomingMessageCompletion.needsRest(event)) completeIncoming(event)
                        markConversationRead(arrived = event)
                    }
                }
            }
            launch {
                messageSocketManager.transcriptionReady.collectArrived { event ->
                    if (event.conversationId == conversationId) {
                        messageRepository.applyTranscription(
                            event.messageId,
                            event.attachmentId,
                            event.transcription.text,
                            event.transcription.language,
                            event.transcription.confidence,
                            event.transcription.durationMs,
                        )
                    }
                }
            }
            launch {
                messageSocketManager.audioTranslationReady.collectArrived { event ->
                    if (event.conversationId == conversationId) {
                        val audio = event.translatedAudio
                        messageRepository.applyAudioTranslation(
                            event.messageId,
                            event.attachmentId,
                            event.language,
                            audio.url,
                            audio.transcription,
                            audio.durationMs,
                            audio.format,
                            audio.cloned,
                            audio.quality,
                            audio.voiceModelId,
                            audio.ttsModel,
                        )
                    }
                }
            }
            launch {
                messageSocketManager.readStatusUpdated.collectArrived { event ->
                    if (event.conversationId != conversationId) return@collectArrived
                    val ownId = sessionRepository.currentUser.value?.id ?: return@collectArrived
                    messageRepository.applyReadStatusSummary(conversationId, event.summary, ownId)
                }
            }
        }

        viewModelScope.launch {
            launch {
                messageSocketManager.typingStarted.collect { event ->
                    if (event.conversationId == conversationId) {
                        val name = TypingNames.inConversation(event)
                        typingCleanupJobs[event.userId]?.cancel()
                        _state.update { s ->
                            s.copy(
                                typingParticipants = TypingParticipants.started(
                                    current = s.typingParticipants,
                                    userId = event.userId,
                                    name = name,
                                    selfId = sessionRepository.currentUser.value?.id,
                                    avatarUrl = avatarByUserId[event.userId],
                                ),
                            )
                        }
                        typingCleanupJobs[event.userId] = viewModelScope.launch {
                            delay(TYPING_TIMEOUT_MS)
                            removeTypingUser(event.userId)
                        }
                    }
                }
            }
            launch {
                messageSocketManager.typingStopped.collect { event ->
                    if (event.conversationId == conversationId) {
                        typingCleanupJobs.remove(event.userId)?.cancel()
                        removeTypingUser(event.userId)
                    }
                }
            }
            launch {
                messageSocketManager.liveLocationStarted.collect { event ->
                    if (event.conversationId != conversationId) return@collect
                    _state.update {
                        it.copy(liveLocations = LiveLocationEventFold.started(it.liveLocations, event, clock.nowMillis()))
                    }
                }
            }
            launch {
                messageSocketManager.liveLocationUpdated.collect { event ->
                    if (event.conversationId != conversationId) return@collect
                    _state.update {
                        it.copy(liveLocations = LiveLocationEventFold.updated(it.liveLocations, event, clock.nowMillis()))
                    }
                }
            }
            launch {
                messageSocketManager.liveLocationStopped.collect { event ->
                    if (event.conversationId != conversationId) return@collect
                    _state.update {
                        it.copy(liveLocations = LiveLocationEventFold.stopped(it.liveLocations, event))
                    }
                }
            }
        }

        controllers.attachAll(ChatScreenHost(conversationId, viewModelScope, screenState, latestMessages, initialUnreadCount))
    }

    /**
     * Mark-as-read never surfaces an error: the badge is non-critical and the
     * queued receipt retries with the outbox on reconnect. An unreadable sealed message is never
     * acknowledged « read » ([ReadAcknowledgement], #13793) : the conversation is simply left unread.
     */
    private suspend fun markConversationRead(arrived: ApiMessage? = null) = quietly {
        val unread = conversationRepository.conversationStream(conversationId).first()?.unreadCount ?: 0
        if (!mayAcknowledge(unread, arrived)) return@quietly
        if (conversationRepository.markReadOptimistic(conversationId, readDeclaration(unread, arrived))) {
            workManager.enqueue(OutboxFlushWorker.buildRequest())
        }
    }

    /**
     * The opening decides on what it CAPTURED, not on what the cache says by the time the window has
     * loaded : a list sync zeroes the badge of the open conversation without any receipt (#13793), so a
     * later read of the counter would find 0 and queue nothing while the server keeps counting. An
     * unread opening therefore sends its receipt whatever the badge reads now ; a conversation that was
     * already read keeps the plain optimistic path (a no-op on a zero badge).
     */
    private suspend fun markConversationReadOnOpening(unreadAtOpening: Int) = quietly {
        if (!mayAcknowledge(unreadAtOpening, arrived = null)) return@quietly
        val declaration = readDeclaration(unreadAtOpening, arrived = null)
        val queued = if (unreadAtOpening > 0) {
            conversationRepository.acknowledgeRead(conversationId, declaration)
        } else {
            conversationRepository.markReadOptimistic(conversationId, declaration)
        }
        if (queued) workManager.enqueue(OutboxFlushWorker.buildRequest())
    }

    private fun readDeclaration(unread: Int, arrived: ApiMessage?) = ReadReceiptComposition.declaration(
        window = latestMessages.value.map { it.message },
        ownUserId = sessionRepository.currentUser.value?.id,
        unreadCount = unread, arrived = arrived, endToEnd = _state.value.isEndToEnd,
        prism = sessionRepository.currentUser.value?.let { ReaderPrism.resolve(it, java.util.Locale.getDefault()) }.orEmpty(),
        overrides = translation.activeLanguageOverride.value,
        showingOriginal = translation.showingOriginal.value,
    )

    private fun mayAcknowledge(unread: Int, arrived: ApiMessage?): Boolean =
        ReadAcknowledgement.mayAcknowledge(
            latestMessages.value.map { it.message },
            sessionRepository.currentUser.value?.id,
            unread,
            arrived,
        )

    /** The one thing a received forward lacks (#13797) : its provenance. Best effort, one message. */
    private suspend fun completeIncoming(message: ApiMessage) = quietly {
        messageRepository.refreshMessage(conversationId, message.id)
    }

    private suspend inline fun quietly(block: () -> Unit) {
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }

    /**
     * Re-probe the server for a still-active call in this conversation. Called
     * on init and by the screen when it resumes (returning from the call, an
     * app relaunch) so the « Rejoindre » pill reflects the server truth: it
     * appears when a call the local session lost is still live, and clears once
     * the call is over. The probe never breaks the screen — a failure degrades
     * to `null` (see [ActiveCallRepository]).
     */
    /** L'auteur que les cadres de la retouche écrivent (#12734), lu de la session à l'ouverture. */
    fun selfAuthor(): ComposerLookPerson? =
        sessionRepository.currentUser.value?.let { user -> ComposerLookPerson.author(user.id, user.displayName, user.username) }

    fun refreshActiveCall() {
        viewModelScope.launch {
            val active = activeCallRepository.activeCallFor(conversationId)
            _state.update { it.copy(activeCall = active) }
        }
    }

    private fun removeTypingUser(userId: String) {
        _state.update { s -> s.copy(typingParticipants = TypingParticipants.stopped(s.typingParticipants, userId)) }
    }

    override fun onCleared() {
        composer.release()
        controllers.detachAll()
        openConversations.close(conversationId)
        super.onCleared()
    }

    // --- Composer -----------------------------------------------------------------------

    fun onDraftChange(value: String) = composer.onDraftChange(value)

    /** Discards a captured large-paste attachment (the preview chip's remove button). */
    fun removeClipboardContent() = composer.removeClipboardContent()

    /** Le lieu choisi, en attente du prochain envoi (son propre flux : l'état de l'écran est gelé). */
    val pendingPlace: StateFlow<me.meeshy.sdk.model.SharedPlace?> get() = composer.pendingPlace
    val endToEndSendRefusals: StateFlow<Int> get() = composer.endToEndSendRefusals

    fun setPendingPlace(place: me.meeshy.sdk.model.SharedPlace) = composer.setPendingPlace(place)

    fun clearPendingPlace() = composer.clearPendingPlace()

    /** Overrides the composer's source language from the language picker. */
    fun onComposerLanguagePicked(code: String) = composer.onComposerLanguagePicked(code)

    /** Insert the picked candidate's handle into the draft and dismiss the suggestion panel. */
    fun onMentionSelected(candidate: MentionCandidate) = composer.onMentionSelected(candidate)

    fun greetArrivals(messageId: String) = composer.greetArrivals(messageOf(messageId))

    fun send() = composer.send()

    /** Un fichier choisi, une photo ou un vocal rejoint le plateau : rien ne part avant [send]. */
    fun onPickFile(file: java.io.File, fileName: String, declaredMimeType: String?) =
        controllers.find<ComposerTrayController>()?.stageFile(file, declaredMimeType, fileName)

    /** Un sticker part d'un geste, bulle optimiste d'abord (#14334). */
    fun sendSticker(pick: me.meeshy.ui.component.composer.ComposerStickerPick) =
        composer.sendSticker(pick.file, pick.mimeType, pick.sticker, pick.width, pick.height)

    /** Present the composer's message-effects picker sheet. */
    fun openEffectsPicker() = composer.openEffectsPicker()

    /** Dismiss the effects picker; the armed effects survive until a send clears them. */
    fun dismissEffectsPicker() = composer.dismissEffectsPicker()

    /** Flip an effect chip in the armed selection. */
    fun toggleEffect(flag: Long) = composer.toggleEffect(flag)

    /** Arm (or disarm, with `null`) the ephemeral [choice] — iOS `ephemeralChoice` (#8303). */
    fun selectEphemeralChoice(choice: EphemeralChoice?) = composer.selectEphemeralChoice(choice)

    /** Record the chosen ephemeral self-destruct [duration] on the armed selection. */
    fun selectEphemeralDuration(duration: EphemeralDuration) = composer.selectEphemeralDuration(duration)

    /** The picker's "clear all" — reset the armed selection to no effects. */
    fun clearEffects() = composer.clearEffects()

    /** « Tout effacer » du petit panneau : retire les effets du panneau, jamais les protections. */
    fun clearPanelEffects() = composer.clearPanelEffects()

    fun startEdit(messageId: String) = composer.startEdit(messageId)

    fun startReply(messageId: String) = composer.startReply(messageId)

    fun cancelReply() = composer.cancelReply()

    fun cancelEdit() = composer.cancelEdit()

    // --- Reactions ----------------------------------------------------------------------

    fun onMessageLongPress(messageId: String) {
        _state.update { it.copy(actionMessageId = messageId) }
        reactions.refreshOwnReactions(messageId)
    }

    fun dismissMessageActions() {
        _state.update { it.copy(actionMessageId = null) }
    }

    fun openEmojiPicker(messageId: String) = reactions.openEmojiPicker(messageId)

    fun dismissEmojiPicker() = reactions.dismissEmojiPicker()

    /** Optimistically adds (or removes) [emoji] on [messageId]; see [ChatReactionController.toggle]. */
    fun toggleReaction(messageId: String, emoji: String) = reactions.toggle(messageId, emoji)

    /** Open the who-reacted sheet for [messageId]. */
    fun openReactionDetails(messageId: String) = reactions.openDetails(messageId)

    /** Select a tab in the open who-reacted sheet; an out-of-range index is inert. */
    fun selectReactionTab(index: Int) = reactions.selectTab(index)

    /** Adds [emoji] from the who-reacted sheet's quick strip (inert when the viewer already has it). */
    fun addReactionFromDetails(messageId: String, emoji: String) = reactions.addFromDetails(messageId, emoji)

    /** Dismiss the who-reacted sheet. */
    fun closeReactionDetails() = reactions.closeDetails()

    // --- Prisme (translation gestures) ---------------------------------------------------

    fun toggleShowOriginal(messageId: String) = translation.toggleShowOriginal(messageId)

    /** Tap on a Prisme language-flag chip: switch the bubble's displayed language, or revert. */
    fun onFlagTap(messageId: String, code: String) = translation.onFlagTap(messageId, code)
    fun onGroupFlagTap(messageId: String, memberIds: List<String>, code: String) = translation.onGroupFlagTap(messageId, memberIds, code)

    fun selectAudioLanguage(messageId: String, code: String) = translation.selectAudioLanguage(messageId, code)

    /** Open the per-message language explorer (long-press → "Explore languages"). */
    fun openLanguageExplorer(messageId: String) = translation.openLanguageExplorer(messageId)

    fun dismissLanguageExplorer() = translation.dismissLanguageExplorer()

    /** Retranslate a language from the explorer — force a fresh translation. */
    fun onExplorerRetranslate(messageId: String, code: String) =
        translation.onExplorerRetranslate(messageId, code)

    /** Toucher une ligne de l'explorateur : sélectionner, ou demander la voix par pièce / le texte. */
    fun onExplorerRowTap(messageId: String, code: String) = translation.onExplorerRowTap(messageId, code)

    // --- Reply jump, pins ----------------------------------------------------------------

    /** A quoted-reply preview was tapped: scroll to the loaded original, inert otherwise. */
    fun onReplyPreviewTap(messageId: String) = replyJump.onReplyPreviewTap(messageId)

    /** The reply-count pill was tapped: scroll to the first reply of its thread. */
    fun onReplyCountTap(messageId: String) = replyJump.onReplyCountTap(messageId)

    /** Long-press on the reply-count pill: open the focused reply-thread overlay. */
    fun openReplyThread(messageId: String) = replyJump.openReplyThread(messageId)

    /** Dismisses the reply-thread overlay. */
    fun closeReplyThread() = replyJump.closeReplyThread()

    /** A reply row in the thread overlay was tapped: scroll to it and close the overlay. */
    fun onReplyThreadReplyTap(messageId: String) = replyJump.onReplyThreadReplyTap(messageId)

    /** The pinned-message banner was tapped: scroll to the newest pinned message. */
    fun onPinnedBannerTap() = replyJump.onPinnedBannerTap()

    /** Opens the full pinned-messages sheet; inert when nothing is pinned. */
    fun openPinnedSheet() = replyJump.openPinnedSheet()

    /** Dismisses the pinned-messages sheet. */
    fun closePinnedSheet() = replyJump.closePinnedSheet()

    /** A row in the pinned-messages sheet was tapped: scroll to that message and close the sheet. */
    fun onPinnedMessageTap(messageId: String) = replyJump.onPinnedMessageTap(messageId)

    /** The Living Summary asks to land on [messageId] in the thread; inert when it is not loaded. */
    fun scrollToMessage(messageId: String) = replyJump.scrollToMessage(messageId)

    /** The pending reply-jump scroll has been performed by the screen. */
    fun onScrollHandled() = replyJump.onScrollHandled()

    /** #14670 — the landing state: an anchored window's way to the present, the lit message. */
    internal val landingState: StateFlow<ChatLandingState> get() = landing.state

    /** #14670 — the page after a window anchored on an old message. */
    fun loadNewer() = landing.loadNewer()

    /** #14670 — leaves a window anchored on an old message for the recent one. */
    fun returnToPresent() = landing.returnToPresent()

    // --- Media, files ---------------------------------------------------------------------

    fun openImageViewer(messageId: String, imageIndex: Int) {
        val gallery = ConversationMediaGallery.of(_state.value.messages, messageId, imageIndex, pendingPreviews::sharpUrlFor)
        _state.update { it.copy(imageViewer = gallery.takeUnless(ConversationGallery::isEmpty)) }
    }

    fun dismissImageViewer() {
        _state.update { it.copy(imageViewer = null) }
    }

    /** "Ouvrir" on a FILE attachment (document/code/archive) — downloads it (if not
     * already local) and, once [FileAttachmentDownloadState.Completed], the caller
     * (the Compose screen, which owns a `Context`) fires `ACTION_VIEW`. [attachmentId]
     * identifies the tapped row when a message carries several file attachments (the
     * bubble passes the id of the row that was actually tapped); `null` (the message
     * actions sheet, which has no single row) falls back to the first file. */
    fun onFileAttachmentOpen(messageId: String, attachmentId: String? = null) =
        fileDownload.open(messageId, attachmentId)

    /** "Partager" on a FILE attachment — same download, but the caller hands the
     * completed file to a share sheet instead of opening it. */
    /** Les pièces-fichiers reçues pendant la session (badge « prêt » des rangées, #13492). */
    val downloadedFileIds: StateFlow<Set<String>> get() = fileDownload.downloadedIds

    /** L'adresse locale d'une pièce déjà reçue pendant la session ; `null` si elle n'a pas été téléchargée. */
    fun downloadedFileUri(attachmentId: String): String? = fileDownload.localUriOf(attachmentId)

    /** Le toucher d'une rangée de fichier du fil : télécharger puis ouvrir, annuler, ou retenter (#13492). */
    fun onFileAttachmentTap(messageId: String, attachmentId: String? = null) =
        fileDownload.tap(messageId, attachmentId)

    /** « Enregistrer » une pièce seule (#13494). */
    fun onPieceSave(messageId: String, attachmentId: String) = fileDownload.save(messageId, attachmentId)

    fun onFileAttachmentShare(messageId: String, attachmentId: String? = null) =
        fileDownload.share(messageId, attachmentId)

    /** « Ouvrir » une pièce du hub média : le circuit du fil, pour un porteur que le fil n'a pas chargé. */
    fun onHubFileOpen(messageId: String, attachment: ApiMessageAttachment) =
        fileDownload.openProvided(messageId, attachment)

    fun dismissFileDownload() = fileDownload.dismiss()

    /** « Réessayer » le transfert en échec, dans le mode demandé (ouvrir, partager, enregistrer). */
    fun retryFileDownload() = fileDownload.retry()

    /** Un message chargé tel que le serveur le sert ; `null` s'il a quitté la fenêtre du fil. */
    internal fun messageOf(messageId: String): ApiMessage? =
        latestMessages.value.firstOrNull { it.message.id == messageId }?.message

    /** L'aperçu d'UNE pièce pour l'appui long sur une tuile ; `null` ⇒ le message est protégé, le geste vise le message entier. */
    internal fun pieceOverlayFor(messageId: String, attachmentId: String): PieceOverlayModel? =
        latestMessages.value.firstOrNull { it.message.id == messageId }?.message?.let { message ->
            val snapshot = _state.value
            PieceOverlayModel.of(
                message, attachmentId,
                canReply = snapshot.viewerMayWrite,
                conversationIsEndToEnd = snapshot.isEndToEnd,
                capabilities = PieceCapabilities.of(
                    message, sessionRepository.currentUser.value?.id, snapshot.viewerMayWrite, snapshot.isEndToEnd,
                ),
            ) { resolveMediaUrl(it, config.apiBaseUrl) }
        }

    /** Réagit à UNE pièce (#13596) : optimiste, confirmé par la socket, défait sur un refus. */
    fun onPieceReact(messageId: String, attachmentId: String, emoji: String) {
        controllers.find<ChatPieceController>()?.react(messageId, attachmentId, emoji)
    }

    /** Supprime UNE pièce (#13596) : la pièce seule, ou le message entier si c'était tout ce qu'il portait. */
    fun onPieceDelete(messageId: String, attachmentId: String) {
        controllers.find<ChatPieceController>()?.delete(messageId, attachmentId)
    }

    /** Les échecs d'un geste de pièce que l'écran doit dire. */
    val pieceFailures: kotlinx.coroutines.flow.Flow<PieceFailure>
        get() = controllers.find<ChatPieceController>()?.failures ?: kotlinx.coroutines.flow.emptyFlow()

    /** Ouvre la feuille de partage sur UNE pièce (#13596) : seule elle part, sans le texte de son message. */
    fun openForwardPiece(messageId: String, attachmentId: String) = forward.openPiece(messageId, attachmentId)

    // --- Forward --------------------------------------------------------------------------

    /** Open the forward-picker sheet for [messageId], closing the long-press action sheet. */
    fun openForward(messageId: String) = forward.open(messageId)

    /** Opens the forward picker for a whole multi-selection ([messageIds] in thread order, #13294). */
    fun openForwardSelection(messageIds: List<String>) {
        if (messageIds.isNotEmpty()) forward.open(messageIds)
    }

    fun onForwardQueryChange(query: String) = forward.onQueryChange(query)

    fun closeForward() = forward.close()

    /** The single share sheet (#13469): tick or untick a recipient row. */
    fun toggleForwardRecipient(targetConversationId: String) = forward.toggleRecipient(targetConversationId)

    fun onForwardCaptionChange(text: String) = forward.onCaptionChange(text)

    fun onForwardDurationChange(seconds: Int) = forward.onDurationChange(seconds)

    /** Send to every ticked recipient: optimistic per row, durable through the outbox. */
    fun sendForward() = forward.sendSelection()

    /** The gateway refused the forward with [code] (`FORWARD_REFUSAL_CODES`): show the refusal card. */
    fun onForwardGatewayRefusal(code: String?) = forward.onGatewayRefusal(code)

    // --- Search ---------------------------------------------------------------------------

    /** Le routeur demande d'atterrir sur [messageId] (fil déjà ouvert ou ouverture). */
    fun landOnMessage(messageId: String) = landing.land(messageId)

    /** L'app quitte le premier plan : le brouillon est mis à l'abri. */
    fun flushDraft() = composer.flushDraft()

    /** Le clavier actif ne sert la langue de composition que si aucune langue de contenu n'est configurée. */
    fun seedComposerLanguageFromKeyboard(keyboardLanguageTag: String?) {
        val user = sessionRepository.currentUser.value ?: return
        if (ComposeLanguageDefault.of(user, null) != null) return
        val code = ComposeLanguageDefault.of(user, keyboardLanguageTag) ?: return
        _state.update { it.copy(composerLanguageSeed = code) }
    }

    fun openSearch() {
        _state.update { it.copy(search = it.search.activated()) }
    }

    fun closeSearch() {
        controllers.find<ChatServerSearch>()?.onQuery("")
        _state.update { it.copy(search = it.search.deactivated()) }
    }

    fun onSearchQueryChange(query: String) {
        _state.update { it.copy(search = it.search.withQuery(query, it.messages.toSearchable())) }
        controllers.find<ChatServerSearch>()?.onQuery(query)
    }

    /** A server search hit: the thread lands on it (loading the window around it when out of reach). */
    fun selectSearchResult(messageId: String) {
        controllers.find<ChatServerSearch>()?.closePanel()
        landing.land(messageId)
    }

    fun nextSearchMatch() {
        _state.update { it.copy(search = it.search.movedToNext()) }
    }

    fun previousSearchMatch() {
        _state.update { it.copy(search = it.search.movedToPrev()) }
    }

    // --- Report ---------------------------------------------------------------------------

    /**
     * Open the report-a-message sheet for [messageId] (long-press → "Report"), closing the action
     * sheet first so a single sheet is on screen. Only offered for others' messages by the pure
     * [MessageActionMenu], so no self-report reaches here.
     */
    fun openReport(messageId: String) {
        _state.update { it.copy(reportForm = ReportMessageForm(messageId = messageId), actionMessageId = null) }
    }

    fun selectReportReason(reason: ReportReason) {
        _state.update { it.copy(reportForm = it.reportForm?.withReason(reason)) }
    }

    fun onReportDetailsChange(value: String) {
        _state.update { it.copy(reportForm = it.reportForm?.withDetails(value)) }
    }

    /**
     * "Envoyer le signalement" tapped: raises the mandatory confirmation dialog and sends nothing.
     * Inert without a reason or while a send is in flight / done, so a double tap never stacks.
     */
    fun submitReport() {
        _state.update { it.copy(reportForm = it.reportForm?.requestConfirmation()) }
    }

    fun cancelReportConfirmation() {
        _state.update { it.copy(reportForm = it.reportForm?.cancelConfirmation()) }
    }

    /**
     * File the report — only reachable from the confirmation dialog ([ReportMessageForm.isConfirming]),
     * so no report ever reaches moderation unconfirmed, and a second confirm is inert. An inert
     * repository result (no session) or a network failure both surface [ReportMessageForm.hasError]
     * so the user can retry.
     */
    fun confirmReportSubmit() {
        val form = _state.value.reportForm ?: return
        val reason = form.selectedReason ?: return
        if (!form.isConfirming) return
        _state.update { it.copy(reportForm = it.reportForm?.submitting()) }
        viewModelScope.launch {
            val result = reportRepository.reportMessage(form.messageId, reason, form.details)
            _state.update { current ->
                val open = current.reportForm ?: return@update current
                current.copy(reportForm = if (result is NetworkResult.Success) open.submitted() else open.failed())
            }
        }
    }

    fun dismissReport() {
        _state.update { it.copy(reportForm = null) }
    }

    // --- Message actions, paging ----------------------------------------------------------

    /**
     * "Delete for everyone" — a server round-trip that tombstones the message
     * for all participants. Only offered for an own message within the
     * [me.meeshy.sdk.model.MessageDeletability] window (gated in the UI).
     *
     * #14618 — reacting, pinning and deleting for everyone travel as encrypted signals in an end-to-end
     * conversation ([ChatSealedGesturesController]), never through the outbox — except deleting a message the server
     * already reads (#13804, [erasesInClear]). An unknown mode is queued: the outbox reads it before anything leaves.
     */
    fun deleteForEveryone(messageId: String) {
        _state.update { it.copy(actionMessageId = null) }
        if (_state.value.isEndToEnd && !erasesInClear(messageId)) return sealedGestures?.deleteForEveryone(messageId) ?: Unit
        viewModelScope.launch {
            try {
                if (messageRepository.deleteOptimistic(messageId)) {
                    workManager.enqueue(OutboxFlushWorker.buildRequest())
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(errorMessage = e.message) }
            }
        }
    }

    /**
     * #13804 — in an end-to-end conversation, a message the server already reads (written in clear before the
     * activation) keeps its clear deletion route, as the gateway judges the erasure on the row; a sealed or absent one does not.
     */
    private fun erasesInClear(messageId: String): Boolean =
        _state.value.messages.firstOrNull { it.messageId == messageId }?.isReadByServer == true

    /**
     * "Delete for me" — hides the message locally only (WhatsApp-style), never
     * reaching the server. The durable [locallyHiddenStore] emits the new hidden
     * set, which the message stream re-filters, so the bubble disappears at once.
     * Its end-to-end plaintext leaves the vault for good (#14655).
     */
    fun deleteForMe(messageId: String) {
        _state.update { it.copy(actionMessageId = null) }
        locallyHiddenStore.hide(messageId)
        viewModelScope.launch { endToEnd.forgetHiddenForMe(listOf(messageId)) }
    }

    /** « Pour tous » sur toute une sélection (#13294) : une suppression optimiste par message. */
    fun deleteSelectionForEveryone(messageIds: List<String>) = messageIds.forEach(::deleteForEveryone)

    /** « Pour moi » sur toute une sélection (#13294) : chaque message est masqué localement. */
    fun deleteSelectionForMe(messageIds: List<String>) = messageIds.forEach(::deleteForMe)

    /** Étoile (ou désétoile) chaque message de [messageIds] (#13294) ; l'étoile est locale. */
    fun toggleStars(messageIds: List<String>) = messageIds.forEach(::toggleStar)

    /**
     * Pin or unpin a message (iOS `ConversationViewModel.togglePin`): the pin
     * state flips optimistically in the cache and a durable pin/unpin mutation is
     * queued, so the banner reacts instantly and the server sync/rollback follows.
     * A deleted (or otherwise unresolvable) bubble is inert — see [MessagePinToggle].
     */
    fun togglePin(messageId: String) {
        val bubble = _state.value.messages.firstOrNull { it.messageId == messageId }
        val pin = when (MessagePinToggle.resolve(bubble?.isDeleted ?: true, bubble?.pinnedAtIso)) {
            PinAction.Pin -> true
            PinAction.Unpin -> false
            PinAction.Unavailable -> {
                _state.update { it.copy(actionMessageId = null) }
                return
            }
        }
        _state.update { it.copy(actionMessageId = null) }
        if (_state.value.isEndToEnd) return sealedGestures?.setPinned(messageId, pin) ?: Unit
        viewModelScope.launch {
            try {
                if (messageRepository.setPinnedOptimistic(messageId, pin)) {
                    workManager.enqueue(OutboxFlushWorker.buildRequest())
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(errorMessage = e.message) }
            }
        }
    }

    /**
     * Star or unstar a message (iOS `ConversationViewModel.toggleStar`). Starring
     * is local-only — no network, no outbox — so this delegates straight to the
     * durable [starredStore], which re-emits the starred set and re-renders the
     * bubble's star indicator at once (mirrors [deleteForMe]). A deleted or
     * unknown bubble is inert: only the sheet closes. The snapshot carries
     * everything a starred-messages list needs to render + navigate back.
     */
    fun toggleStar(messageId: String) {
        val bubble = _state.value.messages.firstOrNull { it.messageId == messageId }
        _state.update { it.copy(actionMessageId = null) }
        if (bubble == null || bubble.isDeleted) return
        starredStore.toggle(
            ChatStarSnapshot.of(
                bubble = bubble,
                conversationId = conversationId,
                conversationName = _state.value.conversationTitle,
                accentColorHex = _state.value.accentColorHex,
                senderAvatarUrl = latestMessages.value.firstOrNull { it.message.id == messageId }?.message?.sender?.resolvedAvatar,
                conversationIsEndToEnd = _state.value.isEndToEnd,
                nowMillis = clock.nowMillis(),
            ),
        )
    }

    fun retryMessage(messageId: String) {
        viewModelScope.launch {
            try {
                messageRepository.retrySend(messageId)
                workManager.enqueue(OutboxFlushWorker.buildRequest())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(errorMessage = e.message) }
            }
        }
    }

    fun loadOlder() {
        val current = _state.value
        if (current.isLoadingOlder || !current.hasMoreOlder || current.messages.isEmpty()) return
        _state.update { it.copy(isLoadingOlder = true) }
        viewModelScope.launch {
            try {
                val hasMore = messageRepository.loadOlder(conversationId)
                _state.update { it.copy(isLoadingOlder = false, hasMoreOlder = hasMore) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(isLoadingOlder = false, errorMessage = e.message) }
            }
        }
    }

    fun refresh() {
        _state.update { it.copy(errorMessage = null, isSyncing = true) }
        viewModelScope.launch {
            try {
                messageRepository.refresh(conversationId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update {
                    it.copy(errorMessage = e.message, isSyncing = false, showSkeleton = false)
                }
            }
        }
    }

    /** The opened conversation's projection, applied to the screen and its neighbouring facts (#21923: also at construction). */
    private fun applyConversation(conversation: ApiConversation): ChatOpenedConversation {
        val opened = ChatOpenedConversation(conversation, sessionRepository.currentUser.value)
        avatarByUserId = opened.avatarByUserId
        recipientCount.value = opened.recipientCount
        _callEntry.value = opened.callEntry
        _mayInviteFriends.value = opened.mayInviteFriends
        _state.update(opened::applyTo)
        if (_state.value.isEndToEnd) composer.forgetEndToEndDraftOnDisk()
        return opened
    }

    /** #21923 — the window this thread showed last time, painted before the disk answers; the stream then takes over. */
    private fun paintRemembered(window: List<LocalMessage>) {
        latestMessages.value = window
        _state.update {
            it.applyResult(
                CacheResult.Stale(window, ageMillis = 0), sessionRepository.currentUser.value, emptyMap(), emptySet(),
                config.apiBaseUrl, recipientCount.value, locallyHiddenStore.hidden.value, starredStore.starred.value.ids,
                emptyMap(), privacyPreferencesStore.preferences.value.showReadReceipts,
                networkConditionMonitor.condition.value == NetworkCondition.OFFLINE, bubbleMemo,
            )
        }
    }

    companion object {
        const val CONVERSATION_ID_ARG: String = "conversationId"

        /** Optional deep-link query arg (`?draft=...`) — see [initialDraft]. */
        const val DRAFT_ARG: String = "draft"

        /** Optional route arg: the message to land on — the same name as the chat route's `messageId`. */
        const val LANDING_MESSAGE_ID_ARG: String = "messageId"
        private const val TYPING_TIMEOUT_MS = 5_000L
    }
}
