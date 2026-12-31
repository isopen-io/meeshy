package me.meeshy.app.chat

import me.meeshy.sdk.model.composer.ComposerDraftOrigin
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.media.UploadProvenance
import me.meeshy.sdk.e2ee.libsignal.EndToEndGesture
import me.meeshy.sdk.e2ee.libsignal.EndToEndThreadAccess
import androidx.work.WorkManager
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.chat.ComposeLanguageMemoryStore
import me.meeshy.sdk.chat.ConversationDraftStore
import me.meeshy.sdk.chat.InMemoryComposeLanguageMemoryStore
import me.meeshy.sdk.composer.ComposerSendGate
import me.meeshy.sdk.model.guest.GuestAttachmentKind
import me.meeshy.sdk.composer.ComposerSendKind
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.LocalSendState
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.lang.LanguageIdentifying
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.media.PendingMediaPreviewing
import me.meeshy.sdk.session.asCoroutineContext
import me.meeshy.sdk.mention.MentionContacts
import me.meeshy.sdk.mention.MentionLookupDriver
import me.meeshy.sdk.mention.MentionSearch
import me.meeshy.sdk.mention.reset
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.ArrivalGreeting
import me.meeshy.sdk.model.composer.EndToEndSendRestoration
import me.meeshy.sdk.model.composer.PendingAttachment
import me.meeshy.sdk.model.composer.SendPlaceTileLaw
import me.meeshy.sdk.model.AttachmentMessageType
import me.meeshy.sdk.model.ComposerLanguageState
import me.meeshy.sdk.model.ConversationClearance
import me.meeshy.sdk.model.ConversationDraft
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MentionCandidate
import me.meeshy.sdk.model.MessageEditability
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.location.ComposerSendEligibility
import me.meeshy.sdk.model.MessageEffectsEditor
import me.meeshy.sdk.model.MimeTypeResolver
import me.meeshy.sdk.model.TypedEmojis
import me.meeshy.sdk.model.isWorthPersisting
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.mention.MentionContext
import me.meeshy.sdk.outbox.OutboxFlushWorker
import me.meeshy.sdk.outbox.OutboxIds
import me.meeshy.sdk.reaction.RecentEmojiStore
import me.meeshy.sdk.session.AnonymousSessionStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.translation.ComposeLanguageGate
import me.meeshy.sdk.translation.ComposeLanguageHold
import me.meeshy.sdk.translation.ComposeLanguagePrompt

/**
 * The composer of the conversation screen: the draft and its durable autosave, the
 * `@mention` autocomplete, the large-paste capture, the source-language pill and the last
 * language written here (#26727), the armed message effects, the reply/edit modes, the typing
 * emission, and the send paths (text, clipboard attachment, picked file) behind one send gate.
 *
 * Everything it knows about the screen it reads from [state]; the cached message window it
 * needs for reply/edit targets arrives as [messages]. Port of iOS
 * `ConversationViewModel+Send` and `ConversationDraftManager`.
 */
internal class ChatComposerController(
    private val scope: CoroutineScope,
    private val state: ChatStateAccess,
    private val conversationId: String,
    private val messages: StateFlow<List<LocalMessage>>,
    private val messageRepository: MessageRepository,
    private val sessionRepository: SessionRepository,
    private val draftStore: ConversationDraftStore,
    private val mediaUploadQueue: MediaUploadQueue,
    private val mentionSearch: MentionSearch,
    private val anonymousSessionStore: AnonymousSessionStore,
    private val messageSocketManager: MessageSocketManager,
    private val workManager: WorkManager,
    private val clock: CacheClock,
    private val pendingTray: () -> ComposerTrayController? = { null },
    private val composerText: ComposerTextHolder = ComposerTextHolder(),
    private val recentEmojis: RecentEmojiStore? = null,
    languageIdentifier: LanguageIdentifying = LanguageIdentifying.Unavailable,
    languageMemoryStore: ComposeLanguageMemoryStore = InMemoryComposeLanguageMemoryStore(),
    mentionContacts: MentionContacts = MentionContacts.None,
    private val endToEnd: EndToEndThreadAccess = EndToEndThreadAccess.None,
    /** Ce que l'appareil sait du mode de la conversation, relu à chaque geste ; inconnu tant que l'hôte ne le dit pas. */
    private val clearance: () -> ConversationClearance = { ConversationClearance.UNKNOWN },
    private val pendingPreviews: PendingMediaPreviewing = PendingMediaPreviewing.None,
    readMentionOpenness: suspend (String) -> Boolean? = { null },
    private val newUploadCmid: () -> String = OutboxIds::cmid,
) {

    private val mentions = MentionLookupDriver(
        scope = scope,
        search = mentionSearch,
        contacts = mentionContacts,
        selfId = { sessionRepository.currentUser.value?.id },
        read = { state.value.mention },
        write = { transform -> state.update { it.copy(mention = transform(it.mention)) } },
    )
    private val opennessReader = MentionOpennessReader(scope, conversationId, readMentionOpenness)
    private var readsOpenness = false

    /** L'ouverture de la communauté du salon (#24605), lue au détail au premier « @ » ou gardée d'une ligne servie. */
    val mentionOpenness: StateFlow<Boolean?> get() = opennessReader.known

    fun rememberMentionOpenness(value: Boolean?) = opennessReader.remember(value)

    private val languageHold = ComposeLanguageHold(
        scope = scope,
        gate = ComposeLanguageGate(languageIdentifier) { state.value.composerLanguageSeed },
        wording = ComposeLanguagePrompt.Wording.MESSAGE,
        ask = { question -> state.update { it.copy(languageQuestion = question) } },
    )

    private val languageMemory = ConversationLanguageMemory(scope, state, conversationId, languageMemoryStore)

    /** La pastille telle qu'elle était quand « Modifier » a pris la barre. */
    private var languageBeforeEdit: ComposerLanguageState? = null

    private var isEmittingTyping = false
    private var typingReemitJob: Job? = null
    private var typingIdleJob: Job? = null
    private var lastPersistedDraft: ConversationDraft? = null
    private var draftPersistJob: Job? = null
    private var endToEndDraftForgotten = false

    /** The draft being written when « Modifier » was tapped, given back when the edit ends (iOS `draftBeforeEdit`). */
    private var draftBeforeEdit: String? = null

    /** The edited message's text, so an unchanged edit is dropped instead of sent (iOS `editingOriginalContent`). */
    private var editingOriginal: String? = null

    /** Le pseudo de chaque participation du fil, pour saluer des arrivées groupées (#16338). */
    private var usernameByParticipant: Map<String, String> = emptyMap()

    /**
     * Replaces the people of the conversation the `@mention` panel serves locally (its
     * participants) and the [context] the network is asked about from the third character
     * (#14053). A direct or group conversation only offers its members. [readsOpenness] : a community salon
     * whose openness is unknown reads it at the first « @ » (#24605).
     */
    fun updateMentionRoster(
        roster: List<MentionCandidate>,
        context: MentionContext? = null,
        participants: List<ApiParticipant> = emptyList(),
        readsOpenness: Boolean = false,
    ) {
        mentions.updateRoster(roster)
        mentions.bind(context ?: MentionContext.conversation(conversationId, conversationType = null, isMember = false))
        this.readsOpenness = readsOpenness
        readOpennessWhileMentioning()
        usernameByParticipant = participants.mapNotNull { p -> p.username?.trim()?.takeIf { it.isNotEmpty() }?.let { p.id to it } }.toMap()
    }

    private fun readOpennessWhileMentioning() {
        if (readsOpenness && state.value.mention.activeQuery != null) opennessReader.readOnce()
    }

    /**
     * « Dis-lui salut » (#16338) : les `@mentions` des arrivants que [message] annonce s'écrivent à la suite du brouillon
     * ([ArrivalGreeting]), puis le composeur prend le focus — même quand personne n'a de pseudo à écrire.
     */
    fun greetArrivals(message: ApiMessage?) {
        val handles = message?.joinNotice?.let { listOfNotNull(ArrivalGreeting.handleOf(it, isOwn = false)) }
            ?: message?.arrivalsNotice?.let { ArrivalGreeting.handlesOf(it, usernameByParticipant) }
            .orEmpty()
        val written = ArrivalGreeting.mentions(handles)?.let { ArrivalGreeting.inserted(composerText.text, it) }
        if (written != null && written != composerText.text) {
            composerText.replace(written)
            mentions.onTextChange(written)
            persistDraft(written, state.value.replyingToMessageId)
        }
        composerText.requestFocus()
    }

    /**
     * Fold the viewer's hardened send permissions into the composer state. A
     * share-link guest carries a persisted [AnonymousSessionStore] context whose
     * capabilities gate the composer; a registered member has no stored anonymous
     * session, so the permissions stay `null` and the composer keeps the full
     * posture. A store failure degrades to the full posture (never a crash).
     */
    suspend fun loadComposerPermissions() {
        val context = try {
            anonymousSessionStore.load()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        } ?: return
        state.update { it.copy(composerPermissions = context.permissions) }
    }

    /**
     * Restores the conversation's durable draft (text, reply target, armed effects, manual
     * language pick) into an idle composer. [DraftAutosave.restore] refuses to clobber a
     * composer that already holds text — an incoming quick-reply draft wins over the stored one.
     */
    suspend fun restoreStoredDraft() {
        val stored = draftStore.load(conversationId)
        lastPersistedDraft = stored?.takeIf { it.isWorthPersisting }
        val restored = DraftAutosave.restore(stored, composerText.text, state.value.isEditing) ?: return
        composerText.replace(restored.text, restored = true)
        state.update { current ->
            current.copy(
                replyingToMessageId = restored.replyToId,
                pendingEffects = restored.effects,
                composerLanguage = restored.selectedLanguage
                    ?.let { current.composerLanguage.withManualPick(it) }
                    ?: current.composerLanguage.forNextDraft(),
            )
        }
    }

    /** La dernière langue écrite dans cette conversation revient avec elle (#26727) : la pastille s'ouvre dessus. */
    suspend fun restoreRememberedLanguage() = languageMemory.restore()

    fun onDraftChange(value: String) {
        val detection = LargePasteDetector.detect(
            previous = composerText.text,
            current = value,
            nowMillis = clock.nowMillis(),
        )
        if (detection is PasteDetection.Captured && state.value.guestAttachmentAllowance.allows(GuestAttachmentKind.TEXT)) {
            composerText.clear()
            state.update {
                it.copy(
                    clipboardContent = detection.content,
                    composerLanguage = it.composerLanguage.onDraftChanged(""),
                )
            }
            mentions.onTextChange("")
            stopTypingEmission()
            persistDraft("", state.value.replyingToMessageId)
            return
        }
        composerText.typed(value)
        state.update { it.copy(composerLanguage = it.composerLanguage.onDraftChanged(value)) }
        mentions.onTextChange(value)
        readOpennessWhileMentioning()
        if (value.isBlank()) {
            stopTypingEmission()
        } else {
            startTypingEmission()
        }
        persistDraft(value, state.value.replyingToMessageId)
    }

    /** Discards a captured large-paste attachment (the preview chip's remove button). */
    fun removeClipboardContent() {
        state.update { it.copy(clipboardContent = null) }
    }

    /**
     * La langue choisie à la pastille : la question de langue ne se pose pas pour ce brouillon (#26317), et son texte
     * parti, la conversation la retient (#26727).
     */
    fun onComposerLanguagePicked(code: String) {
        state.update { it.copy(composerLanguage = it.composerLanguage.withManualPick(code)) }
        persistDraft(composerText.text, state.value.replyingToMessageId)
    }

    /**
     * Best-effort auto-save of the new-message composer to the durable
     * [draftStore] (iOS `ConversationDraftManager`). Never persists while an
     * edit is in flight — the edit content is not a draft — and skips the write
     * entirely when the store already matches ([DraftAutosave.resolve] → [DraftPersist.None]).
     * The single [draftPersistJob] coalesces rapid keystrokes to a last-write-wins.
     * [replyToId] carries the currently-armed reply so it is persisted alongside the text
     * (iOS app-side `DraftStore` reply-reference parity); the currently-armed
     * [ChatUiState.pendingEffects] are read from state and persisted too, so a self-destruct
     * duration or a confetti effect armed but not yet sent survives navigation (iOS
     * `MessageDraft.effectFlags`/`isBlurEnabled`/`ephemeralDurationRawValue` parity). The manual
     * composer-language pick ([ComposerLanguageState.chosen]) is likewise read from state
     * and persisted, so a deliberate language override rides along the draft (iOS
     * `MessageDraft.selectedLanguage` parity).
     */
    private fun persistDraft(rawText: String, replyToId: String?) {
        if (state.value.isEditing) return
        if (state.value.isEndToEnd) return forgetEndToEndDraftOnDisk()
        val decision = DraftAutosave.resolve(
            conversationId = conversationId,
            rawText = rawText,
            replyToId = replyToId,
            nowIso = java.time.Instant.ofEpochMilli(clock.nowMillis()).toString(),
            previous = lastPersistedDraft,
            effects = state.value.pendingEffects,
            selectedLanguage = state.value.composerLanguage.chosen,
        )
        lastPersistedDraft = when (decision) {
            is DraftPersist.Save -> decision.draft
            is DraftPersist.Clear -> null
            DraftPersist.None -> return
        }
        draftPersistJob?.cancel()
        draftPersistJob = scope.launch {
            try {
                when (decision) {
                    is DraftPersist.Save -> draftStore.save(decision.draft)
                    is DraftPersist.Clear -> draftStore.clear(decision.conversationId)
                    DraftPersist.None -> Unit
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Draft persistence is best-effort; a failed write never disrupts composing.
            }
        }
    }

    /**
     * #14632 — le brouillon d'une conversation chiffrée de bout en bout ne s'écrit pas sur le disque (miroir de
     * `ConversationDraftCoordinator.keepsDraftsOnDisk`, iOS) : le magasin des brouillons est un fichier ordinaire, hors du
     * coffre. Le texte reste dans le composeur, en mémoire ; un brouillon écrit en clair AVANT (conversation pas encore
     * reconnue chiffrée, réponse gardée depuis une notification) est d'abord repris dans le composeur, puis effacé.
     * Une fois par écran : les frappes suivantes n'écrivent rien.
     */
    fun forgetEndToEndDraftOnDisk() {
        if (!state.value.isEndToEnd || endToEndDraftForgotten) return
        endToEndDraftForgotten = true
        draftPersistJob?.cancel()
        draftPersistJob = scope.launch {
            try {
                restoreStoredDraft()
                lastPersistedDraft = null
                draftStore.clear(conversationId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                endToEndDraftForgotten = false
            }
        }
    }

    /**
     * Insert the picked candidate's handle into the draft (replacing the trailing
     * `@fragment`), record it as a draft mention, and dismiss the suggestion panel.
     */
    fun onMentionSelected(candidate: MentionCandidate) {
        composerText.replace(mentions.select(candidate, composerText.text))
    }

    /**
     * Mirrors iOS ConversationSocketHandler: one `typing:start` on the first
     * keystroke, re-emitted every 3 s while typing continues (server timeouts),
     * one `typing:stop` after 3 s of silence, an emptied draft, or a send.
     */
    private fun startTypingEmission() {
        if (!isEmittingTyping) {
            isEmittingTyping = true
            emitTyping(active = true)
            typingReemitJob = scope.launch {
                while (true) {
                    delay(TYPING_REEMIT_MS)
                    emitTyping(active = true)
                }
            }
        }
        typingIdleJob?.cancel()
        typingIdleJob = scope.launch {
            delay(TYPING_IDLE_MS)
            stopTypingEmission()
        }
    }

    /** In an end-to-end conversation the typing is an encrypted signal (#14618): it never says in clear who writes to whom. */
    private fun emitTyping(active: Boolean) {
        val screen = state.value
        when {
            !screen.isEndToEnd && active -> messageSocketManager.emitTypingStart(conversationId)
            !screen.isEndToEnd -> messageSocketManager.emitTypingStop(conversationId)
            else -> screen.directPeerUserId?.takeIf { screen.endToEndTextOpen }?.let { peer ->
                endToEnd.perform(conversationId, peer, EndToEndGesture.Typing(active))
            }
        }
    }

    private fun stopTypingEmission() {
        typingReemitJob?.cancel()
        typingReemitJob = null
        typingIdleJob?.cancel()
        typingIdleJob = null
        if (!isEmittingTyping) return
        isEmittingTyping = false
        emitTyping(active = false)
    }

    /** Ends the typing emission when the screen is torn down — the peers must not see a ghost. */
    fun release() {
        stopTypingEmission()
    }

    private val _pendingPlace = MutableStateFlow<SharedPlace?>(null)

    /** Le lieu choisi attend le prochain envoi, comme la pastille « lieu » du plateau iOS. */
    val pendingPlace: StateFlow<SharedPlace?> = _pendingPlace.asStateFlow()

    private val _endToEndSendRefusals = MutableStateFlow(0)

    /** #18975 — combien d'envois chiffrés n'ont pas pu partir : chaque échec se dit, traduit, et son texte revient au composeur. */
    val endToEndSendRefusals: StateFlow<Int> = _endToEndSendRefusals.asStateFlow()

    fun setPendingPlace(place: SharedPlace) {
        _pendingPlace.value = place
    }

    fun clearPendingPlace() {
        _pendingPlace.value = null
    }

    fun send() {
        val text = composerText.text.trim()
        val clipboard = state.value.clipboardContent
        val place = _pendingPlace.value
        val tray = pendingTray()
        val hasStaged = tray?.state?.value?.isEmpty == false
        if (!ComposerSendEligibility.canSend(text, hasStaged || clipboard != null, place != null)) return
        // #13110 — an edit is a send: in an end-to-end conversation nothing leaves the device in clear. #14591 — only the
        // TEXT of a direct end-to-end conversation leaves, sealed by libsignal: no edit, no paste-as-file, no place.
        if (state.value.isEndToEnd && !state.value.endToEndTextOpen) return
        if (state.value.isEndToEnd && (state.value.editingMessageId != null || clipboard != null || place != null || hasStaged)) return
        stopTypingEmission()
        val editingId = state.value.editingMessageId
        if (editingId != null) {
            if (text == editingOriginal?.trim() && editedLanguage(editingId) == null) {
                cancelEdit()
                return
            }
            if (text.isNotEmpty() || clipboard != null) applyEdit(editingId, text)
            return
        }
        if (hasStaged && tray?.state?.value?.hasPreparing == true) return
        // Unified send gate: refuse a new send while a slow-mode cooldown is running
        // or the viewer is read-only (edits above are exempt — they are not new
        // messages). The draft is kept so the countdown's tick simply re-enables the
        // send button.
        val sentAtMillis = clock.nowMillis()
        val gate = ComposerSendGate.evaluate(
            ComposerSendKind.TEXT,
            state.value.composerAffordances,
            state.value.slowModeState(sentAtMillis),
        )
        if (!gate.allowed) return
        if (place != null && !ComposerSendGate.evaluate(ComposerSendKind.LOCATION, state.value.composerAffordances, state.value.slowModeState(sentAtMillis)).allowed) return
        if (!stagedKindsAllowed(tray, sentAtMillis)) return
        if (tray?.heldMayLeave() == false) return
        val user = sessionRepository.currentUser.value ?: return
        if (languageHold.holds(text, state.value.composerLanguage, ::send)) return
        val replyToId = state.value.replyingToMessageId
        val effects = state.value.pendingEffects
        // #14591 — fixé au geste : un fil chiffré de bout en bout n'envoie JAMAIS par le chemin en clair.
        val endToEndPeer = if (state.value.isEndToEnd) state.value.directPeerUserId ?: return else null
        val batch = tray?.takeForSend()
        val sentLanguage = state.value.composerLanguageCode
        val textOrigin = ComposerDraftOrigin.declared(composerText.state.origin, text, composerText.state.suggestion)
        composerText.clear()
        mentions.reset()
        state.update {
            it.copy(
                clipboardContent = null,
                replyingToMessageId = null,
                mention = it.mention.reset(),
                pendingEffects = MessageEffects(),
                isEffectsPickerOpen = false,
                lastSelfSentAtMillis = sentAtMillis,
                composerLanguage = it.composerLanguage.afterSendingInConversation(text, it.composerLanguageSeed),
            )
        }
        _pendingPlace.value = null
        persistDraft("", replyToId = null)
        languageMemory.keep(text)
        recordTypedEmojis(text)
        // #13558 : l'envoi appartient au compte du GESTE — la lecture des fichiers de travail et leur mise en file qui
        // finissent après un changement de compte ne partent jamais sous le suivant.
        val gesture = mediaUploadQueue.ticket()
        val sending = scope.launch(gesture.asCoroutineContext()) {
            try {
                // Un lieu qui voyage avec des pièces ou un collage part en message à lui, d'abord :
                // le texte et les pièces gardent leur envoi, le lieu n'est jamais perdu.
                val placeAlone = place != null && (batch != null || clipboard != null)
                if (placeAlone) {
                    messageRepository.sendOptimistic(
                        conversationId = conversationId,
                        content = "",
                        originalLanguage = sentLanguage,
                        sender = user,
                        location = place,
                    )
                }
                if (batch != null) {
                    if (clipboard != null) sendClipboardContent(text, clipboard, sentLanguage, user, replyToId, effects, textOrigin)
                    sendStagedBatch(
                        tray, batch, if (clipboard != null) "" else text, sentLanguage, user,
                        if (clipboard != null) null else replyToId, effects, textOrigin.takeIf { clipboard == null },
                    )
                } else if (clipboard != null) {
                    sendClipboardContent(text, clipboard, sentLanguage, user, replyToId, effects, textOrigin)
                } else if (endToEndPeer != null) {
                    endToEnd.sendText(conversationId, endToEndPeer, text, sentLanguage, user, replyToId, effects, textOrigin)
                } else {
                    messageRepository.sendOptimistic(
                        conversationId = conversationId,
                        content = text,
                        originalLanguage = sentLanguage,
                        sender = user,
                        replyToId = replyToId,
                        effects = effects,
                        location = place.takeUnless { placeAlone },
                        origin = textOrigin,
                    )
                }
                workManager.enqueue(OutboxFlushWorker.buildRequest())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (endToEndPeer != null) restoreEndToEndSend(text, replyToId) else state.update { it.copy(errorMessage = e.message) }
                SendPlaceTileLaw.restoration(place, sent = false, current = _pendingPlace.value)?.let { _pendingPlace.value = it }
            }
        }
        // Scellé, échoué ou annulé — même avant d'avoir commencé — l'envoi ne laisse en mémoire aucun octet d'une pièce du
        // Kernel. La fin du travail attend l'écriture en vol : la file ne lit plus rien quand ils s'effacent.
        sending.invokeOnCompletion { batch?.let { tray?.wipeHeld(it) } }
    }

    /** La réponse à la question, et l'envoi suit : la langue répondue devient celle que la conversation retient (#26727). */
    fun answerLanguageQuestion(code: String) {
        languageHold.close()
        state.update { it.copy(composerLanguage = it.composerLanguage.withAnswer(code)) }
        send()
    }

    /** Fermer la question rend la main au texte : rien ne part. */
    fun dismissLanguageQuestion() = languageHold.close()

    /**
     * #18975 — un envoi chiffré qui n'a pas pu partir (coffre indisponible, appareil pas encore préparé) rend au composeur le
     * texte et la réponse du geste, sans écraser ce qui a été écrit entre-temps : le texte saisi n'est jamais détruit.
     */
    private fun restoreEndToEndSend(text: String, replyToId: String?) {
        val restored = EndToEndSendRestoration.restoration(text, replyToId, composerText.text, state.value.replyingToMessageId)
        restored.text?.let { composerText.replace(it, restored = true) }
        restored.replyToId?.let { reply -> state.update { it.copy(replyingToMessageId = reply) } }
        _endToEndSendRefusals.update { it + 1 }
    }

    /**
     * Delivers a captured large paste as a real `text/plain` attachment through the
     * durable upload→send chain: the bytes are queued for upload, the send is
     * enqueued gated on that upload and carrying its cmid as a placeholder
     * attachment id, and the drainer grafts the real gateway id in once the upload
     * lands ([me.meeshy.sdk.conversation.MessageMediaWriteBack]). Surpasses iOS,
     * which previews the clipboard chip but never sends it.
     */
    private suspend fun sendClipboardContent(
        text: String,
        clipboard: ClipboardContent,
        languageCode: String,
        user: MeeshyUser,
        replyToId: String?,
        effects: MessageEffects,
        textOrigin: ContentOrigin?,
    ) {
        val bytes = clipboard.text.toByteArray(Charsets.UTF_8)
        val uploadCmid = mediaUploadQueue.enqueue(
            MediaUploadItem(
                bytes = bytes,
                fileName = CLIPBOARD_ATTACHMENT_NAME,
                mimeType = CLIPBOARD_ATTACHMENT_MIME,
            ),
            conversationId = conversationId,
            provenance = UploadProvenance(ContentOrigin.PASTED),
        )
        messageRepository.sendOptimistic(
            conversationId = conversationId,
            content = text,
            originalLanguage = languageCode,
            sender = user,
            replyToId = replyToId,
            effects = effects,
            messageType = "file",
            attachmentUploadCmids = listOf(uploadCmid),
            attachments = listOf(
                ApiMessageAttachment(
                    id = uploadCmid,
                    fileName = CLIPBOARD_ATTACHMENT_NAME,
                    originalName = CLIPBOARD_ATTACHMENT_NAME,
                    mimeType = CLIPBOARD_ATTACHMENT_MIME,
                    fileSize = bytes.size,
                    origin = ContentOrigin.PASTED.wire,
                ),
            ),
            origin = textOrigin,
        )
    }

    /**
     * Un sticker part d'UN geste (#14334, iOS `ConversationView+Sticker.sendStickerImage`) : son image rejoint la file
     * d'envoi durable et la bulle optimiste paraît aussitôt, peinte depuis le fichier de l'appareil, avec sa recette
     * `sticker` (que la passerelle valide et que le web et iOS redessinent). La réponse armée le suit ; dans une
     * conversation chiffrée de bout en bout rien ne part.
     */
    fun sendSticker(file: File, mimeType: String, sticker: MessageSticker?, width: Int?, height: Int?) {
        val sentAtMillis = clock.nowMillis()
        val allowed = !state.value.isEndToEnd &&
            ComposerSendGate.evaluate(ComposerSendKind.IMAGE, state.value.composerAffordances, state.value.slowModeState(sentAtMillis)).allowed
        val user = sessionRepository.currentUser.value
        if (!allowed || user == null) {
            file.delete()
            return
        }
        val replyToId = state.value.replyingToMessageId
        val sentLanguage = state.value.composerLanguageCode
        state.update { it.copy(replyingToMessageId = null, lastSelfSentAtMillis = sentAtMillis) }
        stopTypingEmission()
        val gesture = mediaUploadQueue.ticket()
        scope.launch(gesture.asCoroutineContext()) {
            try {
                val item = MediaUploadItem.onDisk(file, STICKER_ATTACHMENT_NAME, mimeType)
                val cmid = mediaUploadQueue.enqueue(item, conversationId = conversationId)
                messageRepository.sendOptimistic(
                    conversationId = conversationId,
                    content = "",
                    originalLanguage = sentLanguage,
                    sender = user,
                    replyToId = replyToId,
                    messageType = AttachmentMessageType.forMime(mimeType),
                    attachmentUploadCmids = listOf(cmid),
                    attachments = listOf(
                        ApiMessageAttachment(
                            id = cmid,
                            fileName = STICKER_ATTACHMENT_NAME,
                            originalName = STICKER_ATTACHMENT_NAME,
                            mimeType = mimeType,
                            fileSize = item.sizeBytes.toInt(),
                            fileUrl = "file://" + file.absolutePath,
                            width = width,
                            height = height,
                        ),
                    ),
                    sticker = sticker,
                )
                workManager.enqueue(OutboxFlushWorker.buildRequest())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                state.update { it.copy(errorMessage = e.message) }
            }
        }
    }

    /**
     * Un GIF ou un sticker de fournisseur part d'UN geste, PAR SA RÉFÉRENCE (#22993, iOS `StickerSendRoute.dispatch`) : ni
     * fichier, ni texte. Sa bulle et sa file hors ligne sont celles d'un texte, protection et réponse armées comprises. Une
     * conversation chiffrée de bout en bout, ou de mode inconnu, n'en envoie pas. Rend `false` si rien n'est parti.
     */
    fun sendStickerReference(media: ProviderMediaRef): Boolean {
        val sentAtMillis = clock.nowMillis()
        val allowed = StickerReferenceAdmission.admits(clearance(), state.value.isEndToEnd) &&
            ComposerSendGate.evaluate(ComposerSendKind.IMAGE, state.value.composerAffordances, state.value.slowModeState(sentAtMillis)).allowed
        val user = sessionRepository.currentUser.value?.takeIf { allowed } ?: return false
        val replyToId = state.value.replyingToMessageId
        val effects = state.value.pendingEffects
        val sentLanguage = state.value.composerLanguageCode
        state.update { it.copy(replyingToMessageId = null, pendingEffects = MessageEffects(), lastSelfSentAtMillis = sentAtMillis) }
        stopTypingEmission()
        val gesture = mediaUploadQueue.ticket()
        scope.launch(gesture.asCoroutineContext()) {
            try {
                messageRepository.sendOptimistic(
                    conversationId = conversationId,
                    content = "",
                    originalLanguage = sentLanguage,
                    sender = user,
                    replyToId = replyToId,
                    effects = effects,
                    messageType = MessageSticker.MESSAGE_TYPE,
                    sticker = MessageSticker.of(media),
                )
                workManager.enqueue(OutboxFlushWorker.buildRequest())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                state.update { it.copy(errorMessage = e.message) }
            }
        }
        return true
    }

    /** Les emojis tapés dans le message rejoignent les récents (iOS `RecentEmojiStore.record`). */
    private fun recordTypedEmojis(text: String) {
        val store = recentEmojis ?: return
        TypedEmojis.extract(text).forEach(store::record)
    }

    /** Chaque famille de pièce en attente doit être permise par la porte d'envoi unique. */
    private fun stagedKindsAllowed(tray: ComposerTrayController?, sentAtMillis: Long): Boolean {
        val items = tray?.state?.value?.items.orEmpty()
        return items.map { AttachmentMessageType.forMime(it.mimeType) }.distinct().all { type ->
            ComposerSendGate.evaluate(
                ComposerSendKind.fromMessageType(type),
                state.value.composerAffordances,
                state.value.slowModeState(sentAtMillis),
            ).allowed
        }
    }

    /**
     * Envoie le plateau en UN message : la bulle optimiste paraît d'abord, peinte depuis les fichiers de travail ; c'est
     * derrière elle que chaque fichier est scellé dans la file d'envoi durable (cette écriture est passée à
     * [MessageRepository.sendOptimistic], qui ne pose la ligne d'envoi qu'ensuite), puis le message part avec tous ses cmids. Un fichier de travail disparu est signalé et ne fait pas partir de pièce vide.
     */
    private suspend fun sendStagedBatch(
        tray: ComposerTrayController?,
        batch: StagedBatch,
        text: String,
        languageCode: String,
        user: MeeshyUser,
        replyToId: String?,
        effects: MessageEffects,
        textOrigin: ContentOrigin?,
    ) {
        if (tray == null) return
        val pieces = batch.items.mapNotNull { item ->
            val name = item.fileName?.trim()?.ifBlank { null } ?: DEFAULT_ATTACHMENT_NAME
            val mime = MimeTypeResolver.resolve(item.mimeType, name)
            val upload = tray.uploadItem(item, name, mime) ?: return@mapNotNull null
            StagedPiece(item, upload, newUploadCmid())
        }
        if (pieces.isEmpty()) {
            tray.release(batch)
            check(text.isNotBlank()) { "attachment unavailable" }
            messageRepository.sendOptimistic(
                conversationId = conversationId,
                content = text,
                originalLanguage = languageCode,
                sender = user,
                replyToId = replyToId,
                effects = effects,
                origin = textOrigin,
            )
            return
        }
        val attachments = pieces.map { piece ->
            val name = piece.upload.fileName
            // Une pièce du Kernel n'écrit aucun aperçu en clair : sa bulle montre la version servie à l'accusé (#24444).
            val previews = pendingPreviews.takeIf { piece.item.held == null }
            ApiMessageAttachment(
                id = piece.cmid,
                fileName = name,
                originalName = name,
                mimeType = piece.upload.mimeType,
                fileSize = piece.upload.sizeBytes.toInt(),
                fileUrl = previews?.keepPlayable(piece.cmid, piece.upload, effects),
                thumbnailUrl = previews?.keep(piece.cmid, piece.item.thumbnailPath, effects),
                width = piece.item.width,
                height = piece.item.height,
                duration = piece.item.durationMs?.toInt(),
                effectFlags = effects.flags,
                origin = piece.item.provenance.origin?.wire,
                audioKind = piece.item.provenance.audioKind?.wire,
                voicemailCallId = piece.item.provenance.declaredVoicemailCallId,
            )
        }
        val types = attachments.map { AttachmentMessageType.forMime(it.mimeType) }.distinct()
        val bubbleCid = OutboxIds.cid()
        messageRepository.sendOptimistic(
            conversationId = conversationId,
            content = text,
            originalLanguage = languageCode,
            sender = user,
            replyToId = replyToId,
            effects = effects,
            messageType = types.singleOrNull() ?: AttachmentMessageType.FILE,
            attachmentUploadCmids = pieces.map { it.cmid },
            attachments = attachments,
            clientMessageId = bubbleCid,
            origin = textOrigin,
            beforeQueueing = { sealAndRelease(tray, batch, pieces, bubbleCid) },
        )
        pieces.filter { it.item.held == null }.forEach { pendingPreviews.keepSharp(it.cmid, it.upload, effects) }
    }

    /** Scelle les octets de chaque pièce dans la file durable, sous la bulle [bubbleCid] ; sur échec, rien n'y reste. */
    private suspend fun sealAndRelease(tray: ComposerTrayController, batch: StagedBatch, pieces: List<StagedPiece>, bubbleCid: String) {
        val sealed = mutableListOf<String>()
        try {
            pieces.forEach { piece ->
                mediaUploadQueue.enqueueAs(
                    piece.cmid,
                    piece.upload,
                    conversationId = conversationId,
                    messageCid = bubbleCid,
                    provenance = piece.item.provenance,
                )
                sealed += piece.cmid
            }
        } catch (failure: Exception) {
            withContext(NonCancellable) { sealed.forEach { mediaUploadQueue.cancel(it) } }
            throw failure
        }
        tray.release(batch)
    }

    private class StagedPiece(val item: PendingAttachment, val upload: MediaUploadItem, val cmid: String)

    /** Present the composer's message-effects picker sheet. */
    fun openEffectsPicker() {
        state.update { it.copy(isEffectsPickerOpen = true) }
    }

    /** Dismiss the effects picker; the armed [ChatUiState.pendingEffects] survive
     * so a reopened sheet shows the same selection (only a send clears it). */
    fun dismissEffectsPicker() {
        state.update { it.copy(isEffectsPickerOpen = false) }
    }

    /**
     * Flip an effect chip in the armed selection via the pure [MessageEffectsEditor].
     * Toggling an already-armed effect off leaves every other bit untouched. The armed
     * effects are persisted alongside the draft so a selection survives navigation, and
     * un-arming the last effect on an empty composer purges the stored draft.
     */
    fun toggleEffect(flag: Long) {
        state.update { it.copy(pendingEffects = MessageEffectsEditor.toggle(it.pendingEffects, flag)) }
        persistDraft(composerText.text, state.value.replyingToMessageId)
    }

    /** Arm (or disarm, with `null`) the ephemeral [choice] — iOS `ephemeralChoice` (#8303). */
    fun selectEphemeralChoice(choice: EphemeralChoice?) {
        state.update {
            it.copy(pendingEffects = MessageEffectsEditor.withEphemeralChoice(it.pendingEffects, choice))
        }
        persistDraft(composerText.text, state.value.replyingToMessageId)
    }

    /** Record the chosen ephemeral self-destruct [duration] on the armed selection. */
    fun selectEphemeralDuration(duration: EphemeralDuration) {
        state.update {
            it.copy(pendingEffects = MessageEffectsEditor.withEphemeralDuration(it.pendingEffects, duration))
        }
        persistDraft(composerText.text, state.value.replyingToMessageId)
    }

    /** The picker's "clear all" — reset the armed selection to no effects. */
    fun clearEffects() {
        state.update { it.copy(pendingEffects = MessageEffectsEditor.cleared()) }
        persistDraft(composerText.text, state.value.replyingToMessageId)
    }

    fun clearPanelEffects() {
        state.update { it.copy(pendingEffects = MessageEffectsEditor.clearPanelFlags(it.pendingEffects)) }
        persistDraft(composerText.text, state.value.replyingToMessageId)
    }

    fun startEdit(messageId: String) {
        val message = messages.value.firstOrNull {
            it.message.id == messageId && it.sendState == LocalSendState.SYNCED
        }?.message ?: return
        if (message.deletedAt != null) return
        val editable = MessageEditability.canEdit(
            isOwn = message.senderId != null &&
                message.senderId == sessionRepository.currentUser.value?.id,
            createdAtMillis = isoToEpochMillisOrNull(message.createdAt),
            nowMillis = clock.nowMillis(),
        )
        if (!editable) return
        if (draftBeforeEdit == null) draftBeforeEdit = composerText.text
        editingOriginal = message.content
        if (languageBeforeEdit == null) languageBeforeEdit = state.value.composerLanguage
        composerText.replace(message.content, restored = true)
        state.update {
            it.copy(
                composerLanguage = it.composerLanguage.withManualPick(message.originalLanguage ?: it.composerLanguageSeed),
                editingMessageId = messageId,
                actionMessageId = null,
                replyingToMessageId = null,
            )
        }
    }

    /** Met le brouillon à l'abri (ON_STOP) : sans effet quand le magasin est déjà à jour. */
    fun flushDraft() = persistDraft(composerText.text, state.value.replyingToMessageId)

    fun startReply(messageId: String) {
        val message = messages.value.firstOrNull {
            it.message.id == messageId && it.sendState == LocalSendState.SYNCED
        }?.message ?: return
        if (message.deletedAt != null) return
        val restored = if (state.value.isEditing) takeDraftBeforeEdit() else null
        if (restored != null) replaceDraft(restored)
        state.update {
            it.copy(
                replyingToMessageId = messageId,
                actionMessageId = null,
                editingMessageId = null,
            )
        }
        persistDraft(composerText.text, replyToId = messageId)
    }

    fun cancelReply() {
        state.update { it.copy(replyingToMessageId = null) }
        persistDraft(composerText.text, replyToId = null)
    }

    fun cancelEdit() {
        replaceDraft(takeDraftBeforeEdit())
        state.update { it.copy(editingMessageId = null) }
    }

    /** L'édition est finie : le brouillon qu'elle avait mis de côté revient, avec sa langue ; celle que la conversation retient ne recule pas. */
    private fun replaceDraft(text: String) {
        composerText.replace(text, restored = true)
        val language = languageBeforeEdit ?: state.value.composerLanguage
        languageBeforeEdit = null
        state.update { it.copy(composerLanguage = language.copy(remembered = it.composerLanguage.remembered)) }
    }

    /** La langue corrigée à la pastille pendant une édition ; `null` : inchangée. */
    private fun editedLanguage(messageId: String): String? {
        val stored = messages.value.firstOrNull { it.message.id == messageId }?.message?.originalLanguage
        return state.value.composerLanguage.chosen?.takeIf { it != (stored ?: state.value.composerLanguageSeed) }
    }

    private fun takeDraftBeforeEdit(): String {
        val restored = draftBeforeEdit.orEmpty()
        draftBeforeEdit = null
        editingOriginal = null
        return restored
    }

    private fun applyEdit(messageId: String, content: String) {
        val language = editedLanguage(messageId)
        replaceDraft(takeDraftBeforeEdit())
        state.update { it.copy(editingMessageId = null) }
        scope.launch {
            try {
                if (messageRepository.editOptimistic(messageId, content, language)) {
                    workManager.enqueue(OutboxFlushWorker.buildRequest())
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                state.update { it.copy(errorMessage = e.message) }
            }
        }
    }

    private companion object {
        const val TYPING_REEMIT_MS = 3_000L
        const val TYPING_IDLE_MS = 3_000L
        const val CLIPBOARD_ATTACHMENT_NAME = "clipboard-content.txt"
        const val CLIPBOARD_ATTACHMENT_MIME = "text/plain"
        const val DEFAULT_ATTACHMENT_NAME = "attachment"
        const val STICKER_ATTACHMENT_NAME = "sticker.png"
    }
}
