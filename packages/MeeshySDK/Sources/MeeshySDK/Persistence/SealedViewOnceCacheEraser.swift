import Foundation

/// Une vue unique que la page REST dit finie (`consumedByMe`, `purged`) vient d'être scellée dans la base : ses
/// copies du cache de fil et du cache de traductions de 24 h partent dans le même mouvement — sans cela, le REST
/// scellait la ligne canonique et laissait le clair au cache (#20948).
enum SealedViewOnceCacheEraser {
    static func forget(in apiMessages: [APIMessage]) async {
        for api in apiMessages where api.sealsViewOnce {
            await CacheCoordinator.shared.eraseMessageContent(
                .openedViewOnce(at: Date()), messageId: api.id, conversationId: api.conversationId
            )
        }
    }
}
