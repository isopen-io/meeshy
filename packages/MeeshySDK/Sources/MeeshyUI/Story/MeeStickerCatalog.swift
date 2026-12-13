import SwiftUI
import UIKit
import ImageIO
import MeeshySDK

// MARK: - Mee et Meo, les deux colibris (#9053)

/// **Les stickers de Mee et Meo, tels qu'iOS les reçoit du web.**
///
/// Le dessin n'a qu'UNE source : `apps/web/src/lib/mee/`, des SVG animés en
/// CSS. Plutôt que d'en recopier deux cents scènes en Swift — une jumelle qui
/// divergerait au premier trait —, `apps/web/scripts/mee-ios-stickers.ts` les
/// FILME : un WebP animé par sticker dans `Resources/MeeStickers/`, et l'index
/// `MeeStickerCatalog+Index.swift`. Relancer le script après toute retouche du
/// dessin.
///
/// Le contrat du message est celui du web : `templateId: "mee.<id>"`, l'emoji
/// de repli, et le PNG joint pour les clients qui ne savent pas le redessiner.
/// Les stickers « Instants » (lieu, heure, météo, message saisis à l'envoi) ne
/// sont pas dans l'index : un film ne peut pas porter un emplacement.
nonisolated public struct MeeSticker: Hashable, Identifiable, Sendable {

    /// La distribution : Mee seule, Meo seul, ou les deux ensemble (#9058).
    nonisolated public enum Character: String, Sendable {
        case mee
        case meo
        case duo
    }

    /// **Ce que le sticker permet de DIRE** (#9058) — la section de la
    /// feuille. Les valeurs brutes sont celles du web (`MEE_INTENTS`).
    nonisolated public enum Intent: String, Sendable {
        case bonjour
        case amour
        case fete
        case soutien
        case rale
        case coupDeMou = "coup-de-mou"
        case surprise
        case quotidien
        case humourNoir = "humour-noir"
    }

    public let id: String
    public let tab: Character
    public let intent: Intent
    /// Le nom du sticker — celui que VoiceOver dit, comme le `aria-label` du web.
    public let title: String
    public let emoji: String
    public let animated: Bool

    public init(id: String, tab: Character, intent: Intent, title: String, emoji: String, animated: Bool) {
        self.id = id
        self.tab = tab
        self.intent = intent
        self.title = title
        self.emoji = emoji
        self.animated = animated
    }

    public var templateId: String { MeeStickerCatalog.templatePrefix + id }

    /// Le descripteur du message : aucun emplacement, un film n'en porte pas.
    public var messageSticker: MessageSticker {
        MessageSticker(templateId: templateId, emoji: emoji)
    }
}

/// L'index est `nonisolated` : la bulle résout un `templateId` hors du fil
/// principal. Seule la lecture des FILMS passe par `Bundle.module`, que ce
/// module isole au `MainActor` — d'où l'index en Swift plutôt qu'en JSON.
nonisolated public enum MeeStickerCatalog {

    public static let templatePrefix = "mee."

    nonisolated public struct SectionGroup: Identifiable, Sendable {
        public let intent: MeeSticker.Intent
        public let stickers: [MeeSticker]
        public var id: MeeSticker.Intent { intent }
    }

    private static let byID: [String: MeeSticker] =
        Dictionary(all.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })

    public static func stickers(of character: MeeSticker.Character) -> [MeeSticker] {
        all.filter { $0.tab == character }
    }

    /// **L'onglet « Mee & Meo », une section par INTENTION** (#9068) : on y
    /// cherche ce qu'on veut dire, pas qui le joue. Dans une section, Mee
    /// d'abord, puis Meo, puis les duos ; une intention sans sticker ne laisse
    /// aucune section vide.
    public static let sections: [SectionGroup] = intentOrder.compactMap { intent in
        let stickers = [MeeSticker.Character.mee, .meo, .duo].flatMap { character in
            all.filter { $0.tab == character && $0.intent == intent }
        }
        return stickers.isEmpty ? nil : SectionGroup(intent: intent, stickers: stickers)
    }

    /// **Une ligne de la planche** : le titre d'une intention, ou une rangée
    /// de stickers. La planche défile en RANGÉES de hauteur fixe dans la pile
    /// paresseuse de la feuille — jamais en grilles imbriquées, qui créaient
    /// toutes leurs cases d'un coup et figeaient le défilement.
    nonisolated public enum Row: Hashable, Identifiable, Sendable {
        case title(MeeSticker.Intent)
        case stickers([MeeSticker])

        public var id: String {
            switch self {
            case .title(let intent): "title.\(intent.rawValue)"
            case .stickers(let stickers): "row.\(stickers.first?.id ?? "")"
            }
        }
    }

    public static func rows(columns: Int) -> [Row] {
        sections.flatMap { section in
            [Row.title(section.intent)] + stride(from: 0, to: section.stickers.count, by: columns).map {
                Row.stickers(Array(section.stickers[$0..<min($0 + columns, section.stickers.count)]))
            }
        }
    }

    /// **La planche d'un pack intégré** (#9190) : les mêmes rangées, réduites
    /// à SA distribution — Mee seule, Meo seul, ou leurs duos. Une intention
    /// qu'elle ne joue pas ne laisse aucun titre orphelin.
    public static func rows(columns: Int, cast: MeeSticker.Character) -> [Row] {
        intentOrder.flatMap { intent -> [Row] in
            let stickers = all.filter { $0.tab == cast && $0.intent == intent }
            guard !stickers.isEmpty else { return [] }
            return [Row.title(intent)] + stride(from: 0, to: stickers.count, by: columns).map {
                Row.stickers(Array(stickers[$0..<min($0 + columns, stickers.count)]))
            }
        }
    }

    /// La distribution d'un pack intégré (`BUILTIN_STICKER_PACKS` du shared) —
    /// `nil` pour un pack de tiers.
    public static func cast(forPackSlug slug: String) -> MeeSticker.Character? {
        switch BuiltinStickerPack(slug: slug) {
        case .mee: .mee
        case .meo: .meo
        case .meeEtMeo: .duo
        case nil: nil
        }
    }

    /// Le pack intégré qui porte une distribution — l'inverse de `cast(forPackSlug:)` : les packs `mee`, `meo` et
    /// `mee-et-meo`, que l'étagère des packs installés lit par leur manifeste (#23147).
    public static func packSlug(of character: MeeSticker.Character) -> String {
        switch character {
        case .mee: BuiltinStickerPack.mee.rawValue
        case .meo: BuiltinStickerPack.meo.rawValue
        case .duo: BuiltinStickerPack.meeEtMeo.rawValue
        }
    }

    /// Le Mee qu'une entrée de favori ou de récent désigne — `nil` si elle
    /// n'en est pas un, ou s'il a quitté le catalogue (#9067).
    public static func sticker(for entry: StickerUsageEntry) -> MeeSticker? {
        guard entry.kind == .mee else { return nil }
        return byID[entry.value]
    }

    /// **Les Mee d'une liste d'usage, dans son ordre** — aucun là où l'hôte ne
    /// sait pas les envoyer (loi 4) : ils restent au magasin, invisibles.
    public static func stickers(in entries: [StickerUsageEntry], hasMee: Bool) -> [MeeSticker] {
        guard hasMee else { return [] }
        return entries.compactMap(sticker(for:))
    }

    /// Le sticker qu'un `templateId` de message désigne — `nil` s'il ne vient
    /// pas de ce catalogue (ou d'une version plus récente du web : la bulle
    /// sert alors le PNG joint).
    public static func sticker(forTemplateID templateID: String?) -> MeeSticker? {
        guard let templateID, templateID.hasPrefix(templatePrefix) else { return nil }
        return byID[String(templateID.dropFirst(templatePrefix.count))]
    }

    // MARK: - Les films (bundle ⇒ `MainActor`)

    /// Le film d'un sticker : un fichier `.lottie` (#10639), vectoriel, généré
    /// depuis le dessin du web par `apps/web/scripts/mee-ios-stickers.ts`. Les
    /// PIXELS dont ont besoin le PNG joint, la vignette, le canevas d'une story
    /// ou l'image publiée sont rasterisés à la demande (`LottieFilm`) ; la
    /// feuille et la bulle jouent le fichier lui-même (`MeeStickerFilmView`).
    @MainActor
    public static func fileURL(for sticker: MeeSticker) -> URL? {
        fileURL(id: sticker.id)
    }

    /// Le film d'un identifiant du catalogue — un personnage ou un Instant (#9069).
    @MainActor
    public static func fileURL(id: String) -> URL? {
        let name = "mee.\(id)"
        return Bundle.module.url(forResource: name, withExtension: filmExtension)
            ?? Bundle.module.url(forResource: name, withExtension: filmExtension, subdirectory: "MeeStickers")
    }

    public static let filmExtension = "lottie"

    /// La définition à laquelle les films étaient tournés, et à laquelle le
    /// PNG joint à l'envoi reste rendu : les clients qui le reçoivent n'ont
    /// rien vu changer.
    public static let filmPixelSize = 360

    /// La première image, à `filmPixelSize` — le PNG joint à l'envoi et
    /// l'image d'un sticker FIXE.
    @MainActor
    public static func stillImage(_ sticker: MeeSticker) -> UIImage? {
        stillImage(id: sticker.id)
    }

    @MainActor
    public static func stillImage(id: String) -> UIImage? {
        let key = "\(id)|\(filmPixelSize)" as NSString
        if let hit = stills.object(forKey: key) { return hit }
        guard let url = fileURL(id: id),
              let source = LottieFilm.loadNow(url: url),
              let image = LottieFilm.still(source, pixelSize: filmPixelSize) else { return nil }
        let still = UIImage(cgImage: image)
        stills.setObject(still, forKey: key, cost: image.bytesPerRow * image.height)
        return still
    }

    /// **La première image, réduite à la case** — la vignette d'une case
    /// pendant que son film se prépare. Le fichier est lu hors du fil
    /// principal ; seul le rendu d'UNE image y passe.
    @concurrent
    public static func still(at url: URL, maxPixelSize: Int) async -> UIImage? {
        let key = "\(url.lastPathComponent)|\(maxPixelSize)" as NSString
        if let hit = stills.object(forKey: key) { return hit }
        guard let source = await LottieFilm.load(url: url), !Task.isCancelled else { return nil }
        guard let image = await renderStill(source, pixelSize: maxPixelSize) else { return nil }
        let still = UIImage(cgImage: image)
        stills.setObject(still, forKey: key, cost: image.bytesPerRow * image.height)
        return still
    }

    @MainActor
    private static func renderStill(_ source: LottieFilmSource, pixelSize: Int) -> CGImage? {
        LottieFilm.still(source, pixelSize: pixelSize)
    }

    /// **Le film rasterisé, et RENDU à l'appelant.** La lecture se fait hors du
    /// fil principal, le rendu par lots qui lui rendent la main ; le relire
    /// ensuite dans le cache pouvait le trouver déjà évincé.
    /// `FilmEntry` est une valeur immuable : elle traverse les acteurs.
    @concurrent
    public static func film(at url: URL, maxPixelSize: Int) async -> FilmEntry? {
        guard !Task.isCancelled else { return nil }
        let key = cacheKey(url, maxPixelSize)
        if let hit = films.object(forKey: key) { return hit }
        guard let source = await LottieFilm.load(url: url), !Task.isCancelled,
              let entry = await rasterize(source, pixelSize: maxPixelSize, key: key) else { return nil }
        return entry
    }

    @MainActor
    private static func rasterize(_ source: LottieFilmSource, pixelSize: Int, key: NSString) async -> FilmEntry? {
        guard let decoded = await LottieFilm.decoded(source, pixelSize: pixelSize) else { return nil }
        return store(decoded, for: key)
    }

    /// **Le sticker sous une forme que TOUS les clients lisent** : un PNG
    /// animé (APNG), à `filmPixelSize`. C'est ce qui part quand un Mee animé
    /// est posé dans une story — téléversé et publié tel quel
    /// (`StoryViewModel+PublicationUpload`) : un `.lottie` n'y serait lu par
    /// personne.
    ///
    /// **Jamais pendant un geste** (#17040) : le film se rend par lots qui
    /// rendent la main au fil principal, et l'encodage se fait hors de lui.
    /// Le rendre d'un coup dans le toucher qui pose le Mee tenait le fil
    /// principal jusqu'à 1,09 s sur iPhone.
    @concurrent
    public static func animatedImageData(for sticker: MeeSticker) async -> Data? {
        guard sticker.animated, let url = await fileURL(for: sticker),
              let entry = await film(at: url, maxPixelSize: filmPixelSize),
              !Task.isCancelled else { return nil }
        return AnimatedImageEncoder.apng(entry.decoded)
    }

    private static func cacheKey(_ url: URL, _ maxPixelSize: Int) -> NSString {
        "\(url.lastPathComponent)|\(maxPixelSize)" as NSString
    }

    private static func store(_ decoded: AnimatedImageDecoder.Decoded, for key: NSString) -> FilmEntry {
        let entry = FilmEntry(decoded)
        films.setObject(entry, forKey: key, cost: decoded.frames.reduce(0) { $0 + $1.bytesPerRow * $1.height })
        return entry
    }

    /// `NSCache` est sûr entre fils (même choix que `StoryFilterProcessor`).
    /// La borne est en OCTETS, pas en nombre : un film de 60 images à 360 px
    /// pèse 31 Mo rasterisé, et vingt d'entre eux rempliraient la mémoire
    /// d'un iPhone.
    private nonisolated static let films: LockedCache<NSString, FilmEntry> = LockedCache({
        let cache = NSCache<NSString, FilmEntry>()
        cache.totalCostLimit = 96 * 1024 * 1024
        return cache
    }())

    private nonisolated static let stills: LockedCache<NSString, UIImage> = LockedCache({
        let cache = NSCache<NSString, UIImage>()
        cache.totalCostLimit = 24 * 1024 * 1024
        return cache
    }())

    /// `nonisolated deinit` : `NSCache` évince sur le fil qu'il choisit, et une
    /// deinit isolée au `MainActor` double-libère sur iOS 26.1 (voir
    /// `AnimatedImageMemo.Entry`).
    nonisolated public final class FilmEntry: @unchecked Sendable {
        public let decoded: AnimatedImageDecoder.Decoded
        init(_ decoded: AnimatedImageDecoder.Decoded) { self.decoded = decoded }
        nonisolated deinit {}
    }
}

// MARK: - Le titre et l'explication d'une intention

extension MeeSticker.Intent {

    /// Le titre de la section — les libellés du web, en sept langues.
    @MainActor
    public var title: String {
        switch self {
        case .bonjour: String(localized: "sticker.sheet.intent.bonjour.title", defaultValue: "Bonjour, merci", bundle: .module)
        case .amour: String(localized: "sticker.sheet.intent.amour.title", defaultValue: "Dire je t’aime", bundle: .module)
        case .fete: String(localized: "sticker.sheet.intent.fete.title", defaultValue: "Rire et fêter", bundle: .module)
        case .soutien: String(localized: "sticker.sheet.intent.soutien.title", defaultValue: "Consoler et soutenir", bundle: .module)
        case .rale: String(localized: "sticker.sheet.intent.rale.title", defaultValue: "Râler et bouder", bundle: .module)
        case .coupDeMou: String(localized: "sticker.sheet.intent.coup-de-mou.title", defaultValue: "Coup de mou", bundle: .module)
        case .surprise: String(localized: "sticker.sheet.intent.surprise.title", defaultValue: "Surprise et frisson", bundle: .module)
        case .quotidien: String(localized: "sticker.sheet.intent.quotidien.title", defaultValue: "Le quotidien", bundle: .module)
        case .humourNoir: String(localized: "sticker.sheet.intent.humour-noir.title", defaultValue: "Humour noir", bundle: .module)
        }
    }

    /// **Quand l'employer** — la phrase sous le titre.
    @MainActor
    public var hint: String {
        switch self {
        case .bonjour: String(localized: "sticker.sheet.intent.bonjour.hint", defaultValue: "Pour saluer, remercier, dire oui, s’excuser ou souhaiter bonne nuit", bundle: .module)
        case .amour: String(localized: "sticker.sheet.intent.amour.hint", defaultValue: "Pour un mot doux, un bisou, un câlin ou une déclaration", bundle: .module)
        case .fete: String(localized: "sticker.sheet.intent.fete.hint", defaultValue: "Pour une bonne nouvelle, un succès, un anniversaire ou un fou rire", bundle: .module)
        case .soutien: String(localized: "sticker.sheet.intent.soutien.hint", defaultValue: "Pour encourager, réconforter ou dire « je suis là »", bundle: .module)
        case .rale: String(localized: "sticker.sheet.intent.rale.hint", defaultValue: "Pour dire son agacement, sa colère, sa jalousie ou prendre ses distances", bundle: .module)
        case .coupDeMou: String(localized: "sticker.sheet.intent.coup-de-mou.hint", defaultValue: "Pour la tristesse, le chagrin, la fatigue ou l’envie de dormir", bundle: .module)
        case .surprise: String(localized: "sticker.sheet.intent.surprise.hint", defaultValue: "Pour l’étonnement, la peur, la gêne ou un « oups »", bundle: .module)
        case .quotidien: String(localized: "sticker.sheet.intent.quotidien.hint", defaultValue: "Pour dire ce qu’on fait : un café, un repas, le travail, la route, un retard", bundle: .module)
        case .humourNoir: String(localized: "sticker.sheet.intent.humour-noir.hint", defaultValue: "Pour rire de tout, même du pire : mort de rire, fantômes et pierres tombales", bundle: .module)
        }
    }
}

// MARK: - L'hôte qui ENVOIE un Mee

/// **L'onglet Mee & Meo n'existe que si un hôte sait envoyer le sticker**
/// (loi 4). La conversation l'injecte ; la scène d'une story, qui ne sait pas
/// poser un film, ne l'injecte pas — et la feuille n'y montre pas l'onglet,
/// au lieu de le montrer inerte.
public struct MeeStickerPickKey: EnvironmentKey {
    public static let defaultValue: ((MeeSticker) -> Void)? = nil
}

extension EnvironmentValues {
    public var meeStickerPick: ((MeeSticker) -> Void)? {
        get { self[MeeStickerPickKey.self] }
        set { self[MeeStickerPickKey.self] = newValue }
    }
}

extension View {
    public func meeStickersProvided(onPick: @escaping (MeeSticker) -> Void) -> some View {
        environment(\.meeStickerPick, onPick)
    }
}
