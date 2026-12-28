package me.meeshy.sdk.conversation

import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.model.ConversationFacts
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.net.apiCall

/**
 * **Un seul fait d'une conversation, sans charger ses cent participants ni leur présence (#26658)**, même règle que
 * `ConversationService.facts(_:of:)` iOS. La fiche entière n'est relue que lorsque la passerelle n'a pas répondu à la
 * question : elle refuse le nom du champ (400), ou sa réponse l'omet. Tout autre échec est la réponse : une conversation
 * introuvable, une panne ou une coupure ne se redemandent pas en entier.
 */
internal suspend fun ConversationApi.readFact(id: String, fact: ConversationFact): NetworkResult<ConversationFacts> {
    val narrow = apiCall { facts(id, field = fact.wireName) }
    val isAnswered = when (narrow) {
        is NetworkResult.Success -> fact in narrow.data.served
        is NetworkResult.Failure -> narrow.error.httpStatus != HTTP_BAD_REQUEST
    }
    return if (isAnswered) narrow else apiCall { getById(id) }.map { ConversationFacts(it) }
}

private const val HTTP_BAD_REQUEST: Int = 400
