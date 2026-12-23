import SwiftUI
import MeeshySDK

// MARK: - Les gabarits publiés en pack (#23147)

/// **Ce que la feuille montre quand le pack des gabarits est installé** : ses items, chacun par sa case de
/// référence, à la place des grilles de gabarits LOCAUX des décorations figées. Le texte (sa saisie), le lien (son adresse), le lieu (ses
/// coordonnées), les familles vivantes et « Mes stickers » gardent leur section. Une loi PURE : la vue ne fait que
/// l'appliquer.
enum StickerTemplatesPack {

    /// Une famille de décorations FIGÉES : sa grille de gabarits locaux cède la place au pack.
    static func isFrozenDecoration(_ onglet: StickerPaletteTab) -> Bool {
        onglet.templateFamily != nil && !StickerFlatChip.livingFamilies.contains(onglet) && onglet != .link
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
