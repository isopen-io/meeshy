package me.meeshy.sdk.suggestedreplies

import android.content.Context
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.translation.device.PlayServicesPresence
import javax.inject.Singleton

/**
 * Le moteur des réponses suggérées : Gemini Nano sur l'appareil quand ML Kit peut y répondre, dans les langues mesurées
 * seulement ([GEMINI_NANO_SUGGESTED_REPLY_LANGUAGES]), sinon aucun.
 */
@Module
@InstallIn(SingletonComponent::class)
object SuggestedReplyEngineModule {

    @Provides @Singleton
    fun engine(@ApplicationContext context: Context): SuggestedReplyEngine =
        if (PlayServicesPresence.isInstalled(context)) {
            LocalModelSuggestedReplyEngine(
                engineName = "gemini-nano",
                languages = GEMINI_NANO_SUGGESTED_REPLY_LANGUAGES,
                openSession = { GeminiNanoPromptSession() },
            )
        } else {
            UnavailableSuggestedReplyEngine
        }
}
