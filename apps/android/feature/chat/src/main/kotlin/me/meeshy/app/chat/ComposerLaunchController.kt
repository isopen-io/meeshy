package me.meeshy.app.chat

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.sdk.conversation.PendingComposerLaunchStore
import me.meeshy.sdk.model.composer.ComposerLaunch

/**
 * L'ouverture du composeur demandée par la surface qui a ouvert ce fil (#22022) : la caméra d'une ligne d'ami lance
 * l'appareil photo, son appui long la feuille des pièces jointes. Le fil la prend quand son composeur se dessine, pas
 * à l'attache : un fil de la même conversation resté dans la pile ne la vole pas à celui qui s'ouvre.
 */
class ComposerLaunchController @Inject constructor(
    private val store: PendingComposerLaunchStore,
) : ChatController {

    private var conversationId: String = ""

    override fun attach(host: ChatControllerHost) {
        conversationId = host.conversationId
    }

    /** Ce que le composeur doit lancer, une fois ; `null` sans demande pour ce fil. */
    fun take(): ComposerLaunch? = conversationId.takeIf { it.isNotBlank() }?.let(store::take)
}

@Module
@InstallIn(SingletonComponent::class)
abstract class ComposerLaunchControllerModule {

    @Binds
    @IntoSet
    abstract fun controller(impl: ComposerLaunchController): ChatController
}
