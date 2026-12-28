import Foundation
import MeeshySDK

/// Une page du fil (`GET /social/posts?scope=home`) telle que le fil la lit (#23301) : elle annonce `identity-ref-feed`, et ses
/// auteurs réduits à `{ id, identityVersion }` sont complétés depuis `KnownPeopleCache` avant toute conversion ou
/// écriture en cache. Une page qu'on ne sait pas compléter se relit entière.
///
/// La page est NOTÉE au registre des listings (#26655) : c'est d'elle que l'impression d'une carte du fil tire son
/// `feedRequestId`, sans quoi elle partait sans dire quelle page l'avait montrée.
struct FeedPageReader: Sendable {
    let api: APIClientProviding
    var identities: SurfaceIdentityHydrating = SurfaceIdentityHydrator.shared
    var listings: ListingContextProviding = ListingContextLedger.shared

    func page(cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPost]> {
        let home = SocialPostsRead(api: api)
        let served = try await identities.posts {
            try await home.page(.home, cursor: cursor, limit: limit)
        }
        return listings.listed(served, on: .feed)
    }
}
