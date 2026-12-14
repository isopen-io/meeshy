import Foundation

/// **Ce qu'une référence de sticker DESSINE chez un lecteur (#23147)**, résolu contre ce que l'appareil sait
/// d'elle : le manifeste de sa version, l'actif de la variante que le Prisme du lecteur élit, les octets d'un
/// sticker de bibliothèque. Une valeur, sans vue : `StickerRefView` (MeeshyUI) la peint, et aucune autre
/// surface ne résout une référence à sa place.
public enum StickerRefArtwork: Equatable, Sendable {
    /// Un item de pack : son actif (`.lottie` ou `.webp`) et les textes de ses zones, déjà mis en page.
    case pack(StickerPackArtwork)
    /// Un sticker de bibliothèque : ses octets d'image (WebP, ou PNG / GIF d'avant #23143).
    case image(Data)
    /// Un emoji, dessiné par le système.
    case glyph(String)
    /// Un média de fournisseur : une carte titrée, en attendant que le lecteur le résolve chez lui (#23146).
    case provider(ProviderMediaRef)
    /// Un média de fournisseur résolu chez le lecteur : les octets de son rendu, chargés depuis le CDN du
    /// fournisseur, et la référence qui donne son titre et ses proportions.
    case providerMedia(ProviderMediaRef, Data)
    /// Un média de fournisseur que le lecteur ne trouve pas (retiré, fournisseur fermé, hors ligne, clé non
    /// servie) : une carte à ses proportions, avec son titre et « GIF indisponible » — jamais une bulle vide.
    case providerMissing(ProviderMediaRef)
    /// Rien à peindre : le repli dit ce que le sticker REPRÉSENTE, jamais une image vide.
    case unavailable(StickerRefFallback)

    /// Le repli : rien à peindre.
    public var isUnavailable: Bool {
        if case .unavailable = self { return true }
        return false
    }
}

/// L'actif d'un item de pack servi à CE lecteur, et les textes que ses zones montrent.
public struct StickerPackArtwork: Equatable, Sendable {
    public let format: StickerAssetFormat
    /// L'empreinte de l'actif : son nom immuable, la clé de tout cache qui le garde.
    public let sha256: String
    public let data: Data
    public let texts: [StickerZoneText]
    /// Les jauges posées sous les textes (#23532) : la pièce graduée que l'actif n'a plus.
    public let gauges: [StickerGaugePose]
    /// Le titre de l'item dans la langue du lecteur, pour VoiceOver.
    public let title: String?

    public init(format: StickerAssetFormat, sha256: String, data: Data, texts: [StickerZoneText],
                gauges: [StickerGaugePose] = [], title: String?) {
        self.format = format
        self.sha256 = sha256
        self.data = data
        self.texts = texts
        self.gauges = gauges
        self.title = title
    }
}

/// Le texte d'une zone, posé par la mise en page PARTAGÉE (`StickerTextLayout.layout`) : la même que celle du
/// web et d'Android, donc le même découpage en lignes et la même taille sur les trois plateformes.
public struct StickerZoneText: Equatable, Sendable {
    public let zone: StickerPackTextZone
    public let text: String
    public let layout: StickerTextLayout

    public init(zone: StickerPackTextZone, text: String, layout: StickerTextLayout) {
        self.zone = zone
        self.text = text
        self.layout = layout
    }
}

/// Ce qu'un sticker indisponible montre : son texte alternatif et son titre, quand la référence les porte.
/// Le libellé « Sticker indisponible » est celui de l'application, jamais une clé du SDK.
public struct StickerRefFallback: Equatable, Sendable {
    public let alt: String?
    public let title: String?

    public init(alt: String?, title: String?) {
        self.alt = alt
        self.title = title
    }

    /// Le repli d'une référence, quand rien d'autre ne se dessine.
    public static func of(_ ref: StickerReference) -> StickerRefFallback {
        switch ref {
        case .pack(let pack): StickerRefFallback(alt: pack.alt, title: nil)
        case .user(let user): StickerRefFallback(alt: user.alt, title: nil)
        case .emoji(let emoji): StickerRefFallback(alt: emoji.glyph, title: nil)
        case .provider(let media): StickerRefFallback(alt: nil, title: media.title.isEmpty ? nil : media.title)
        }
    }
}
