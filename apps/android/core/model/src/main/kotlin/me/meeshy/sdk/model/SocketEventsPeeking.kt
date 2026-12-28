package me.meeshy.sdk.model

import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.presence.PeekingChange
import me.meeshy.sdk.model.presence.PeekingEvent
import me.meeshy.sdk.model.presence.PeekingSnapshot
import me.meeshy.sdk.model.presence.ViewingEvent
import me.meeshy.sdk.model.socket.SocketEventNames

/**
 * Famille `peeking:*` reçue, et ce que `viewing:*` en dit : décodage tolérant vers le [PeekingEvent] du registre 👀.
 * Un nom hors de ces familles ou une charge illisible rend `null` : rien n'est fabriqué.
 */
public object SocketEventsPeeking {

    private val lenient = Json { ignoreUnknownKeys = true }

    public fun decode(event: String, rawJson: String, json: Json = lenient): PeekingEvent? = runCatching {
        when (event) {
            SocketEventNames.PEEKING_START -> PeekingEvent.Started(json.decodeFromString<PeekingChange>(rawJson))
            SocketEventNames.PEEKING_STOP -> PeekingEvent.Stopped(json.decodeFromString<PeekingChange>(rawJson))
            SocketEventNames.PEEKING_SNAPSHOT -> PeekingEvent.Snapshot(json.decodeFromString<PeekingSnapshot>(rawJson))
            else -> SocketEventsViewing.decode(event, rawJson, json)?.let(::opening)
        }
    }.getOrNull()

    private fun opening(event: ViewingEvent): PeekingEvent? = when (event) {
        is ViewingEvent.Arrived -> PeekingEvent.Opened(event.change.conversationId, setOf(event.change.userId))
        is ViewingEvent.Snapshot -> PeekingEvent.OpenedSnapshot(event.snapshot.conversationId, event.snapshot.userIds.toSet())
        is ViewingEvent.Left -> PeekingEvent.Closed(event.change.conversationId, event.change.userId)
        is ViewingEvent.Active, ViewingEvent.SessionStarted -> null
    }
}
