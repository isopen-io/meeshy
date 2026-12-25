package me.meeshy.app.chat.capture

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import me.meeshy.app.chat.ChatController
import me.meeshy.app.chat.ChatControllerHost
import me.meeshy.sdk.model.analytics.capture.CaptureSight
import me.meeshy.sdk.model.analytics.capture.ContentCaptureVisibility
import me.meeshy.sdk.session.SessionRepository

/** Les affichages du fil qui montrent des messages ; le Résumé n'en montre aucun. */
enum class ThreadSurface { LIST, RIVER }

/** Ce que la conversation ouverte montre, tenu à jour par ses affichages et lu à l'instant d'une capture (#26335). */
class ThreadCaptureController @Inject constructor(
    private val reporter: ThreadCaptureReporter,
    private val sessionRepository: SessionRepository,
) : ChatController, ThreadCaptureSource {

    private var host: ChatControllerHost? = null
    private val onScreen = ConcurrentHashMap<ThreadSurface, Set<String>>()

    override fun attach(host: ChatControllerHost) {
        this.host = host
        reporter.register(this)
    }

    /** Les messages que [surface] montre en ce moment ; vide quand elle est couverte ou quittée. */
    fun noteOnScreen(surface: ThreadSurface, messageIds: List<String>) {
        onScreen[surface] = messageIds.toSet()
    }

    override fun sight(): CaptureSight {
        val host = host ?: return CaptureSight.NONE
        val shown = onScreen.values.flatten().toSet()
        if (shown.isEmpty()) return CaptureSight.NONE
        val visible = host.messages.value.map { it.message }.filter { it.id in shown }
        return ContentCaptureVisibility.sight(host.conversationId, visible, sessionRepository.currentUser.value?.id)
    }

    override fun detach() {
        reporter.unregister(this)
        onScreen.clear()
        host = null
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class ThreadCaptureControllerModule {

    @Binds
    @IntoSet
    abstract fun controller(impl: ThreadCaptureController): ChatController
}
