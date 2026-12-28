package me.meeshy.sdk.conversation

import dagger.Lazy
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.chat.MessageWindowQuery
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.translation.TranslationDisplaySettings

/**
 * Les langues que les fenêtres de messages demandent pour leur lecteur (#26651), relues à chaque fois. UNE source : la
 * requête les porte ([MessageWindowLanguagesModule]), et la page reçue garde avec son validateur celles pour lesquelles
 * elle a été filtrée ([MessageCacheSource]).
 *
 * [Lazy] : la session lit elle-même le réseau, elle ne se résout qu'à la première fenêtre demandée.
 */
@Singleton
class MessageWindowLanguages internal constructor(
    private val reader: () -> StateFlow<MeeshyUser?>,
    private val interfaceLanguage: StateFlow<String?>,
) {
    @Inject
    constructor(session: Lazy<SessionRepository>) : this(
        reader = { session.get().currentUser },
        interfaceLanguage = TranslationDisplaySettings.interfaceLanguage,
    )

    fun current(): List<String> = messageWindowLanguages(reader().value, interfaceLanguage.value)

    /** Ce que la prochaine fenêtre demandera, tel que sa requête l'écrira ; `null` : aucune langue, la page les porte toutes. */
    fun asked(): String? = MessageWindowQuery.languagesAsked(current())

    /** [asked], suivi : le lecteur qui change de langue fait relire le fil qu'il regarde. */
    fun observeAsked(): Flow<String?> = combine(reader(), interfaceLanguage) { user, tongue ->
        MessageWindowQuery.languagesAsked(messageWindowLanguages(user, tongue))
    }.distinctUntilChanged()
}
