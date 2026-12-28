import Foundation
import MeeshySDK

// MARK: - Quel fond peindre ? (#10631, spec §§ 5.4, 8.2, 13)
//
// L'orchestration « quel fond, quand » est APP-SIDE (SDK Purity) : le SDK porte
// le contrat et le peintre agnostique, cette résolution décide. Pure et sans
// SwiftUI : un fond ne se résout jamais en erreur — ce qui ne se lit pas retombe
// sur le fond signature du TYPE de la conversation (#24350, miroir de
// `defaultWallpaperFor`), et sur le dégradé Signature d'origine seulement si ce
// modèle manque au catalogue. Sans spinner.

enum ConversationBackgroundResolution: Equatable {
    /// Le dégradé animé d'origine : le dernier repli, quand le fond signature du type manque au catalogue.
    case signature
    case design(AppearanceDesign)
    case solid(hex: String)
    case photo(attachmentId: String, veil: Double, blur: Int)

    /// Le fond peint : le choix lisible de la conversation, sinon le fond signature de son type.
    static func resolve(_ appearance: ConversationAppearance?, conversationType: Conversation.ConversationType, isDark: Bool,
                        catalog: AppearanceCatalog = .shared,
                        served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> ConversationBackgroundResolution {
        chosen(appearance, isDark: isDark, catalog: catalog, served: served) ?? typeSignature(conversationType, catalog: catalog)
    }

    /// Le fond que la conversation a CHOISI, s'il se lit ; `nil` sans choix (Signature), pour un modèle
    /// inconnu ou une couleur hors gamme. Un modèle d'un pack NON embarqué se lit dans son contrat servi
    /// (#16264), s'il est sur l'appareil.
    static func chosen(_ appearance: ConversationAppearance?, isDark: Bool, catalog: AppearanceCatalog = .shared,
                       served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> ConversationBackgroundResolution? {
        guard let appearance else { return nil }
        switch appearance.background {
        case .signature:
            return nil
        case .design(let pack, let design):
            return (catalog.wallpaper(pack: pack, design: design) ?? served.wallpaper(pack: pack, design: design)).map { ConversationBackgroundResolution.design($0) }
        case .solid(let color):
            return catalog.gamut.surface(color, scheme: isDark ? .dark : .light).map { ConversationBackgroundResolution.solid(hex: $0) }
        case .photo(let attachmentId, let veil, let blur):
            return .photo(attachmentId: attachmentId, veil: veil, blur: blur)
        }
    }

    /// Le fond signature d'un type de conversation (Prisme pour un direct, Bulles pour un groupe…) ;
    /// un type que le catalogue ne nomme pas se lit comme un direct. `.signature` si le modèle manque.
    static func typeSignature(_ conversationType: Conversation.ConversationType, catalog: AppearanceCatalog = .shared) -> ConversationBackgroundResolution {
        catalog.defaultWallpaper(forConversationType: conversationType.rawValue).map { ConversationBackgroundResolution.design($0) } ?? .signature
    }

    /// Le fond choisi est un modèle d'un pack non embarqué dont le contrat n'est pas encore sur l'appareil :
    /// le fil le charge (le fond signature du type en attendant, jamais un spinner).
    static func needsServedWallpaper(_ appearance: ConversationAppearance?, catalog: AppearanceCatalog = .shared,
                                     served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> Bool {
        guard case .design(let pack, let design)? = appearance?.background else { return false }
        return catalog.wallpaperPacks.contains { $0.slug == pack } == false && served.wallpaper(pack: pack, design: design) == nil
    }

    /// Quand la couche Lottie d'un fond joue : le réglage « Animer » de la conversation, sauf en mode économie d'énergie.
    /// « Réduire les animations » est tranché plus bas, par la couche elle-même (première image fixe).
    static func animatesLottieLayer(_ appearance: ConversationAppearance?, lowPowerMode: Bool) -> Bool {
        (appearance?.animate ?? true) && !lowPowerMode
    }

    /// « Réduire la transparence » force un voile d'au moins 0,6 : le texte des bulles reste lisible sur la photo.
    static let reducedTransparencyVeilFloor = 0.6

    static func effectiveVeil(_ veil: Double, reduceTransparency: Bool) -> Double {
        reduceTransparency ? max(veil, reducedTransparencyVeilFloor) : veil
    }

    /// L'accent qui colore les rôles `accent` du modèle : le personnel (gamme) s'il est choisi, sinon l'accent calculé de la conversation.
    static func effectiveAccentHex(_ appearance: ConversationAppearance?, computedHex: String, isDark: Bool, catalog: AppearanceCatalog = .shared) -> String {
        personalAccentHex(appearance, isDark: isDark, catalog: catalog) ?? computedHex
    }

    /// L'accent personnel choisi, dans la teinte du schéma ; `nil` pour « Automatique » ou une clé hors gamme.
    static func personalAccentHex(_ appearance: ConversationAppearance?, isDark: Bool, catalog: AppearanceCatalog = .shared) -> String? {
        guard let key = appearance?.accent else { return nil }
        return catalog.gamut.accent(key, scheme: isDark ? .dark : .light)
    }
}

// MARK: - D'où vient la photo d'un fond

struct ConversationBackgroundPhoto: Equatable, Codable {
    let thumbnailUrl: String?
    let fullUrl: String
    let thumbHash: String?

    /// La pièce connue (messages chargés, mémoire de cet appareil) d'abord ; à défaut, la route de
    /// téléchargement de la pièce, qui vérifie l'appartenance à CHAQUE lecture (un ancien membre ne
    /// la voit plus : le chargement échoue et le fond retombe sur Signature).
    static func resolve(attachmentId: String, known: MeeshyMessageAttachment?, remembered: ConversationBackgroundPhoto?, serverOrigin: String) -> ConversationBackgroundPhoto {
        if let known { return ConversationBackgroundPhoto(known) }
        if let remembered { return remembered }
        return ConversationBackgroundPhoto(
            thumbnailUrl: nil,
            fullUrl: serverOrigin + AttachmentsEndpoint.byAttachmentId(attachmentId: attachmentId).path,
            thumbHash: nil
        )
    }
}

extension ConversationBackgroundPhoto {
    /// Un fond remplit l'écran : la forme servie qui couvre le plafond du décodeur suffit, l'original de plusieurs
    /// mégaoctets n'y ajouterait aucun pixel (#26656).
    init(_ attachment: MeeshyMessageAttachment, isOnDevice: (String) -> Bool = BubbleImageSourceLaw.isOnDevice) {
        let source = FeedImageSource.of(attachment, targetWidthPx: Int(DiskCacheStore.fullFormatPixelCap), isOnDevice: isOnDevice)
        self.init(thumbnailUrl: source.thumbnailURL, fullUrl: source.url ?? attachment.fileUrl, thumbHash: attachment.thumbHash)
    }
}

/// La mémoire PAR APPAREIL des photos choisies ici : une photo choisie sur cet appareil se repeint même si
/// son message n'est pas dans la fenêtre chargée du fil. Bornée (la plus ancienne sort).
struct ConversationBackgroundPhotoMemory {
    private let defaults: UserDefaults
    private let key = "meeshy.conversation-background-photos.v1"
    private let capacity = 24

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    func photo(for attachmentId: String) -> ConversationBackgroundPhoto? {
        entries().first { $0.id == attachmentId }?.photo
    }

    func remember(_ photo: ConversationBackgroundPhoto, for attachmentId: String) {
        var kept = entries().filter { $0.id != attachmentId }
        kept.append(Entry(id: attachmentId, photo: photo))
        if let data = try? JSONEncoder().encode(Array(kept.suffix(capacity))) {
            defaults.set(data, forKey: key)
        }
    }

    private struct Entry: Codable {
        let id: String
        let photo: ConversationBackgroundPhoto
    }

    private func entries() -> [Entry] {
        guard let data = defaults.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([Entry].self, from: data)) ?? []
    }
}
