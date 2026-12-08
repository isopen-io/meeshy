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

public enum GifsEndpoint: MeeshyEndpoint, Sendable {
    case search
    case trending

    public var path: String {
        switch self {
        case .search: return "/api/v1/gifs/search"
        case .trending: return "/api/v1/gifs/trending"
        }
    }
}
