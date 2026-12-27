package me.meeshy.app.chat

import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import me.meeshy.core.kernel.scenes.SceneKind
import me.meeshy.core.kernel.scenes.SceneMedia
import me.meeshy.core.kernel.scenes.ScenePhase
import me.meeshy.core.kernel.scenes.SceneSection
import me.meeshy.core.kernel.scenes.SceneSections
import me.meeshy.core.kernel.scenes.SceneSource
import me.meeshy.core.kernel.scenes.SceneSourceState
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.mediahub.ConversationMediaKind

/** Ce que les puces Scènes, Stories, Réels et Publications montrent (#24446, iOS `SceneSourceView`). */
@Stable
internal class ComposerScenesState(private val source: SceneSource, private val typed: () -> String) {
    private var served by mutableStateOf(source.state.value)
    private val sections by derivedStateOf { SceneSections.of(served.phase.items) }

    /** Ce serveur connaît mes publications ; sinon leurs puces n'existent pas (#22603). */
    val isServed: Boolean get() = served.isServed
    val phase: ScenePhase get() = served.phase
    val hasMore: Boolean get() = served.hasMore
    val query: String get() = typed().trim()

    /** La passerelle a répondu à ce qui est écrit : l'absence de résultat peut se dire. */
    val concluded: Boolean get() = served.servedQuery == query
    val shown: List<SceneSection> by derivedStateOf { SceneSections.shown(sections, served.servedQuery, typed()) }

    /** Le champ n'existe que s'il peut trouver quelque chose : une publication servie avec son texte. */
    val servesSearch: Boolean by derivedStateOf { query.isNotEmpty() || sections.any { it.excerpt != null } }

    suspend fun follow() {
        source.state.collect { next: SceneSourceState -> served = next }
    }

    suspend fun show(filter: ComposerFilesFilter) {
        val needle = query
        if (needle.isNotEmpty()) delay(TYPING_PAUSE_MILLIS)
        source.show(SceneKind.entries.filter { it.wire in filter.scenes }, needle)
    }

    suspend fun reload() = source.reload()

    suspend fun loadMore() = source.loadMore()

    private companion object {
        const val TYPING_PAUSE_MILLIS = 300L
    }
}

/** Le média d'une de mes publications comme fichier à joindre : il n'est passé par aucune conversation. */
internal fun SceneMedia.asShareableFile(): ShareableFile = ShareableFile(
    attachmentId = id,
    conversationId = "",
    senderId = null,
    senderName = null,
    name = originalName?.takeIf(String::isNotBlank) ?: fileUrl.substringBefore('?').substringAfterLast('/'),
    mimeType = mimeType,
    fileUrl = fileUrl,
    fileSize = fileSize ?: 0L,
    kind = ConversationMediaKind.ofMime(mimeType),
    passedAtMillis = isoToEpochMillisOrNull(origin.createdAt) ?: 0L,
    thumbnailUrl = thumbnailUrl,
)
