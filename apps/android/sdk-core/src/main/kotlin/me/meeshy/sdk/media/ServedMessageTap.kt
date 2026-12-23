package me.meeshy.sdk.media

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import me.meeshy.sdk.model.ApiMessage

/**
 * Les messages SERVIS, quel que soit leur chemin (socket, REST, synchro) : la porte unique d'écriture en Room
 * (`MessageIngestPipeline`) y dépose chaque message qu'elle fusionne. L'enregistrement automatique des médias reçus y
 * lit ce que le seul socket ne lui disait pas (#25143). Un message vu trois fois est déposé trois fois : c'est au
 * consommateur de dédoublonner, ce que fait le registre des pièces tentées.
 */
public object ServedMessageTap {
    private val flow = MutableSharedFlow<ApiMessage>(extraBufferCapacity = CAPACITY, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    public val served: SharedFlow<ApiMessage> = flow.asSharedFlow()

    public fun offer(messages: List<ApiMessage>) {
        messages.forEach { message -> if (message.attachments.isNotEmpty()) flow.tryEmit(message) }
    }

    private const val CAPACITY = 256
}
