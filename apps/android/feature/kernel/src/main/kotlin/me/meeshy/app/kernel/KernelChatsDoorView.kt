package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import me.meeshy.core.kernel.kept.KernelChatsAnswer
import me.meeshy.core.kernel.kept.KernelChatsConversation
import me.meeshy.core.kernel.kept.KernelChatsHeld
import me.meeshy.core.kernel.kept.KernelChatsSource
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyNote
import me.meeshy.ui.component.kit.MeeshyNoteKind
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing

/**
 * « Voir dans la conversation », sous un message gardé (#26055, miroir de `KernelOpenConversationButton` d'iOS). Message
 * fermé ou app quittée, la réponse attendue n'emmène plus personne dans les Chats. Le message disparu une fois dit, le
 * bouton n'offre plus que la conversation.
 */
@Composable
internal fun KernelOpenConversationButton(origin: KernelKeptOrigin, actions: KernelKeptActions) {
    var isAsking by remember(origin) { mutableStateOf(false) }
    var answer by remember(origin) { mutableStateOf<KernelChatsAnswer?>(null) }
    val open by rememberUpdatedState(actions.openConversation)
    val isMessageGone = answer == KernelChatsAnswer.MESSAGE_GONE
    WhileOffScreen(onStopped = { isAsking = false })
    if (isAsking) {
        LaunchedEffect(origin) {
            val answered = actions.chats(origin)
            if (!isAsking) return@LaunchedEffect
            isAsking = false
            answer = answered
            if (answered == KernelChatsAnswer.REACHABLE) open(origin)
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        MeeshyButton(
            title = stringResource(if (isMessageGone) R.string.kernel_kept_open_conversation_only else R.string.kernel_kept_openConversation),
            onClick = {
                if (isMessageGone) return@MeeshyButton open(origin)
                answer = null
                isAsking = true
            },
            icon = MeeshyIcons.ChatBubbleOutline,
            kind = MeeshyButtonKind.Outline,
            isPending = isAsking,
        )
        answer?.let(::refusalOf)?.let { MeeshyNote(stringResource(it), kind = MeeshyNoteKind.Warn) }
    }
}

private fun refusalOf(answer: KernelChatsAnswer): Int? = when (answer) {
    KernelChatsAnswer.REACHABLE -> null
    KernelChatsAnswer.MESSAGE_GONE -> R.string.kernel_kept_messageGone
    KernelChatsAnswer.GONE -> R.string.kernel_kept_conversationGone
    KernelChatsAnswer.UNREACHABLE -> R.string.kernel_kept_conversationUnreachable
}

/** Ce que le cache et le serveur disent d'une conversation gardée, sans rien écrire. */
class KernelChatsReader @Inject constructor(
    private val conversations: ConversationRepository,
    private val messages: MessageApi,
) : KernelChatsSource {
    override suspend fun isKnown(conversationId: String): Boolean =
        conversations.cachedById(conversationId)?.let { it.isActive != false } ?: false

    override suspend fun ask(conversationId: String): KernelChatsConversation =
        when (val read = conversations.fact(conversationId, ConversationFact.IS_ACTIVE)) {
            is NetworkResult.Success -> KernelChatsConversation.served(read.data.isActive)
            is NetworkResult.Failure -> read.refusal
        }

    /** Un message retiré manque à la page qui l'entoure ; la page d'une conversation qui n'est plus à nous est refusée. */
    override suspend fun holds(origin: KernelKeptOrigin): KernelChatsHeld =
        when (val around = apiCall { messages.listAround(origin.conversationId, origin.messageId, AROUND) }) {
            is NetworkResult.Success -> if (around.data.any { it.id == origin.messageId }) KernelChatsHeld.HELD else KernelChatsHeld.MISSING
            is NetworkResult.Failure ->
                if (around.refusal == KernelChatsConversation.GONE) KernelChatsHeld.CONVERSATION_GONE else KernelChatsHeld.UNKNOWN
        }

    private val NetworkResult.Failure.refusal: KernelChatsConversation
        get() = KernelChatsConversation.refused(error.httpStatus, error.code)

    internal companion object {
        const val AROUND = 5
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelChatsModule {
    @Binds
    fun bindSource(impl: KernelChatsReader): KernelChatsSource
}
