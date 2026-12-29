import SwiftUI
import MeeshySDK

// MARK: - De quel lieu parlent les décorations de lieu

/// **La PREMIÈRE puce choisit la position exacte** (directive porteur
/// 2026-09-05 : « dans les stickers de lieux en première position, il faut
/// permettre de choisir sa position exacte et ça charge les autres éléments
/// autour »).
///
/// ## Pourquoi en tête, et pourquoi elle RECHARGE
///
/// Les puces suivantes sont un RÉSULTAT — ce que le GPS a trouvé autour de
/// l'appareil. Celle-ci est la CAUSE : elle décide d'où l'on cherche. La
/// mettre en tête range la question avant ses réponses, et c'est aussi la
/// place que le doigt atteint en premier.
///
/// Recharger n'est pas un extra : choisir « Tour Eiffel » sans recharger
/// laisserait à côté les cafés du quartier où l'auteur se trouve — une
/// liste dont la tête et la queue parlent de deux endroits. Le centre
/// choisi gouverne donc TOUTE la liste.
///
/// **Et il court-circuite la permission.** `nearby(around:)` n'appelle
/// `currentCoordinate()` que sans centre : un lieu choisi rend la section
/// utile à l'intérieur d'un bâtiment, en avion, ou quand on compose une
/// story sur un lieu où l'on n'est pas — trois cas où le GPS ne répond
/// rien et où la section était muette.
struct StickerPlaceChips: View {
    let places: [SharedPlace]
    /// L'app sait-elle présenter le sélecteur de position exacte ?
    let picksExact: Bool
    @Binding var selection: Int
    let onPickExact: () -> Void

    /// « Ma position… » DÉCLENCHE la carte, les lieux trouvés se CHOISISSENT.
    nonisolated enum Chip: Hashable, Sendable {
        case pickExact
        case found(Int)
    }

    var body: some View {
        MeeshyChipRow(
            chips,
            selection: [.found(selection)],
            label: StickerPaletteTab.place.title,
            surface: .theme,
            onChange: { _, choisie in
                guard case .found(let index) = choisie else { return }
                selection = index
            },
            onAction: { _ in onPickExact() }
        )
    }

    private var chips: [MeeshyChip<Chip>] {
        let exacte = MeeshyChip(id: Chip.pickExact,
                                title: String(localized: "sticker.place.pickExact",
                                              defaultValue: "Ma position…", bundle: .module),
                                systemImage: "location.magnifyingglass",
                                kind: .action,
                                hint: String(localized: "sticker.place.pickExact.hint",
                                             defaultValue: "Choisit le lieu autour duquel chercher",
                                             bundle: .module))
        let trouvees = places.enumerated().map { index, lieu in
            MeeshyChip(id: Chip.found(index), title: Self.title(of: lieu))
        }
        return (picksExact ? [exacte] : []) + trouvees
    }

    static func title(of lieu: SharedPlace) -> String {
        if let nom = lieu.name, !nom.isEmpty { return nom }
        if let adresse = lieu.address, !adresse.isEmpty { return adresse }
        return String(localized: "story.location.here", defaultValue: "Ici", bundle: .module)
    }
}
