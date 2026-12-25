package me.meeshy.app.widget

import kotlinx.coroutines.flow.combine
import me.meeshy.sdk.lang.ReaderPrism
import android.content.Context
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
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import me.meeshy.app.startup.AppInitializer
import me.meeshy.app.widget.kit.WidgetReaderPrism
import me.meeshy.app.widget.kit.WidgetReaderPrismStore
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.sdk.translation.TranslationDisplaySettings

/**
 * Grave, à chaque compte et à chaque changement de langue, le prisme du lecteur que les widgets
 * relisent à froid ([WidgetReaderPrismStore]) et redemande leur repeinte quand elle change. Sans compte, la descente est vidée : un widget ne
 * traduit pour personne.
 */
class WidgetReaderPrismInitializer @Inject constructor(
    @ApplicationContext private val context: Context,
    private val session: SessionRepository,
    private val refresher: WidgetRefresher,
) : AppInitializer {
    override fun initialize() {
        val store = WidgetReaderPrismStore(context)
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            combine(session.currentUser, TranslationDisplaySettings.state, TranslationDisplaySettings.interfaceLanguage) { user, settings, _ ->
                user?.let { reader ->
                    WidgetReaderPrism(
                        account = ReaderPrism.displayed(reader, ContentKind.MESSAGE),
                        conversations = settings.conversations.keys.associateWith { ReaderPrism.displayed(reader, ContentKind.MESSAGE, it) },
                    )
                } ?: WidgetReaderPrism()
            }
                .distinctUntilChanged()
                .collect { prism -> if (store.save(prism)) refresher.request() }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface WidgetReaderPrismModule {
    @Binds
    @IntoSet
    fun widgetReaderPrismInitializer(impl: WidgetReaderPrismInitializer): AppInitializer
}
