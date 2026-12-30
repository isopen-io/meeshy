package me.meeshy.app.startup

import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import dagger.Binds
import dagger.Lazy
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.sdk.conversation.AppForegroundSignal
import me.meeshy.sdk.post.ReaderEvents

/**
 * Publie l'entrée et la sortie du premier plan du processus sur [AppForegroundSignal], et vide à la mise en arrière-plan le lot des
 * événements de lecture, qui ne vit qu'en mémoire ([ReaderEvents], #26654).
 */
class AppForegroundInitializer @Inject constructor(
    private val signal: AppForegroundSignal,
    private val readerEvents: Lazy<ReaderEvents>,
) : AppInitializer {
    override fun initialize() {
        ProcessLifecycleOwner.get().lifecycle.addObserver(
            object : DefaultLifecycleObserver {
                override fun onStart(owner: LifecycleOwner) = signal.notifyEntered()

                override fun onStop(owner: LifecycleOwner) {
                    signal.notifyLeft()
                    readerEvents.get().flush()
                }
            },
        )
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface AppForegroundModule {
    @Binds
    @IntoSet
    fun foregroundInitializer(impl: AppForegroundInitializer): AppInitializer
}
