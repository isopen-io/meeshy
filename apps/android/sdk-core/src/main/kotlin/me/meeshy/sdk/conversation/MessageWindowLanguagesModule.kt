package me.meeshy.sdk.conversation

import dagger.Lazy
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.util.Locale
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.chat.MessageWindowQuery
import me.meeshy.sdk.net.HttpClientContributor
import me.meeshy.sdk.net.HttpPriority
import me.meeshy.sdk.net.MessageWindowInterceptor
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.translation.TranslationDisplaySettings

/**
 * Les langues que les fenêtres de messages demandent (#26651) : celles que le lecteur peut se voir proposer. Tant que son
 * identité n'est pas relue (démarrage à froid), aucune : la passerelle sert alors toutes les traductions, plutôt qu'une
 * page à laquelle manquerait sa langue principale.
 */
internal fun messageWindowLanguages(
    reader: MeeshyUser?,
    interfaceLanguage: String?,
    locale: Locale = Locale.getDefault(),
): List<String> =
    if (reader == null) emptyList() else MessageWindowQuery.readerLanguages(interfaceLanguage, ReaderPrism.resolve(reader, locale))

/** [Lazy] : la session lit elle-même le réseau, elle ne se résout qu'à la première fenêtre demandée. */
@Module
@InstallIn(SingletonComponent::class)
internal object MessageWindowLanguagesModule {

    @Provides
    @IntoSet
    fun providesMessageWindowContributor(session: Lazy<SessionRepository>): HttpClientContributor =
        HttpClientContributor.of("message-window", HttpPriority.MESSAGE_WINDOW) { builder ->
            builder.addInterceptor(
                MessageWindowInterceptor {
                    messageWindowLanguages(session.get().currentUser.value, TranslationDisplaySettings.interfaceLanguage.value)
                },
            )
        }
}
