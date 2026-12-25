package me.meeshy.app.startup

import android.content.Context
import android.os.Process
import android.os.SystemClock
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import me.meeshy.sdk.media.OutgoingMediaBootSweep
import me.meeshy.sdk.media.scene.SceneExportFiles
import timber.log.Timber

/** Au lancement, les rendus de scènes d'un processus mort quittent le cache : plus personne ne les lit. */
class SceneExportSweepInitializer @Inject constructor(
    @ApplicationContext private val context: Context,
) : AppInitializer {
    override fun initialize() {
        val startedAt = OutgoingMediaBootSweep.processStartedAt(
            wallNowMillis = System.currentTimeMillis(),
            uptimeNowMillis = SystemClock.uptimeMillis(),
            processStartUptimeMillis = Process.getStartUptimeMillis(),
        )
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            runCatching { SceneExportFiles.sweepOrphans(context.cacheDir, startedAt) }
                .onFailure { Timber.w(it, "Scene export sweep failed") }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface SceneExportSweepModule {
    @Binds
    @IntoSet
    fun sceneExportSweepInitializer(impl: SceneExportSweepInitializer): AppInitializer
}
