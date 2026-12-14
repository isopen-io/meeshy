import Foundation

/// **Ce que rend un magasin de stickers quand il ne peut pas servir (#23147).** L'hôte qui orchestre la cascade
/// (cache, téléchargement, repli sur le texte de remplacement et « Sticker indisponible ») choisit son repli
/// d'après elle.
public enum StickerStoreError: Error, Equatable, Sendable {
    /// Les octets reçus, ou la variante qui les nomme, ne tiennent pas ce que l'empreinte engage : refusés, et
    /// jamais gardés.
    case corrupt
    /// Rien n'a répondu au bout des essais de `StickerPackRetry` : un pack injoignable le dit au dernier.
    case unreachable
    /// La passerelle a répondu d'un statut que réessayer ne change pas : 404 pour une version ou un actif
    /// inconnu, 401 sans compte.
    case refused(status: Int)
}
