package me.meeshy.sdk.sync

import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.friend.canonicalOrLegacy
import me.meeshy.sdk.model.ReceiptWriteRequest
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.net.api.ConversationChatRestApi
import me.meeshy.sdk.net.apiCall

/**
 * L'accusé de RÉCEPTION d'une conversation (la double coche de l'expéditeur), par la collection unique des accusés
 * `POST /conversations/:id/receipts`. Une passerelle qui ne la sert pas encore est servie par l'adresse historique
 * `mark-as-received`, et par elle seule : tout autre refus se rend tel quel (#26650).
 */
@Singleton
public class DeliveryReceiptSender @Inject constructor(
    private val receipts: ConversationChatRestApi,
    private val legacy: ConversationApi,
) {
    public suspend fun acknowledge(conversationId: String): NetworkResult<Unit> = canonicalOrLegacy(
        canonical = {
            apiCall { receipts.writeReceipt(conversationId, ReceiptWriteRequest(ReceiptWriteRequest.RECEIVED)) }.map { }
        },
        legacy = { apiCall { legacy.markReceived(conversationId) }.map { } },
    )
}
