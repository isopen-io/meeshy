import Foundation

/// **Les textes qu'un auteur pose dans les zones d'un item, bornés AVANT de voyager (#23147).**
///
/// La lecture d'une référence refuse ce qui déborde (`PackStickerRef.read`) : une saisie trop longue, un slot que
/// l'item ne déclare pas ou un quatrième texte feraient tomber la référence ENTIÈRE chez le destinataire. La loi
/// borne donc ce que l'auteur a tapé avant de construire la référence, et ne rend jamais `nil` :
///
/// - seuls les slots que les zones de l'item déclarent, au plus `StickerRefLimits.maxSlots`, dans leur ordre ;
/// - chaque texte rogné (espaces et lignes autour), puis coupé à `min(zone.maxLength, maxSlotTextLength)` unités
///   UTF-16 sans jamais couper un graphème ;
/// - un texte vide, blanc ou refusé par `StickerTextLaw.isFilledStickerText` est retiré : la zone montre alors son
///   texte par défaut. Une saisie entièrement vide rend la référence sans textes, qui reste valide.
extension PackStickerRef {

    /// La référence de cet item, avec les textes bornés de ses zones.
    public func filling<Zone: StickerSlotLength>(_ texts: [String: String], zones: [Zone]) -> PackStickerRef {
        PackStickerRef(pack: pack, rev: rev, key: key, alt: alt, lang: lang,
                       slots: Self.boundedSlots(texts, zones: zones)) ?? self
    }

    /// Les textes qu'une référence peut porter pour ces zones.
    public static func boundedSlots<Zone: StickerSlotLength>(_ texts: [String: String],
                                                             zones: [Zone]) -> [String: String] {
        declaredZones(zones).reduce(into: [String: String]()) { slots, zone in
            guard let typed = texts[zone.slot] else { return }
            let text = boundedSlotText(typed, maxLength: zone.maxLength)
            guard StickerTextLaw.isFilledStickerText(text, maxLength: StickerRefLimits.maxSlotTextLength) else { return }
            slots[zone.slot] = text
        }
    }

    /// Le texte d'une zone tel qu'il voyage : rogné, coupé à sa longueur, rogné de nouveau.
    public static func boundedSlotText(_ text: String, maxLength: Int) -> String {
        clippedSlotText(text.trimmingCharacters(in: .whitespacesAndNewlines), maxLength: maxLength)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Le texte coupé à `min(maxLength, maxSlotTextLength)` unités UTF-16, graphème entier par graphème entier.
    /// Ne rogne rien : la saisie s'en sert à la frappe, où un espace tapé doit rester.
    public static func clippedSlotText(_ text: String, maxLength: Int) -> String {
        let limit = max(0, min(maxLength, StickerRefLimits.maxSlotTextLength))
        var total = 0
        let kept = text.prefix { character in
            total += character.utf16.count
            return total <= limit
        }
        return String(kept)
    }

    /// Les zones que la référence peut remplir : un nom de slot valide, chacun une fois, au plus `maxSlots`.
    public static func declaredZones<Zone: StickerSlotLength>(_ zones: [Zone]) -> [Zone] {
        let valid = zones.filter { StickerRefPattern.isSlotName($0.slot) }
        let firsts = valid.enumerated()
            .filter { entry in !valid.prefix(entry.offset).contains { $0.slot == entry.element.slot } }
            .map { $0.element }
        return Array(firsts.prefix(StickerRefLimits.maxSlots))
    }
}

extension StickerInstalledShelfItem {

    /// L'item a-t-il une zone que la référence peut remplir ? Alors un toucher ouvre ses zones au lieu de le poser.
    public var hasZones: Bool { !PackStickerRef.declaredZones(item.zones).isEmpty }

    /// Une scène le pose-t-elle à l'échelle de RÉFÉRENCE ? Oui pour un item qui mesure son texte dans ses zones et
    /// pour un gabarit (`StickerInstalledShelf.templatesPack`) : comme un gabarit local, l'agrandir ferait déborder
    /// un cartouche qui mesure déjà son contenu. Les autres se posent en grand (`StorySticker.posedScale`).
    public var posesAtReferenceScale: Bool { hasZones || ref.pack == StickerInstalledShelf.templatesPack }

    /// La référence de cet item, avec les textes bornés de ses zones.
    public func reference(filling texts: [String: String]) -> PackStickerRef {
        ref.filling(texts, zones: item.zones)
    }
}
