package me.meeshy.app.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.conversation.BannedParticipantsReading
import me.meeshy.sdk.model.BannedParticipant
import me.meeshy.sdk.model.BannedParticipants
import me.meeshy.sdk.model.MemberRole
import me.meeshy.sdk.model.UnbanWithheldNotice
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.socket.MessageSocketManager

data class BannedMembersUiState(
    val banned: List<BannedParticipant> = emptyList(),
    /** La levée a été refusée ou n'a pas abouti : la ligne est revenue à sa place. */
    val liftFailed: Boolean = false,
    /** Le bannissement est levé, mais l'appartenance n'est pas rendue : le modérateur lit pourquoi. */
    val notice: UnbanWithheldNotice? = null,
)

/**
 * La section « Bannis » de la feuille des membres (#23697), port de `ConversationSettingsViewModel.loadBannedParticipants`
 * / `liftBan` (MeeshyUI). `GET …/participants` ne sert que les lignes vivantes : sans cette liste, un bannissement ne se
 * levait sur Android depuis aucun écran.
 *
 * Lue seulement par un modérateur et au-dessus (la passerelle refuse les autres) ; une lecture en panne garde la liste
 * à l'écran. La levée est optimiste : la ligne sort tout de suite, revient à sa place sur refus. Un bannissement ou une
 * levée vus en direct dans la conversation relisent la liste.
 */
@HiltViewModel
class ConversationBannedMembersViewModel @Inject constructor(
    private val reading: BannedParticipantsReading,
    private val messageSocketManager: MessageSocketManager,
) : ViewModel() {

    private val _state = MutableStateFlow(BannedMembersUiState())
    val state: StateFlow<BannedMembersUiState> = _state.asStateFlow()

    private var conversationId: String? = null
    private var mayRead = false
    private var bindings: List<Job> = emptyList()

    /** Idempotent pour la même conversation et le même droit ; un rang appris tard ouvre la liste une fois. */
    fun bind(conversationId: String, viewerRole: MemberRole) {
        val may = viewerRole.hasMinimumRole(MemberRole.MODERATOR)
        if (this.conversationId == conversationId && mayRead == may) return
        val sameConversation = this.conversationId == conversationId
        this.conversationId = conversationId
        mayRead = may
        bindings.forEach(Job::cancel)
        bindings = emptyList()
        if (!may) {
            _state.value = BannedMembersUiState()
            return
        }
        if (!sameConversation) _state.value = BannedMembersUiState()
        bindings = observeModeration(conversationId)
        reload()
    }

    fun reload() {
        val id = conversationId?.takeIf { mayRead } ?: return
        viewModelScope.launch {
            val result = reading.list(id)
            if (result is NetworkResult.Success && conversationId == id && mayRead) {
                _state.update { it.copy(banned = result.data) }
            }
        }
    }

    fun lift(row: BannedParticipant) {
        val id = conversationId ?: return
        if (!row.canLift) return
        val index = _state.value.banned.indexOfFirst { it.participantId == row.participantId }
        if (index < 0) return
        _state.update { it.copy(banned = BannedParticipants.without(it.banned, row.participantId), liftFailed = false) }
        viewModelScope.launch {
            when (val result = reading.lift(id, row.liftKey)) {
                is NetworkResult.Success -> {
                    _state.update { it.copy(notice = UnbanWithheldNotice.of(result.data)) }
                    reload()
                }
                is NetworkResult.Failure -> _state.update {
                    it.copy(banned = BannedParticipants.restored(it.banned, row, index), liftFailed = true)
                }
            }
        }
    }

    fun dismissNotice() = _state.update { it.copy(notice = null) }

    fun dismissLiftFailure() = _state.update { it.copy(liftFailed = false) }

    private fun observeModeration(conversationId: String): List<Job> = listOf(
        viewModelScope.launch {
            messageSocketManager.participantBanned.collect { event ->
                if (event.conversationId == conversationId) reload()
            }
        },
        viewModelScope.launch {
            messageSocketManager.participantUnbanned.collect { event ->
                if (event.conversationId == conversationId) reload()
            }
        },
    )
}
