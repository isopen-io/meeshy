package me.meeshy.app.chat.share

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.work.WorkManager
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.app.chat.IncomingSharePiece
import me.meeshy.app.chat.ShareSheetModel
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.DirectConversationResolution
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.friend.BlockCache
import me.meeshy.sdk.friend.BlockedListRepository
import me.meeshy.sdk.friend.FriendListRepository
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.nameableUnder
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.media.PendingMediaPreviewing
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.AttachmentMessageType
import me.meeshy.sdk.model.ComposerLanguage
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.interlocutor
import me.meeshy.sdk.model.mayCurrentUserWrite
import me.meeshy.sdk.model.share.OutgoingShare
import me.meeshy.sdk.model.share.ShareAction
import me.meeshy.sdk.model.share.ShareFailure
import me.meeshy.sdk.model.share.ShareDelivery
import me.meeshy.sdk.model.share.ShareMedia
import me.meeshy.sdk.model.share.ShareOutgoingBuilder
import me.meeshy.sdk.model.share.ShareOutgoingResult
import me.meeshy.sdk.model.share.SharePlan
import me.meeshy.sdk.model.share.SharePlanner
import me.meeshy.sdk.model.share.ShareRecipient
import me.meeshy.sdk.model.share.ShareRecipientListing
import me.meeshy.sdk.model.share.ShareRequest
import me.meeshy.sdk.model.share.ShareLimits
import me.meeshy.sdk.model.share.following
import me.meeshy.sdk.model.share.movingMedia
import me.meeshy.sdk.model.share.removingMedia
import me.meeshy.sdk.model.share.trimmingOverflow
import me.meeshy.sdk.model.share.ShareSheetState
import me.meeshy.sdk.model.share.ShareSubject
import me.meeshy.sdk.model.share.TrackedShareCard
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.outbox.OutOfThreadAdmission
import me.meeshy.sdk.outbox.OutOfThreadSendGate
import me.meeshy.sdk.outbox.OutboxFlushWorker
import me.meeshy.sdk.post.PostShareLinkService
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.session.asCoroutineContext
import me.meeshy.sdk.share.ShareDeliveryOutcome
import me.meeshy.sdk.share.ShareDurableRequest
import me.meeshy.sdk.share.ShareDurableSending
import me.meeshy.sdk.share.ShareRecipientDirectory

/**
 * Le moteur de **la feuille de partage unique** hors du fil (#13469, #13474, #13476, #13477) : une story,
 * un post, un réel, un profil, un lien, ou ce qu'une autre app remet — toutes les portes posent UN
 * [ShareSubject] ([bind]) et cette feuille fait le reste.
 *
 * - **Cache d'abord** : les conversations (flux cache puis réseau), les amis acceptés (Room) et la liste
 *   des bloqués (Room → [BlockCache], hydratée à l'ouverture) se peignent avant toute requête ; jamais de
 *   spinner sur un cache non vide.
 * - **Optimiste et durable** : chaque rangée passe à « envoi » au toucher d'Envoyer ; chaque copie est une
 *   bulle locale plus une entrée de file durable ([MessageRepository.sendOptimistic]) — hors ligne, elle
 *   part au retour du réseau, feuille fermée ou non. Un échec ne retourne que sa propre rangée.
 * - **Une personne sans conversation** : la directe est retrouvée ou créée à l'envoi
 *   ([ConversationRepository.directConversationWith]) ; hors ligne sans cache, la rangée dit qu'elle ne
 *   peut pas être jointe.
 * - **E2EE, échec fermé** : Android ne chiffre pas encore (#13015). Une conversation chiffrée n'est jamais
 *   proposée, et une directe qui naît (ou se trouve) chiffrée est refusée AVANT tout envoi : jamais de
 *   clair vers un fil chiffré. Le cache ne suffit pas (#13820) : le mode de chaque destination est RELU au serveur
 *   ([OutOfThreadSendGate]) avant qu'une bulle ou un fichier n'entre en file ; illisible maintenant (hors ligne), la copie
 *   entre en file « en attente » et la file relit le mode avant tout clair, pièce comprise.
 * - **« Envoyer » emporte le lien de l'utilisateur** (#14315, iOS `TrackedShareLink`) : pour un post, un réel ou une
 *   story publique, le lien suivi est frappé (ou retrouvé) DÈS l'ouverture, en parallèle des destinataires, et la
 *   carte le porte à sa place ; hors ligne ou en échec, l'adresse directe reste.
 */
@HiltViewModel
internal class ShareSheetViewModel @Inject constructor(
    private val conversationRepository: ConversationRepository,
    private val messageRepository: MessageRepository,
    private val sessionRepository: SessionRepository,
    private val workManager: WorkManager,
    private val mediaUploadQueue: MediaUploadQueue,
    private val friendListRepository: FriendListRepository,
    private val blockedListRepository: BlockedListRepository,
    private val blockCache: BlockCache,
    private val networkMonitor: NetworkMonitor,
    private val outOfThread: OutOfThreadSendGate,
    private val trackedLinks: PostShareLinkService,
    private val previews: PendingMediaPreviewing = PendingMediaPreviewing.None,
    private val durable: ShareDurableSending = ShareDurableSending.None,
    /** #26785 — un chat rangé dans le Kernel n'est nommé ici sous aucune forme. */
    private val locks: ConversationLockStore = InMemoryConversationLockStore(),
) : ViewModel() {

    private val effectChannel = Channel<ShareSheetEffect>(Channel.BUFFERED)

    /** Les effets ponctuels : la fermeture automatique après un envoi sans échec. */
    val effects: Flow<ShareSheetEffect> = effectChannel.receiveAsFlow()

    private var autoCloseArmed = true

    private val _state = MutableStateFlow(ShareSheetUiState())
    val state: StateFlow<ShareSheetUiState> = _state.asStateFlow()

    /** Les clés des pièces d'une autre app que la feuille montre encore ; rien tant qu'elle n'en a pas reçu. */
    val keptIncoming: Flow<Set<String>> = _state
        .mapNotNull { state -> (state.subject as? ShareSubject.Incoming)?.media?.mapNotNull { it.id }?.toSet() }
        .distinctUntilChanged()

    private var conversations: List<ApiConversation> = emptyList()
    private var friends: List<me.meeshy.sdk.model.FriendRequestUser> = emptyList()
    private val copies = ShownCopies()

    /** La copie de chaque pièce reçue, par sa clé `incoming:<rang>` ; une pièce qui se copie encore n'y est pas. */
    private var copyByKey: Map<String, MediaUploadItem> = emptyMap()

    /** L'adresse d'origine de chaque pièce reçue, par la même clé. */
    private var sourceByKey: Map<String, Uri> = emptyMap()

    private var loadJob: Job? = null
    private var linkJob: Job? = null
    private var bound: ShareSubject? = null
    private val inFlight = mutableSetOf<String>()

    init {
        viewModelScope.launch {
            combine(sessionRepository.currentUser, sessionRepository.hasResolvedStoredSession) { user, resolved -> user to resolved }
                .collect { (user, resolved) ->
                    _state.update { it.copy(isSessionLoading = user == null && !resolved, isSignedOut = user == null && resolved) }
                    recompute()
                }
        }
        viewModelScope.launch {
            networkMonitor.isOnline.collect { online -> _state.update { it.copy(isOffline = !online) } }
        }
        viewModelScope.launch {
            blockCache.version.collect { recompute() }
        }
        if (sessionRepository.currentUser.value == null) viewModelScope.launch { sessionRepository.refresh() }
    }

    /** Pose le sujet (la porte) et charge les destinataires. Rappeler avec le même sujet ne change rien. */
    fun bind(subject: ShareSubject) {
        if (bound == subject && _state.value.subject != null) return
        copies.returnAll()
        open(subject, lines = linesOf(subject))
        bound = subject
        mintTrackedLink(subject)
    }

    /** Le lien suivi remplace l'adresse directe de la carte dès qu'il est frappé, tant que la feuille montre ce sujet. */
    private fun mintTrackedLink(subject: ShareSubject) {
        val card = (subject as? ShareSubject.Card)?.card?.takeIf(TrackedShareCard::mints) ?: return
        linkJob = viewModelScope.launch {
            val target = trackedLinks.resolve(card.contentId, TrackedShareCard.Gesture.SEND.platform)
            if (!target.tracked || _state.value.subject != subject) return@launch
            val upgraded = ShareSubject.Card(TrackedShareCard.withLink(card, target.url))
            _state.update { it.copy(subject = upgraded, contentLines = linesOf(upgraded)) }
        }
    }

    /**
     * La porte « autre app » : [items] sont les fichiers déjà copiés dans le cache privé (jugés par
     * [me.meeshy.app.composer.inbound.InboundShareIntake] côté activité). Un partage sans texte ni fichier ne
     * s'ouvre pas : la feuille n'a rien à envoyer. [owner] : à qui les copies reviennent.
     */
    fun bindIncoming(
        text: String?,
        items: List<MediaUploadItem>,
        notices: List<String> = emptyList(),
        owner: ShareCopies = ShareCopies.Owned,
    ) {
        val media = items.mapIndexed { index, item ->
            ShareMedia(id = IncomingSharePiece.keyOf(index), mimeType = item.mimeType, bytes = item.sizeBytes)
        }
        val request = ShareRequest.incoming(text, media) ?: return
        bind(request, items, notices, owner)
    }

    /**
     * La porte « autre app » dès l'intent lu (#26812) : [pieces] se montrent avant leur copie. Rappelée à chaque copie prête
     * ou en échec, elle ne touche qu'à ce qui part : les destinataires, la légende, l'ordre et les retraits restent.
     */
    fun bindArriving(text: String?, pieces: List<IncomingSharePiece>, notices: List<String> = emptyList()) {
        val media = pieces.map { it.media }
        val ready = pieces.mapNotNull { piece -> piece.file?.let { piece.key to it } }.toMap()
        val lines = listOfNotNull(text) + ready.values.map { it.fileName }
        showCopies(ready, ShareCopies.Owned)
        sourceByKey = pieces.associate { it.key to it.source }
        if (_state.value.subject !is ShareSubject.Incoming) {
            val request = ShareRequest.incoming(text, media) ?: return
            open(request.subject, lines = lines, notices = notices)
        }
        val preparing = pieces.filter { it.file == null }.associate { it.key to it.copied }
        _state.update { state ->
            val incoming = state.subject as? ShareSubject.Incoming ?: return@update state
            state.copy(subject = incoming.following(media), preparing = preparing, contentLines = lines, notices = notices)
        }
    }

    /** Le texte et les fichiers reçus que la feuille montre encore, dans l'ordre choisi — ce que l'utilisateur a retiré n'y est plus. */
    fun remainingIncoming(): Pair<String?, List<MediaUploadItem>> {
        val incoming = _state.value.subject as? ShareSubject.Incoming ?: return null to emptyList()
        return incoming.text to orderedFiles(incoming)
    }

    /** Les adresses d'origine des pièces encore montrées, dans l'ordre choisi. */
    fun remainingSources(): List<Uri> =
        (_state.value.subject as? ShareSubject.Incoming)?.media.orEmpty().mapNotNull { sourceByKey[it.id] }

    /** La porte unique (#15688) : une [ShareRequest] ; [items] sont les fichiers déjà copiés, numérotés `incoming:<rang>`. */
    fun bind(
        request: ShareRequest,
        items: List<MediaUploadItem> = emptyList(),
        notices: List<String> = emptyList(),
        owner: ShareCopies = ShareCopies.Owned,
    ) {
        showCopies(items.mapIndexed { index, item -> IncomingSharePiece.keyOf(index) to item }.toMap(), owner)
        val subject = request.subject
        val lines = when (subject) {
            is ShareSubject.Incoming -> listOfNotNull(subject.text) + items.map { it.fileName }
            else -> linesOf(subject)
        }
        open(subject, lines = lines, notices = notices)
        if (subject !is ShareSubject.Incoming) {
            bound = subject
            mintTrackedLink(subject)
        }
    }

    /** La feuille est fermée : rien n'est gardé, la prochaine porte repart d'un état neuf. */
    fun reset() {
        loadJob?.cancel()
        linkJob?.cancel()
        bound = null
        inFlight.clear()
        _state.update { it.copy(subject = null, preparing = emptyMap(), sheet = ShareSheetState(), contentLines = emptyList(), notices = emptyList()) }
    }

    /** La feuille d'un hôte qui garde ses copies se ferme : elles lui reviennent, après le dernier envoi qui les lit. */
    fun closeIncoming(owner: ShareCopies) {
        if (owner === ShareCopies.Owned) return
        copies.returnBorrowed()
        reset()
    }

    private fun showCopies(byKey: Map<String, MediaUploadItem>, owner: ShareCopies) {
        copies.show(byKey.values.toList(), owner)
        copyByKey = byKey
    }

    private fun open(subject: ShareSubject, lines: List<String>, notices: List<String> = emptyList()) {
        inFlight.clear()
        linkJob?.cancel()
        bound = null
        _state.update { it.copy(subject = subject, preparing = emptyMap(), sheet = ShareSheetState(), contentLines = lines, notices = notices) }
        recompute()
        loadJob?.cancel()
        loadJob = viewModelScope.launch {
            launch { loadPeople() }
            conversationRepository.conversationsStream().nameableUnder(locks).collect { result ->
                val loaded = result.valueOrNull
                conversations = loaded ?: conversations
                _state.update { it.copy(isLoading = loaded == null && conversations.isEmpty()) }
                recompute()
            }
        }
    }

    private suspend fun loadPeople() {
        blockedListRepository.cachedSnapshot()?.let(blockCache::hydrate)
        friends = friendListRepository.cachedSnapshot().orEmpty()
        recompute()
    }

    fun onQueryChange(query: String) = update { it.copy(sheet = it.sheet.withQuery(query)) }

    fun onCaptionChange(text: String) = update { it.copy(sheet = it.sheet.withCaption(text)) }

    fun onDurationChange(seconds: Int) = update { state ->
        val plan = planOf(state) ?: return@update state
        state.copy(sheet = state.sheet.withDuration(seconds, plan))
    }

    /** Toucher une rangée la coche ; la retoucher la décoche ; une rangée déjà servie est inerte. */
    fun toggle(recipient: ShareRecipient) = update { state ->
        val ticking = !state.sheet.isSelected(recipient)
        // Le onzième est refusé en silence : dix destinataires au plus (D10).
        if (ticking && state.selectionIsFull) state else state.copy(sheet = state.sheet.toggled(recipient))
    }

    /** La croix d'un message de « Ce qui part » : il ne part pas, les autres partent. */
    fun removeMessage(id: String) = update { it.copy(sheet = it.sheet.removingMessage(id)) }

    /** « Tout le message » : la pièce seule s'élargit au message qui la porte, sans fermer la feuille. */
    fun widenToWholeMessage() = update { state ->
        val wide = state.subject?.widenedToWholeMessage ?: return@update state
        state.copy(subject = wide, sheet = state.sheet.copy(removedMessageIds = emptySet()))
    }

    fun removeIncoming(key: String) = updateIncoming { it.removingMedia(key) }

    fun moveIncoming(key: String, offset: Int) = updateIncoming { it.movingMedia(key, offset) }

    /** « Retirer les N derniers » : ôte ce qui dépasse les plafonds communs. */
    fun trimOverflow() = update { state ->
        val incoming = state.subject as? ShareSubject.Incoming ?: return@update state
        val count = planOf(state)?.limits?.trimCount ?: return@update state
        state.copy(subject = incoming.trimmingOverflow(count))
    }

    private fun updateIncoming(change: (ShareSubject.Incoming) -> ShareSubject.Incoming) = update { state ->
        val incoming = state.subject as? ShareSubject.Incoming ?: return@update state
        state.copy(subject = change(incoming))
    }

    fun onGroupingChange(grouping: me.meeshy.sdk.model.share.ShareGrouping) = update { it.copy(sheet = it.sheet.copy(grouping = grouping)) }

    /** « Tout réessayer » : ne renvoie que les rangées en échec — les servies sont inertes. */
    fun retryAll() = send()

    /** « Réessayer » sur une rangée : elle seule repart. */
    fun retry(recipient: ShareRecipient) = send(only = setOf(recipient.id))

    /**
     * Envoie vers chaque destinataire coché pas encore servi. La rangée passe à « envoi » tout de suite ;
     * la copie est une bulle locale et une entrée durable. Le plan est relu au toucher : rien ne part s'il
     * ne le permet pas, ni tant qu'une pièce encore montrée se copie.
     */
    fun send(only: Set<String>? = null) {
        val state = _state.value
        val subject = state.subject ?: return
        val user = sessionRepository.currentUser.value ?: return
        if (planOf(state)?.canSend != true) return
        val incoming = subject as? ShareSubject.Incoming
        val files = incoming?.let(::orderedFiles).orEmpty()
        if (files.size < incoming?.media.orEmpty().size) return
        val pending = state.sheet.pending.filter { it.id !in inFlight && (only == null || it.id in only) }
        if (pending.isEmpty()) return
        val built = ShareOutgoingBuilder.build(subject, state.sheet.removedMessageIds, state.sheet.caption, state.sheet.chosenDurationSeconds)
        if (built is ShareOutgoingResult.Refused) {
            pending.forEach { mark(it, ShareDelivery.Failed(built.failure)) }
            return
        }
        val load = ShareLoad(
            subject = subject,
            posts = (built as ShareOutgoingResult.Ready).messages,
            files = files,
            caption = state.sheet.caption,
            sender = user,
        )
        autoCloseArmed = true
        pending.forEach { inFlight += it.id; mark(it, ShareDelivery.Sending) }
        // #13558 : le partage appartient au compte qui a touché « Envoyer ».
        val gesture = mediaUploadQueue.ticket()
        copies.startReading()
        // Fermer la feuille juste après « Envoyer » n'interrompt pas l'envoi : chaque destinataire coché part,
        // et la copie reçue n'est rendue qu'une fois le dernier mis en file.
        viewModelScope.launch(gesture.asCoroutineContext() + NonCancellable) {
            try {
                deliverAll(pending, load)
            } finally {
                copies.stopReading()
            }
        }
    }

    /** Ce qu'un geste « Envoyer » emporte, figé au toucher : la feuille peut montrer autre chose avant qu'il finisse. */
    private class ShareLoad(
        val subject: ShareSubject,
        val posts: List<OutgoingShare>,
        val files: List<MediaUploadItem>,
        val caption: String,
        val sender: MeeshyUser,
    ) {
        val incoming: ShareSubject.Incoming? get() = subject as? ShareSubject.Incoming
    }

    private suspend fun deliverAll(pending: List<ShareRecipient>, load: ShareLoad) {
        if (durable.isAvailable && travelsDurably(load.subject, load.posts)) return deliverDurably(pending, load)
        val destinations = pending.associateWith { destinationOf(it, load.sender) }
        val admissions = admissionsOf(destinations.values.filterIsInstance<Destination.Ready>().map { it.conversationId })
        pending.forEach { recipient ->
            val outcome = deliver(destinations.getValue(recipient), admissions, load)
            inFlight -= recipient.id
            when (outcome) {
                is Outcome.Served -> _state.update { it.copy(sheet = it.sheet.served(recipient, outcome.conversationId, outcome.queued)) }
                is Outcome.Refused -> mark(recipient, ShareDelivery.Failed(outcome.failure))
            }
        }
        workManager.enqueue(OutboxFlushWorker.buildRequest())
        settle()
    }

    /** Un texte, un lien, une carte ou des fichiers reçus : un seul message sans marque de transfert, porté par la fiche de reprise. */
    private fun travelsDurably(subject: ShareSubject, posts: List<OutgoingShare>): Boolean =
        subject !is ShareSubject.Messages && subject !is ShareSubject.Piece && posts.size <= 1 &&
            posts.all { it.forwardedFromId == null && it.forwardedAttachmentIds == null }

    /**
     * L'envoi durable (#15791) : la fiche s'écrit avant le premier octet, les pièces partent une fois et les autres
     * destinataires les copient côté serveur ; une cible non servie est reprise par le travail, app fermée ou réseau coupé.
     */
    private suspend fun deliverDurably(pending: List<ShareRecipient>, load: ShareLoad) {
        val request = ShareDurableRequest(
            shareId = java.util.UUID.randomUUID().toString(),
            content = load.incoming?.composedText(load.caption) ?: load.posts.firstOrNull()?.content,
            files = load.files,
            sender = load.sender,
            previews = previews,
        )
        try {
            durable.send(request, pending) { recipient, outcome ->
                inFlight -= recipient.id
                when (outcome) {
                    is ShareDeliveryOutcome.Sent -> _state.update { it.copy(sheet = it.sheet.served(recipient, outcome.conversationId, queued = false)) }
                    is ShareDeliveryOutcome.Queued -> _state.update { it.copy(sheet = it.sheet.served(recipient, outcome.conversationId, queued = true)) }
                    is ShareDeliveryOutcome.Failed -> mark(recipient, ShareDelivery.Failed(outcome.failure))
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            pending.forEach { inFlight -= it.id; mark(it, ShareDelivery.Failed(ShareFailure.GENERIC)) }
        }
        workManager.enqueue(OutboxFlushWorker.buildRequest())
        settle()
    }

    private sealed interface Outcome {
        data class Served(val conversationId: String, val queued: Boolean) : Outcome
        data class Refused(val failure: ShareFailure) : Outcome
    }

    private suspend fun destinationOf(recipient: ShareRecipient, user: MeeshyUser): Destination = try {
        destination(recipient, user)
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (e: Exception) {
        Destination.Refused(ShareFailure.GENERIC)
    }

    /** #13820 — the modes of every ready destination are read together, within the bound of a single gesture. */
    private suspend fun admissionsOf(conversationIds: List<String>): Map<String, OutOfThreadAdmission> = try {
        outOfThread.admitAll(conversationIds)
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (e: Exception) {
        emptyMap()
    }

    private suspend fun deliver(
        target: Destination,
        admissions: Map<String, OutOfThreadAdmission>,
        load: ShareLoad,
    ): Outcome = try {
        when (target) {
            is Destination.Refused -> Outcome.Refused(target.failure)
            is Destination.Ready -> when (val admission = admissions[target.conversationId]) {
                null -> Outcome.Refused(ShareFailure.GENERIC)
                OutOfThreadAdmission.END_TO_END -> Outcome.Refused(ShareFailure.SEALED_DESTINATION)
                OutOfThreadAdmission.UNREACHABLE -> Outcome.Refused(ShareFailure.UNREACHABLE)
                OutOfThreadAdmission.SEND, OutOfThreadAdmission.QUEUE_UNTIL_MODE_KNOWN -> {
                    post(target.conversationId, load)
                    val waits = admission == OutOfThreadAdmission.QUEUE_UNTIL_MODE_KNOWN
                    Outcome.Served(target.conversationId, queued = _state.value.isOffline || waits)
                }
            }
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (e: Exception) {
        Outcome.Refused(ShareFailure.GENERIC)
    }

    private sealed interface Destination {
        data class Ready(val conversationId: String) : Destination
        data class Refused(val failure: ShareFailure) : Destination
    }

    /** La conversation où le message part — la directe d'une personne est retrouvée ou créée, et relue avant tout envoi. */
    private suspend fun destination(recipient: ShareRecipient, user: MeeshyUser): Destination {
        if (isBlocked(recipient.userId)) return Destination.Refused(ShareFailure.GENERIC)
        recipient.conversationId?.let { id ->
            val known = conversations.firstOrNull { it.id == id }
            return when {
                known == null -> Destination.Refused(ShareFailure.GENERIC)
                else -> gate(known, user)
            }
        }
        val userId = recipient.userId ?: return Destination.Refused(ShareFailure.GENERIC)
        return when (val resolution = conversationRepository.directConversationWith(userId)) {
            is DirectConversationResolution.Found -> gate(resolution.conversation, user)
            is DirectConversationResolution.Created -> gate(resolution.conversation, user)
            is DirectConversationResolution.Queued -> Destination.Refused(ShareFailure.UNREACHABLE)
            is DirectConversationResolution.Failed ->
                Destination.Refused(if (resolution.offline) ShareFailure.UNREACHABLE else ShareFailure.GENERIC)
        }
    }

    /** La conversation RENDUE est relue avant tout envoi : chiffrée ou fermée ⇒ refus, interlocuteur bloqué ⇒ refus. */
    private fun gate(conversation: ApiConversation, user: MeeshyUser): Destination = when {
        !conversation.mayCurrentUserWrite(user.id) -> Destination.Refused(ShareFailure.SEALED_DESTINATION)
        isBlocked(conversation.interlocutor(user.id)?.userId) -> Destination.Refused(ShareFailure.GENERIC)
        else -> Destination.Ready(conversation.id)
    }

    private fun isBlocked(userId: String?): Boolean = userId != null && blockCache.isBlocked(userId)

    private suspend fun post(conversationId: String, load: ShareLoad) {
        val language = ComposerLanguage.current()
        if (load.files.isNotEmpty()) {
            postFiles(conversationId, load.incoming?.composedText(load.caption).orEmpty(), language, load.sender, load.files)
            return
        }
        load.posts.forEach { post ->
            messageRepository.sendOptimistic(
                conversationId = conversationId,
                content = post.content,
                originalLanguage = post.originalLanguage ?: language,
                sender = load.sender,
                forwardedFromId = post.forwardedFromId,
                forwardedFromConversationId = post.forwardedFromConversationId,
                forwardedAttachmentIds = post.forwardedAttachmentIds,
                effects = MessageEffects(flags = post.effectFlags, ephemeralDuration = post.ephemeralDuration),
                messageType = post.messageType,
                sticker = post.sticker,
            )
        }
    }

    /** Un message par fichier reçu, dans l'ordre ; le texte joint part avec le premier. Les copies nettes s'écrivent après la dernière bulle. */
    private suspend fun postFiles(conversationId: String, text: String, language: String, user: MeeshyUser, files: List<MediaUploadItem>) {
        val effects = MessageEffects()
        val queued = files.mapIndexed { index, item ->
            val uploadCmid = mediaUploadQueue.enqueue(item, conversationId = conversationId)
            val preview = previews.render(uploadCmid, item, effects)
            messageRepository.sendOptimistic(
                conversationId = conversationId,
                content = if (index == 0) text else "",
                originalLanguage = language,
                sender = user,
                messageType = AttachmentMessageType.forMime(item.mimeType),
                attachmentUploadCmids = listOf(uploadCmid),
                attachments = listOf(
                    ApiMessageAttachment(
                        id = uploadCmid,
                        fileName = item.fileName,
                        originalName = item.fileName,
                        mimeType = item.mimeType,
                        fileSize = item.sizeBytes.toInt(),
                        fileUrl = previews.keepPlayable(uploadCmid, item, effects),
                        thumbnailUrl = preview?.thumbnailUrl,
                        width = preview?.width,
                        height = preview?.height,
                        duration = (preview?.durationMs ?: item.durationMs)?.toInt(),
                        effectFlags = effects.flags,
                    ),
                ),
            )
            uploadCmid to item
        }
        queued.forEach { (uploadCmid, item) -> previews.keepSharp(uploadCmid, item, effects) }
    }

    /** Le fichier d'une pièce entrante, pour sa vignette ; nul si la copie n'est pas faite, ou pas sur disque. */
    fun thumbnailFile(media: ShareMedia): java.io.File? = (copyByKey[media.id]?.source as? me.meeshy.sdk.media.MediaUploadSource.OnDisk)?.file

    /** L'adresse d'origine d'une pièce entrante : sa vignette n'attend pas sa copie. */
    fun thumbnailSource(media: ShareMedia): Uri? = sourceByKey[media.id]

    /** Les fichiers copiés, dans l'ordre que la bande a laissé (retirés écartés, réordonnés suivis) : la clé `incoming:<rang>` les retrouve. */
    private fun orderedFiles(subject: ShareSubject.Incoming): List<MediaUploadItem> = subject.media.mapNotNull { copyByKey[it.id] }

    /** Tout est servi sans échec : la feuille peut se refermer d'elle-même, une fois par envoi. */
    private fun settle() {
        if (autoCloseArmed && _state.value.autoCloses) {
            autoCloseArmed = false
            effectChannel.trySend(ShareSheetEffect.AutoClose)
        }
    }

    /** La copie en clair du média reçu ne survit pas à la feuille, sauf chez l'hôte qui la garde ; un envoi en cours finit de la lire. */
    override fun onCleared() = copies.returnAll()

    // --- Dérivation -------------------------------------------------------------------------------------

    private fun update(transform: (ShareSheetUiState) -> ShareSheetUiState) {
        _state.update(transform)
        recompute()
    }

    private fun mark(recipient: ShareRecipient, delivery: ShareDelivery) {
        _state.update { it.copy(sheet = it.sheet.withDelivery(recipient.id, delivery)) }
    }

    private fun planOf(state: ShareSheetUiState): SharePlan? =
        state.subject?.let { SharePlanner.plan(it.entry(state.sheet.removedMessageIds), state.sheet.selection.map { r -> r.destination }) }

    private fun recompute() {
        val user = sessionRepository.currentUser.value
        val blocked = blockCache.currentBlockedIds
        _state.update { state ->
            val selection = state.sheet.selection.filterNot { it.userId in blocked && it.id !in inFlight }
            state.copy(
                sheet = if (selection.size == state.sheet.selection.size) state.sheet else state.sheet.copy(selection = selection),
                conversations = ShareRecipientDirectory.fromConversations(
                    conversations, state.subject?.sourceConversationId, user?.id, blocked,
                ),
                people = ShareRecipientDirectory.fromFriends(friends, user?.id, blocked),
            )
        }
    }

    private fun linesOf(subject: ShareSubject): List<String> = when (subject) {
        is ShareSubject.Text -> listOf(subject.text)
        is ShareSubject.Link -> listOf(subject.url)
        is ShareSubject.Card -> listOfNotNull((subject.card.messageText ?: subject.card.title).takeIf { it.isNotBlank() })
        is ShareSubject.Incoming -> listOfNotNull(subject.text)
        is ShareSubject.Messages, is ShareSubject.Piece -> emptyList()
    }

    private fun linkOf(subject: ShareSubject?): String? = when (subject) {
        is ShareSubject.Card -> subject.card.url
        is ShareSubject.Link -> subject.url
        is ShareSubject.Incoming -> subject.text?.trim()?.takeIf { subject.isLink }
        else -> null
    }

    /** Ce que la feuille dessine. */
    fun model(state: ShareSheetUiState): ShareSheetModel {
        val plan = planOf(state)
        return ShareSheetModel(
            plan = plan,
            contentLines = state.contentLines,
            notices = state.notices,
            caption = state.sheet.caption,
            chosenDurationSeconds = state.sheet.chosenDurationSeconds ?: plan?.flameMaxDurationSeconds,
            query = state.sheet.query,
            sections = ShareRecipientListing.of(state.conversations, state.people, state.sheet.query),
            selectedIds = state.sheet.selection.map { it.id }.toSet(),
            deliveries = state.sheet.deliveries,
            firstServed = state.sheet.firstServed,
            isOffline = state.isOffline,
            isLoading = state.isLoading,
            isSessionLoading = state.isSessionLoading,
            isSignedOut = state.isSignedOut,
            copyableLink = plan?.takeIf { it.offers(ShareAction.COPY_LINK) }?.let { linkOf(state.subject) },
            recipientLimitExceeded = (plan?.limits?.overRecipients ?: 0) > 0,
        )
    }
}

/** Les effets ponctuels de la feuille de partage. */
internal sealed interface ShareSheetEffect {
    /** Rien n'a échoué : haptique de succès, fermeture après [AUTO_CLOSE_DELAY_MILLIS], puis le toast « Envoyé à X · Ouvrir ». */
    data object AutoClose : ShareSheetEffect

    companion object {
        const val AUTO_CLOSE_DELAY_MILLIS: Long = 600L
    }
}
