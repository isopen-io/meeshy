package me.meeshy.sdk.e2ee.libsignal

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.flow.Flow
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffects

/**
 * Ce que le fil d'une conversation chiffrée de bout en bout demande à l'E2EE (#14591) : envoyer un TEXTE scellé pour
 * chaque appareil de la directe, et relire au coffre le clair des messages qu'il affiche. Les pièces, les lieux et les
 * groupes ne se chiffrent pas encore sur Android (comme sur iOS, ils restent refusés et l'interface le dit).
 */
public interface EndToEndThreadAccess {

    /**
     * Le texte part chiffré ; la bulle optimiste ne porte dans Room que le littéral `[Encrypted]`. Rend son `cid_`. [effects]
     * voyage sur la ligne d'outbox, pour qu'une redirection vers le tête-à-tête lisible garde l'effet du geste (#20182).
     * [origin], l'origine que le composeur déclare (`suggested` compris, D8 #22890), est scellée DANS le contenu, jamais à côté.
     */
    public suspend fun sendText(
        conversationId: String,
        peerUserId: String,
        text: String,
        language: String?,
        sender: MeeshyUser,
        replyToId: String?,
        effects: MessageEffects = MessageEffects(),
        origin: ContentOrigin? = null,
    ): String

    /**
     * Un texte né HORS du fil (le refus d'appel par message, #22297) : mis en file scellé comme [sendText], mais un pair
     * sans appareil chiffré ne le redirige PAS vers un fil lisible — la bulle reste en échec. Rend son `cid_` ; `null`
     * sans E2EE.
     */
    public suspend fun sendSealedOnly(
        conversationId: String,
        peerUserId: String,
        text: String,
        language: String?,
        sender: MeeshyUser,
    ): String? = null

    /**
     * Ce qui ne se scelle pas ici (un groupe, un correspondant inconnu) se garde sur l'appareil (#22297, iOS
     * `EndToEndOffThreadReply`) : le clair au coffre sous une bulle scellée en échec, sans file d'envoi. `false` : rien
     * n'a été gardé, et rien ne s'est écrit.
     */
    public suspend fun keepUnsent(conversationId: String, text: String, language: String?, sender: MeeshyUser): Boolean = false

    /**
     * Le fil projeté de [conversationId] : chaque message e2ee dont le coffre tient le clair À SA PLACE se rend lisible,
     * en mémoire (#14631) ; le clair d'un message supprimé, échu ou vu une fois quitte le coffre (#14633).
     */
    public fun overlay(conversationId: String, stream: Flow<CacheResult<List<LocalMessage>>>): Flow<CacheResult<List<LocalMessage>>>

    /**
     * « Supprimer pour moi » (#14655), purement local et irréversible : le clair de ces messages quitte le coffre, comme
     * le retrait pour moi d'iOS. Sans E2EE, rien à retirer.
     */
    public suspend fun forgetHiddenForMe(messageIds: Collection<String>) {}

    /**
     * Un geste du fil (#14618) : réagir, épingler, supprimer pour tous, écrire. Il part en signal chiffré, après son effet
     * local, et se termine même si l'écran se ferme ; `false` ⇒ il n'a pas eu lieu et rien n'en reste à l'écran.
     */
    public fun perform(conversationId: String, peerUserId: String, gesture: EndToEndGesture): Deferred<Boolean> = CompletableDeferred(false)

    public companion object {
        /** Aucun E2EE : rien ne part, rien ne se projette (témoins, et tout hôte qui ne l'a pas). */
        public val None: EndToEndThreadAccess = object : EndToEndThreadAccess {
            override suspend fun sendText(
                conversationId: String,
                peerUserId: String,
                text: String,
                language: String?,
                sender: MeeshyUser,
                replyToId: String?,
                effects: MessageEffects,
                origin: ContentOrigin?,
            ): String = throw IllegalStateException("end-to-end encryption unavailable")

            override fun overlay(
                conversationId: String,
                stream: Flow<CacheResult<List<LocalMessage>>>,
            ): Flow<CacheResult<List<LocalMessage>>> = stream
        }
    }
}
