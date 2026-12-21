// GÉNÉRÉ — ne pas éditer à la main.
//
// Source : services/gateway/route-manifest.json, via la MÊME dérivation que le
// catalogue TypeScript (packages/shared/api/build-catalog.ts). Régénérer après
// tout changement de route :
//
//   cd packages/shared && npm run ios-endpoints:generate
//
// Les politiques d'authentification et de réessai ne sont PAS ici : ce sont des
// décisions client, écrites à la main en redéfinition de `MeeshyEndpoint`.

import Foundation

public enum StickersEndpoint: MeeshyEndpoint, Sendable {
    case byId(id: String)
    case fileByToken(token: String)
    case legacyIdentities
    case resolve
    case root

    public var path: String {
        switch self {
        case .byId(let id): return "/api/v1/stickers/\(id)"
        case .fileByToken(let token): return "/api/v1/stickers/file/\(token)"
        case .legacyIdentities: return "/api/v1/stickers/legacy-identities"
        case .resolve: return "/api/v1/stickers/resolve"
        case .root: return "/api/v1/stickers"
        }
    }
}
