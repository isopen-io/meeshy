import Foundation

/// Ce que le texte d'un message lit de l'item cité : ses zones, dans leur ordre, et ses titres par langue.
public struct StickerTextItem<Zone: StickerTextItemZone>: Sendable {
    public let zones: [Zone]
    public let titles: [String: String]

    public init(zones: [Zone], titles: [String: String]) {
        self.zones = zones
        self.titles = titles
    }
}

/// Le texte qu'un message sticker recopie. `lang` : la langue du titre servi ; `nil` quand le texte vient
/// des zones ou d'une description, dont la langue se détecte.
public struct StickerMessageText: Hashable, Sendable {
    public let text: String
    public let lang: String?

    public init(text: String, lang: String?) {
        self.text = text
        self.lang = lang
    }
}

extension PackStickerRef {

    /// Les textes des zones se joignent dans l'ordre des zones de l'item.
    public static let zoneTextSeparator = "\n"

    /// La référence se LIT-elle contre son item ? Chaque texte remplit une zone de même clé et n'excède pas
    /// la longueur de CETTE zone, en unités UTF-16 ; sans texte, toute référence se lit. Le client qui lit
    /// une référence déchiffrée le rejuge ; sinon il applique le repli. La mise en page ne se rejuge pas ici.
    public func matches<Zone: StickerSlotLength>(zones: [Zone]) -> Bool {
        slots.allSatisfy { slot, text in
            guard let zone = zones.first(where: { $0.slot == slot }) else { return false }
            return text.utf16.count <= zone.maxLength
        }
    }

    /// La référence loge-t-elle dans son item, à l'ENVOI ? Elle s'y lit, et la mise en page partagée pose
    /// chaque texte entier dans SA zone, sans « … ».
    public func fits<Zone: StickerSlotLength & StickerTextFrame>(zones: [Zone]) -> Bool {
        matches(zones: zones) && slots.allSatisfy { slot, text in
            guard let zone = zones.first(where: { $0.slot == slot }) else { return false }
            return StickerTextLayout.fit(text, in: zone) != nil
        }
    }

    /// Ce que montrent les zones, dans leur ordre (le texte de l'expéditeur, sinon celui par défaut) ; à
    /// défaut, le titre dans la langue de l'expéditeur, sinon dans les langues d'un pack, dans LEUR ordre.
    func messageText<Zone: StickerTextItemZone>(item: StickerTextItem<Zone>, senderLang: String) -> StickerMessageText? {
        let shown = item.zones.map { slots[$0.slot] ?? $0.defaultText }.filter { !StickerTextLaw.isBlank($0) }
        if !shown.isEmpty { return StickerMessageText(text: shown.joined(separator: Self.zoneTextSeparator), lang: nil) }
        let languages = [MeeshyUser.normalizeLanguageForDedup(senderLang)] + StickerRefLimits.packLanguages
        for language in languages {
            if let title = item.titles[language], !StickerTextLaw.isBlank(title) {
                return StickerMessageText(text: title, lang: language)
            }
        }
        return nil
    }
}

extension StickerReference {

    /// Le texte qu'un message sticker recopie dans `content` (hors E2EE) — `stickerMessageText` du shared :
    /// ce que montrent les zones d'un item de pack, sinon son titre ; la description d'un sticker de
    /// bibliothèque si elle suit la loi d'un repli ; rien pour un emoji, un média de fournisseur, ni une
    /// référence qui ne loge pas dans son item. Il sert au Prisme, à la recherche, à la notification, au
    /// signalement et au libellé d'accessibilité.
    public func messageText<Zone: StickerTextItemZone>(item: StickerTextItem<Zone>?, description: String?,
                                                       senderLang: String) -> StickerMessageText? {
        switch self {
        case .pack(let ref):
            guard let item, ref.fits(zones: item.zones) else { return nil }
            return ref.messageText(item: item, senderLang: senderLang)
        case .user:
            guard let description,
                  StickerTextLaw.isFilledStickerText(description, maxLength: StickerRefLimits.maxAltLength) else { return nil }
            return StickerMessageText(text: description, lang: nil)
        case .emoji, .provider:
            return nil
        }
    }
}
