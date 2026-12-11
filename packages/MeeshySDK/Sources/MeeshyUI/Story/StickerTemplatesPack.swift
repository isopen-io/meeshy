import SwiftUI
import MeeshySDK

// MARK: - Les gabarits publiés en pack (#23147)

/// **Ce que la feuille montre quand le pack des gabarits est installé** : ses items, chacun par sa case de
/// référence, à la place des grilles de gabarits LOCAUX des décorations figées. Le texte (sa saisie), le lieu (ses
/// coordonnées), les familles vivantes et « Mes stickers » gardent leur section. Une loi PURE : la vue ne fait que
/// l'appliquer.
enum StickerTemplatesPack {

    /// Une famille de décorations FIGÉES : sa grille de gabarits locaux cède la place au pack.
    static func isFrozenDecoration(_ onglet: StickerPaletteTab) -> Bool {
        onglet.templateFamily != nil && !StickerFlatChip.livingFamilies.contains(onglet)
    }

    /// Le pack des gabarits installé, quand ces familles portent des décorations figées qu'il remplace ; `nil`
    /// sinon, et les gabarits locaux restent.
    static func replacing(_ familles: [StickerPaletteTab], in shelf: StickerRevisionShelf?) -> StickerInstalledShelfPack? {
        guard let pack = shelf?.shelf.templates, familles.contains(where: isFrozenDecoration) else { return nil }
        return pack
    }

    /// Les familles qui gardent leur section à côté du pack.
    static func families(_ familles: [StickerPaletteTab], beside pack: StickerInstalledShelfPack?) -> [StickerPaletteTab] {
        pack == nil ? familles : familles.filter { !isFrozenDecoration($0) }
    }

    /// Les cases rangées par humeur, sans les items du pack qui a SA section : rien ne se range deux fois.
    static func excluding(_ items: [StickerShelfItem], shelvedIn pack: StickerInstalledShelfPack?) -> [StickerShelfItem] {
        guard let pack else { return items }
        return items.filter { item in
            guard case .packRef(let shelved) = item else { return true }
            return shelved.ref.pack != pack.slug
        }
    }
}

extension StickerFlatChip {
    /// Ce que Favoris ou Récents disent quand ils sont vides. `.module` est isolé au `MainActor` (SE-0466).
    @MainActor
    var usageEmptyLabel: String {
        switch self {
        case .favorites:
            String(localized: "sticker.sheet.favorites.empty",
                   defaultValue: "Appuyez longuement sur une décoration pour l'épingler ici.", bundle: .module)
        default:
            String(localized: "sticker.sheet.recents.empty",
                   defaultValue: "Ce que vous posez apparaîtra ici.", bundle: .module)
        }
    }
}

extension StickerPaletteTab {
    /// La famille répond-elle à la requête ? Sans casse ni accent ; une requête vide les garde toutes.
    func matches(_ query: String) -> Bool {
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !wanted.isEmpty else { return true }
        return StickerPickerView.tabTitle(self).range(of: wanted, options: [.caseInsensitive, .diacriticInsensitive]) != nil
    }
}
