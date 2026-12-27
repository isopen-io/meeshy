package me.meeshy.app.feed

import androidx.compose.runtime.Immutable
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.work.WorkManager
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.DirectConversationResolution
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.lang.LanguageIdentifying
import me.meeshy.sdk.mention.MentionAutocomplete
import me.meeshy.sdk.mention.MentionAutocompleteState
import me.meeshy.sdk.mention.MentionContacts
import me.meeshy.sdk.mention.MentionSearch
import me.meeshy.sdk.model.MentionCandidate
import me.meeshy.sdk.model.mention.MentionContext
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.StatusEntry
import me.meeshy.sdk.model.mood.MoodSpotlightRules
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.outbox.OutOfThreadSendGate
import me.meeshy.sdk.outbox.OutboxFlushWorker
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.status.toStatusEntry
import me.meeshy.sdk.translation.ComposeLanguageDraft
import me.meeshy.sdk.translation.ComposeLanguagePrompt
import me.meeshy.sdk.user.UserRepository
import javax.inject.Inject

enum class MoodReplyState { IDLE, SENDING, SENT, FAILED }

sealed interface MoodSpotlightContent {
    data object Loading : MoodSpotlightContent
    data class Mood(val entry: StatusEntry) : MoodSpotlightContent
    data object Unavailable : MoodSpotlightContent
}

@Immutable
data class MoodSpotlightUiState(
    val content: MoodSpotlightContent = MoodSpotlightContent.Loading,
    val author: MeeshyUser? = null,
    val replyText: String = "",
    val replyState: MoodReplyState = MoodReplyState.IDLE,
    val canReply: Boolean = false,
) {
    val entry: StatusEntry? get() = (content as? MoodSpotlightContent.Mood)?.entry
    val canSend: Boolean get() = MoodSpotlightRules.canSend(canReply, replyState == MoodReplyState.SENDING, replyText)
}

/**
 * La page plein écran d'une humeur reçue (iOS `MoodSpotlightViewModel`, #10814) : l'humeur, son
 * auteur et la réponse privée qu'on lui écrit. Cache d'abord (l'humeur du fil s'affiche sans
 * attendre, le réseau revalide en silence) ; la réponse est optimiste — le champ se vide au départ
 * et retrouve son texte si le départ échoue. Elle part en citation de l'humeur dans la
 * conversation directe avec l'auteur, la même que celle du bouton Message d'un profil.
 */
@HiltViewModel
class MoodSpotlightViewModel internal constructor(
    private val postRepository: PostRepository,
    private val userRepository: UserRepository,
    private val conversationRepository: ConversationRepository,
    private val messageRepository: MessageRepository,
    private val sessionRepository: SessionRepository,
    private val workManager: WorkManager,
    private val outOfThread: OutOfThreadSendGate,
    private val now: () -> Long,
    savedStateHandle: SavedStateHandle,
    mentionSearch: MentionSearch = MentionSearch.None,
    mentionContacts: MentionContacts = MentionContacts.None,
    private val statusCache: MoodStatusCache = MoodStatusCache.None,
    private val toasts: FeedbackToastCenter? = null,
    languageIdentifier: LanguageIdentifying = LanguageIdentifying.Unavailable,
) : ViewModel() {

    @Inject
    constructor(
        postRepository: PostRepository,
        userRepository: UserRepository,
        conversationRepository: ConversationRepository,
        messageRepository: MessageRepository,
        sessionRepository: SessionRepository,
        workManager: WorkManager,
        outOfThread: OutOfThreadSendGate,
        savedStateHandle: SavedStateHandle,
        mentionSearch: MentionSearch,
        mentionContacts: MentionContacts,
        statusCache: StatusBarMoodCache,
        toasts: FeedbackToastCenter,
        languageIdentifier: LanguageIdentifying,
    ) : this(
        postRepository, userRepository, conversationRepository, messageRepository,
        sessionRepository, workManager, outOfThread, System::currentTimeMillis, savedStateHandle,
        mentionSearch, mentionContacts, statusCache, toasts, languageIdentifier,
    )

    private val statusId: String = savedStateHandle[STATUS_ID_ARG] ?: ""
    private val _state = MutableStateFlow(MoodSpotlightUiState())
    val state: StateFlow<MoodSpotlightUiState> = _state.asStateFlow()
    private var viewRecorded = false

    /** The « @ » list of the reply (#14053, #14071): the reply lands in the author's DM, so the list offers the author alone and never asks the network. */
    private val mentions = MentionAutocomplete(
        scope = viewModelScope,
        search = mentionSearch,
        contacts = mentionContacts,
        selfId = { sessionRepository.currentUser.value?.id },
    )
    val mention: StateFlow<MentionAutocompleteState> = mentions.state

    /** La langue de la réponse, et sa question à l'envoi (#26317). */
    val language = ComposeLanguageDraft(viewModelScope, languageIdentifier, ComposeLanguagePrompt.Wording.MESSAGE)

    init {
        viewModelScope.launch { load() }
    }

    fun onReplyChange(text: String) {
        _state.update { it.copy(replyText = text) }
        mentions.onTextChange(text)
        language.typed(text)
    }

    /** Puts the picked person's handle in place of the `@fragment` being typed, and closes the list. */
    fun onMentionSelected(candidate: MentionCandidate) {
        val text = mentions.select(candidate, _state.value.replyText)
        _state.update { it.copy(replyText = text) }
    }

    /** Le retour de la réponse : un toast global (iOS `FeedbackToastManager`), dans la langue du lecteur. */
    fun showToast(message: String, kind: FeedbackToastKind) {
        toasts?.show(message, kind)
    }

    fun consumeReplyOutcome() = _state.update { it.copy(replyState = MoodReplyState.IDLE) }

    private suspend fun load() {
        if (statusId.isBlank()) {
            _state.update { it.copy(content = MoodSpotlightContent.Unavailable) }
            return
        }
        val cached = statusCache.cachedEntry(statusId) ?: postRepository.cachedPost(statusId)?.toStatusEntry()
        cached?.takeIf { MoodSpotlightRules.isLive(it, now()) }?.let { present(it) }
        when (val result = postRepository.getPost(statusId)) {
            is NetworkResult.Success -> {
                val fresh = result.data.toStatusEntry()?.takeIf { MoodSpotlightRules.isLive(it, now()) }
                if (fresh == null) {
                    _state.update { it.copy(content = MoodSpotlightContent.Unavailable, canReply = false) }
                    return
                }
                present(fresh)
            }
            is NetworkResult.Failure ->
                if (_state.value.entry == null) _state.update { it.copy(content = MoodSpotlightContent.Unavailable) }
        }
    }

    private suspend fun present(entry: StatusEntry) {
        val me = sessionRepository.currentUserId
        _state.update {
            it.copy(content = MoodSpotlightContent.Mood(entry), canReply = MoodSpotlightRules.canReply(entry, me))
        }
        mentions.updateRoster(
            listOfNotNull(
                entry.username.trim().takeIf { it.isNotEmpty() }
                    ?.let { MentionCandidate(id = entry.userId, username = it, displayName = it) },
            ),
        )
        mentions.bind(MentionContext.interlocutor(entry.userId))
        if (!viewRecorded && entry.userId != me) {
            viewRecorded = true
            postRepository.viewPost(entry.id)
        }
        if (_state.value.author?.id != entry.userId) {
            (userRepository.getProfile(entry.userId) as? NetworkResult.Success)?.let { profile ->
                _state.update { it.copy(author = profile.data) }
            }
        }
    }

    fun sendReply() {
        val current = _state.value
        val entry = current.entry ?: return
        val user = sessionRepository.currentUser.value ?: return
        if (!current.canSend) return
        val text = current.replyText.trim()
        if (language.holds(text, ::sendReply)) return
        val sentLanguage = language.state.value.code
        language.sent()
        _state.update { it.copy(replyText = "", replyState = MoodReplyState.SENDING) }
        mentions.reset()
        viewModelScope.launch {
            try {
                val conversationId = when (val direct = conversationRepository.directConversationWith(entry.userId)) {
                    is DirectConversationResolution.Found -> direct.conversation.id
                    is DirectConversationResolution.Created -> direct.conversation.id
                    else -> null
                }
                // #13820 — la directe n'est connue que par le cache : son mode est relu avant que la bulle ne naisse.
                if (conversationId == null || !outOfThread.admit(conversationId).mayQueue) {
                    fail(text)
                    return@launch
                }
                messageRepository.sendOptimistic(
                    conversationId = conversationId,
                    content = text,
                    originalLanguage = sentLanguage,
                    sender = user,
                    storyReplyToId = entry.id,
                )
                workManager.enqueue(OutboxFlushWorker.buildRequest())
                _state.update { it.copy(replyState = MoodReplyState.SENT) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                fail(text)
            }
        }
    }

    private fun fail(text: String) = _state.update {
        it.copy(replyText = it.replyText.ifEmpty { text }, replyState = MoodReplyState.FAILED)
    }

    companion object {
        const val STATUS_ID_ARG = "statusId"
    }
}
