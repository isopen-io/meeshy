import SwiftUI
import MeeshySDK

/// Les mots qu'une vue de sticker affiche, passés par l'APPLICATION : MeeshyUI n'ouvre aucune clé de catalogue
/// pour eux (#23147). L'app les lit dans son catalogue et les donne tels quels.
public struct StickerRefLabels: Equatable, Sendable {
    /// « Sticker indisponible » dans la langue du lecteur.
    public let unavailable: String
    /// « Poser » : le bouton qui valide les textes d'un item à zones.
    public let pose: String
    /// « Annuler » : le bouton qui referme la saisie des zones sans rien poser.
    public let cancel: String
    /// « Trop long pour la zone » : un texte saisi que la mise en page de sa zone ne pose pas entier.
    public let tooLong: String
    /// « GIF indisponible » : un média de fournisseur que le lecteur ne trouve pas (#23146).
    public let mediaUnavailable: String

    public init(unavailable: String, pose: String = "Poser", cancel: String = "Annuler",
                tooLong: String = "Trop long pour la zone", mediaUnavailable: String = "GIF indisponible") {
        self.unavailable = unavailable
        self.pose = pose
        self.cancel = cancel
        self.tooLong = tooLong
        self.mediaUnavailable = mediaUnavailable
    }
}

/// **LA vue d'un sticker par sa référence (#23147)** — la seule : bulle, commentaire, aperçu, feuille, scène la
/// réutilisent, aucune ne résout une référence à sa place.
///
/// - pack : l'actif de la variante que le Prisme du lecteur élit (`StickerVariantResolver`), `.lottie` par le
///   moteur Lottie partagé, `.webp` animé par `AnimatedImageView` (première image sous Réduire les
///   animations), et les textes des zones posés par la mise en page PARTAGÉE, dans le sens de leur texte ;
/// - bibliothèque : les octets de l'adresse signée ; emoji : le glyphe ; fournisseur : le média que le lecteur
///   résout chez KLIPY (`ProviderMediaView`), une carte titrée en attendant, « GIF indisponible » s'il manque ;
/// - ce qui ne se lit pas : le repli — le texte alternatif, le titre et « Sticker indisponible » —, jamais une
///   image vide.
///
/// Vue FEUILLE `Equatable` : elle ne dépend que de sa référence, du prisme et des libellés ; aucun singleton
/// observé. Cache d'abord : ce que l'appareil porte se peint à la première lecture, et aucun indicateur
/// d'attente ne s'affiche jamais — en attendant, le texte alternatif tient la place.
public struct StickerRefView: View, Equatable {

    let ref: StickerReference
    let prism: [String]
    let labels: StickerRefLabels
    let loader: any StickerRefLoading

    @State private var artwork: StickerRefArtwork?

    /// - Parameter prism: la descente STRICTE du lecteur (`ReaderPrism.resolve(for:)`), celle des messages.
    public init(ref: StickerReference, prism: [String], labels: StickerRefLabels,
                loader: any StickerRefLoading = StickerRefLoader.shared) {
        self.ref = ref
        self.prism = prism
        self.labels = labels
        self.loader = loader
        _artwork = State(initialValue: Self.immediateArtwork(ref))
    }

    public static func == (lhs: StickerRefView, rhs: StickerRefView) -> Bool {
        lhs.ref == rhs.ref && lhs.prism == rhs.prism && lhs.labels == rhs.labels
    }

    public var body: some View {
        StickerArtworkView(artwork: artwork ?? .unavailable(.of(ref)), labels: labels, isPending: artwork == nil)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(StickerRefAccessibility.label(for: ref, artwork: artwork, labels: labels)))
            .accessibilityAddTraits(.isImage)
            .task(id: LoadKey(ref: ref, prism: prism)) { await load() }
    }

    private struct LoadKey: Hashable {
        let ref: StickerReference
        let prism: [String]
    }

    private func load() async {
        artwork = Self.immediateArtwork(ref)
        if let stored = await loader.storedArtwork(for: ref, prism: prism), !stored.isUnavailable {
            artwork = stored
            return
        }
        let loaded = await loader.artwork(for: ref, prism: prism)
        guard !Task.isCancelled else { return }
        artwork = loaded
    }

    /// Ce qui se peint dès l'init, sans lecture : un emoji et la carte d'un fournisseur.
    static func immediateArtwork(_ ref: StickerReference) -> StickerRefArtwork? {
        switch ref {
        case .emoji(let emoji): emoji.glyph.isEmpty ? nil : .glyph(emoji.glyph)
        case .provider(let media): .provider(media)
        case .pack, .user: nil
        }
    }
}

/// Le libellé VoiceOver d'un sticker : son titre dans la langue du lecteur s'il est connu, sinon son texte
/// alternatif, et les textes de ses zones ; « Sticker indisponible » quand rien ne se dessine.
enum StickerRefAccessibility {
    static func label(for ref: StickerReference, artwork: StickerRefArtwork?, labels: StickerRefLabels) -> String {
        let fallback = StickerRefFallback.of(ref)
        switch artwork {
        case .pack(let pack)?:
            return ([pack.title ?? fallback.alt ?? ""] + pack.texts.map(\.text)).filter { !$0.isEmpty }.joined(separator: ", ")
        case .glyph(let glyph)?:
            return glyph
        case .provider(let media)?, .providerMedia(let media, _)?:
            return media.title
        case .providerMissing(let media)?:
            return [media.title, labels.mediaUnavailable].filter { !$0.isEmpty }.joined(separator: ", ")
        case .image?:
            return fallback.alt ?? ""
        case .unavailable?:
            return [fallback.alt, fallback.title, labels.unavailable].compactMap { $0 }.joined(separator: ", ")
        case nil:
            return fallback.alt ?? fallback.title ?? ""
        }
    }
}
