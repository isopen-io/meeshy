import SwiftUI
import MeeshySDK

/// Le contour d'une personne qu'une surface ne connaît que par son identifiant (#23243, #23237).
///
/// Cache-first : le contour se lit tout de suite dans `KnownPeopleCache` (celui que la charge a servi l'emporte),
/// sans spinner ni attente. Une personne que le cache n'a jamais vue se demande en tâche de fond, regroupée avec
/// les autres surfaces qui apparaissent en même temps (`PersonIdentityResolving.resolveUnknown`) ; quand elle
/// arrive, SEUL ce qui est enveloppé se repeint, ni la carte ni la rangée qui le portent. Le contenu relit le
/// cache à chaque repeinte : un nom ou un avatar complété par le cache s'y lit avec `KnownPeopleCache.person(for:)`.
public struct MeeshyKnownIdentity<Content: View>: View {
    private let userId: String?
    private let served: ServedProfileDecorItem?
    private let cache: KnownPeopleCache
    private let resolver: (any PersonIdentityResolving)?
    private let content: (ServedProfileDecorItem?) -> Content
    @State private var revision = 0

    public init(_ userId: String?, served: ServedProfileDecorItem? = nil,
                cache: KnownPeopleCache = .shared,
                resolver: (any PersonIdentityResolving)? = IdentityRefResolver.shared,
                @ViewBuilder content: @escaping (_ ring: ServedProfileDecorItem?) -> Content) {
        self.userId = userId
        self.served = served
        self.cache = cache
        self.resolver = resolver
        self.content = content
    }

    public var body: some View {
        let _ = revision
        content(Self.ring(for: userId, served: served, in: cache))
            .task(id: userId) {
                guard served == nil, let resolver, let userId, !userId.isEmpty else { return }
                guard await resolver.resolveUnknown([userId]) else { return }
                revision &+= 1
            }
    }

    /// Le contour à dessiner : celui servi, sinon celui que le client connaît ; aucun sans identifiant.
    public static func ring(for userId: String?, served: ServedProfileDecorItem?,
                            in cache: KnownPeopleCache = .shared) -> ServedProfileDecorItem? {
        guard let userId, !userId.isEmpty else { return served }
        return cache.ring(for: userId, served: served)
    }
}
