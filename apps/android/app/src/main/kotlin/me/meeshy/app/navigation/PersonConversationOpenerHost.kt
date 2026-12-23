package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import me.meeshy.app.startup.AppLocalsProvider
import me.meeshy.sdk.conversation.DirectConversationOpener
import me.meeshy.sdk.conversation.DirectOpenResult
import me.meeshy.ui.component.feedback.LocalPersonConversationOpener
import me.meeshy.ui.component.feedback.PersonConversationOpener

/**
 * « > » d'un toast d'envoi (#26116) : ferme la fiche ouverte, trouve ou crée la conversation directe, puis l'ouvre par le
 * point d'entrée unique [ConversationOpenerHost]. Vit hors de tout écran : celui d'où l'envoi est parti a pu se fermer.
 */
@Singleton
class PersonConversationOpenerHost internal constructor(
    private val directs: DirectConversationOpener,
    private val conversations: ConversationOpenerHost,
    private val profile: ProfileSheetHostState,
    private val scope: CoroutineScope,
) : PersonConversationOpener {
    @Inject
    constructor(directs: DirectConversationOpener, conversations: ConversationOpenerHost, profile: ProfileSheetHostState) :
        this(directs, conversations, profile, CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate))

    override fun open(userId: String) {
        profile.dismiss()
        scope.launch {
            when (val result = directs.openOrCreate(userId)) {
                is DirectOpenResult.Opened -> conversations.open(result.conversationId, isKnown = !result.created)
                DirectOpenResult.Queued, DirectOpenResult.Failed -> conversations.reportOpenFailure()
            }
        }
    }
}

class PersonConversationOpenerLocalsProvider @Inject constructor(
    private val opener: PersonConversationOpenerHost,
) : AppLocalsProvider {
    @Composable
    override fun Provide(content: @Composable () -> Unit) {
        CompositionLocalProvider(LocalPersonConversationOpener provides opener, content = content)
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class PersonConversationOpenerLocalsModule {
    @Binds
    @IntoSet
    abstract fun bindPersonConversationOpenerLocalsProvider(provider: PersonConversationOpenerLocalsProvider): AppLocalsProvider
}
