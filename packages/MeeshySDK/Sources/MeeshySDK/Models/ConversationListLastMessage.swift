import Foundation

/// Les règles de la liste de conversations sur son groupe « dernier message »
/// (#7548) — pures, pour que le moteur de synchro, le ViewModel et leurs
/// témoins appliquent LA MÊME décision au lieu d'en réécrire une chacun.
public enum ConversationListLastMessage {

    /// Applique `facet` à la ligne `conversationId`, sous la garde d'ordre
    /// (`MeeshyConversation.admitsLastMessage`). Rend `nil` quand la ligne est
    /// absente ou que l'événement est plus ancien que l'aperçu en place.
    ///
    /// Un message NOUVEAU remonte la ligne en tête : il est, par la garde, le
    /// plus récent. Le MÊME message la laisse où elle est — il ne fait que
    /// compléter le groupe, et remonter une ligne sans nouveau message la
    /// placerait au-dessus de lignes plus récentes qu'elle.
    public static func applying(
        _ facet: LastMessageFacet,
        conversationId: String,
        aliases: [String] = [],
        to conversations: [MeeshyConversation]
    ) -> [MeeshyConversation]? {
        guard let index = conversations.firstIndex(where: { $0.id == conversationId }),
              conversations[index].admitsLastMessage(id: facet.id, at: facet.at, aliases: aliases)
        else { return nil }
        let isSameMessage = facet.id != nil && facet.id == conversations[index].lastMessageId
        var updated = conversations
        updated[index].applyLastMessage(facet)
        guard !isSameMessage else { return updated }
        let row = updated.remove(at: index)
        updated.insert(row, at: 0)
        return updated
    }

    /// Le dernier message de la ligne vient de disparaître : la ligne revient
    /// au message PRÉCÉDENT (décision porteur, #7548) quand l'appareil le
    /// connaît. Le groupe s'écrit en bloc : vignette, « Vue unique », expiration
    /// et traductions décrivaient encore le message disparu.
    ///
    /// - Parameter previous: le message précédent, `nil` s'il n'est pas en
    ///   cache. La ligne se vide alors, sans changer de rang : un aperçu vide
    ///   vaut mieux que le texte d'un message supprimé, et le
    ///   `conversation:updated` recalculé par la passerelle apporte le précédent.
    /// - Parameter rankBeforeSend: la place de la ligne avant l'envoi retiré,
    ///   `nil` pour un message que le serveur a eu. Une ligne vidée la reprend.
    ///
    /// Rend `nil` quand la ligne ne décrit plus le message disparu — ce
    /// `conversation:updated`, ou un message plus récent, est passé entre-temps
    /// et fait autorité.
    public static func revertingDeletion(
        of deletedMessageId: String,
        conversationId: String,
        previous: LastMessageFacet?,
        rankBeforeSend: Date? = nil,
        in conversations: [MeeshyConversation]
    ) -> [MeeshyConversation]? {
        guard let index = conversations.firstIndex(where: { $0.id == conversationId }),
              conversations[index].lastMessageId == deletedMessageId
        else { return nil }
        var updated = conversations
        guard let previous, previous.id != nil, previous.id != deletedMessageId else {
            updated[index].clearLastMessage()
            guard let rankBeforeSend else { return updated }
            updated[index].lastMessageAt = rankBeforeSend
            return sortedNewestFirst(updated)
        }
        updated[index].applyLastMessage(previous)
        return sortedNewestFirst(updated)
    }

    /// **Un seul écrivain du groupe « dernier message »** : le moteur de synchro.
    ///
    /// Le ViewModel de liste persiste SON instantané (épinglage, sourdine,
    /// lignes ajoutées ou retirées), mais cet instantané porte des groupes
    /// DÉPOUILLÉS — `LastMessageFacet.bumped`, fusions locales de
    /// `conversation:updated` sans pièces jointes. Les graver par-dessus
    /// l'état complet que le moteur venait d'écrire effaçait l'icône et les
    /// effets de la ligne, durablement puisque le cache survit au redémarrage.
    ///
    /// Chaque ligne déjà connue du cache garde donc le groupe que le cache
    /// porte ; une ligne que le cache ne connaît pas encore garde le sien.
    /// L'ordre reste celui du cache : `lastMessageAt` décroissant.
    ///
    /// Même règle pour l'ACTIVITÉ de la ligne — dernière réaction, appel en
    /// cours (#7615, #7616) : le moteur l'écrit depuis `conversation:updated`,
    /// le ViewModel n'en tient qu'une copie antérieure. La graver par-dessus
    /// effaçait l'appel et la réaction du cache, donc de l'écran au
    /// rechargement suivant et après un démarrage à froid.
    ///
    /// Et même règle pour l'ENSEMBLE des lignes (#18933) : le ViewModel
    /// RETIRE, le moteur AJOUTE. L'instantané est pris à la planification et
    /// écrit après l'anti-rebond ; une ligne que le moteur a ajoutée entre-temps
    /// (une conversation née pendant l'absence, réhydratée par `/sync`) n'y est
    /// pas, et la fusion par l'instantané l'effaçait du cache. Une ligne du
    /// cache absente de l'instantané reste donc, sauf si elle est dans
    /// `retired` — les lignes que la liste a elle-même retirées, qui ne
    /// reviennent pas non plus par un instantané plus ancien que leur retrait.
    public static func persisting(
        _ viewState: [MeeshyConversation],
        over persisted: [MeeshyConversation],
        retiring retired: Set<String> = []
    ) -> [MeeshyConversation] {
        let owned = Dictionary(persisted.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let shown = Set(viewState.map(\.id))
        let merged = viewState.filter { !retired.contains($0.id) }.map { row -> MeeshyConversation in
            guard let engineRow = owned[row.id] else { return row }
            var copy = row
            copy.applyLastMessage(LastMessageFacet(conversation: engineRow))
            copy.lastReaction = engineRow.lastReaction
            copy.lastReactionTargetsReader = engineRow.lastReactionTargetsReader
            copy.activeCall = engineRow.activeCall
            copy.listRankAt = engineRow.listRankAt
            return copy
        }
        let addedByTheEngine = persisted.filter { !shown.contains($0.id) && !retired.contains($0.id) }
        return sortedNewestFirst(merged + addedByTheEngine)
    }

    /// Tri STABLE par rang (`listActivityAt`, #9026) décroissant : `sorted(by:)`
    /// ne l'est pas, et brasserait des lignes qui partagent un horodatage.
    static func sortedNewestFirst(_ conversations: [MeeshyConversation]) -> [MeeshyConversation] {
        conversations.enumerated()
            .sorted { lhs, rhs in
                lhs.element.listActivityAt != rhs.element.listActivityAt
                    ? lhs.element.listActivityAt > rhs.element.listActivityAt
                    : lhs.offset < rhs.offset
            }
            .map(\.element)
    }
}
