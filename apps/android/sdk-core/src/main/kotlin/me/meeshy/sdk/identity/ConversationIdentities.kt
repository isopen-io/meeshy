package me.meeshy.sdk.identity

import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.hydratingIdentities
import me.meeshy.sdk.model.identityRefs
import me.meeshy.sdk.model.servedIdentities
import me.meeshy.sdk.net.api.IdentityRefConversationListApi

/**
 * Ce que la liste des conversations fait des personnes qu'elle reçoit (#23241, #23275).
 *
 * [hydrate] apprend au cache de personnes ce que la page sert entier, résout ce qu'elle sert réduit, et rend la page
 * complétée — ou `null` quand une personne réduite ne se complète pas (route d'identités en échec, budget épuisé ou
 * indisponible, personne absente). L'appelant relit alors la page SANS `identity-ref` (#23296) : une réponse réduite
 * n'écrit jamais un nom ou un avatar vide en cache.
 *
 * [listApi] est la lecture étiquetée `identity-ref` ; `null` : l'annonce est coupée et la liste se lit entière.
 */
interface ConversationIdentities {
    val listApi: IdentityRefConversationListApi?

    suspend fun hydrate(conversations: List<ApiConversation>): List<ApiConversation>?

    object None : ConversationIdentities {
        override val listApi: IdentityRefConversationListApi? = null
        override suspend fun hydrate(conversations: List<ApiConversation>): List<ApiConversation> = conversations
    }
}

class KnownPeopleConversationIdentities(
    private val store: KnownPeopleStore,
    private val resolver: IdentityRefResolver,
    private val taggedListApi: IdentityRefConversationListApi?,
    private val announce: () -> Boolean,
) : ConversationIdentities {

    override val listApi: IdentityRefConversationListApi?
        get() = taggedListApi.takeIf { announce() }

    override suspend fun hydrate(conversations: List<ApiConversation>): List<ApiConversation>? {
        store.remember(conversations.flatMap { it.servedIdentities })
        val refs = conversations.flatMap { it.identityRefs }
        if (refs.isEmpty()) return conversations
        resolver.resolveAll(refs)
        val completed = conversations.map { row -> row.hydratingIdentities(store::person) }
        return completed.takeIf { rows -> rows.all { it.identityRefs.isEmpty() } }
    }
}
