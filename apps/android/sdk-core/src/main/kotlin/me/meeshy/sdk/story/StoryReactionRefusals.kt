package me.meeshy.sdk.story

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import javax.inject.Inject
import javax.inject.Singleton

/** Une réaction posée hors ligne que la file a dû abandonner : le serveur l'a refusée à son retour. */
data class StoryReactionRefusal(val storyId: String, val emoji: String, val refusal: StoryReactionDelivery.Refused)

/**
 * Le refus d'une réaction de story qui attendait en file (#26885) : le lecteur ouvert l'éteint et le dit, comme un refus reçu
 * au toucher. Sans lecteur ouvert, rien ne reste à éteindre : la story se relit telle que le serveur la sert.
 */
@Singleton
class StoryReactionRefusals @Inject constructor() {
    private val shared = MutableSharedFlow<StoryReactionRefusal>(extraBufferCapacity = BUFFER, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    val events: SharedFlow<StoryReactionRefusal> = shared.asSharedFlow()

    fun report(refusal: StoryReactionRefusal) {
        shared.tryEmit(refusal)
    }

    private companion object {
        const val BUFFER = 16
    }
}
