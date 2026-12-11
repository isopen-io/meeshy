// GÉNÉRÉ — ne pas éditer à la main.
//
// Source : services/gateway/route-manifest.json, via la MÊME dérivation que le
// catalogue TypeScript (packages/shared/api/build-catalog.ts). Régénérer après
// tout changement de route :
//
//   cd packages/shared && npm run android-endpoints:generate
//
// Les chemins sont relatifs au préfixe d'API (/api/v1/) ; les emplacements {nom}
// sont résolus par @Path. Les routes hors /api/v1 gardent leur chemin complet.

package me.meeshy.sdk.net.routes

public object ApiRoutesStickers {
    public const val BY_ID: String = "stickers/{id}"
    public const val FILE_BY_TOKEN: String = "stickers/file/{token}"
    public const val LEGACY_IDENTITIES: String = "stickers/legacy-identities"
    public const val RESOLVE: String = "stickers/resolve"
    public const val ROOT: String = "stickers"
}
