import Foundation

// MARK: - Les Instants du catalogue écrivent leur donnée dans leur style (#23591)
//
// Les dessins du catalogue ont été livrés avec leur texte vectorisé. Le relevé
// (`apps/web/scripts/catalogue-instants.ts`, #23589) a relu chacune de leurs
// lignes : police, graisse, taille, ligne de base, interlettrage, peinture et
// transformation. Il a désigné celles qui portent la DONNÉE, au plus trois
// emplacements, et publié `/stickers/catalogue/instants-lignes.json`.
//
// Le client joue le dessin SANS ces lignes (l'étagère `films-instants`, #23590)
// et les RÉÉCRIT avec la valeur saisie, dans le même style.
//
// Miroir de `packages/shared/types/sticker-catalogue-instants.ts`.

/// Une couche de peinture d'une ligne. Une couche qui porte un trait ET un
/// remplissage est un halo : le trait se peint d'abord, aux joints ronds,
/// comme le dessin le déclare (`paint-order="stroke"`).
public struct StickerCatalogueInstantLayer: Decodable, Equatable, Sendable {
    public let fill: String?
    public let stroke: String?
    /// L'épaisseur du trait, en unités du dessin ; 0 sans trait.
    public let strokeWidth: Double
    public let opacity: Double

    public init(fill: String?, stroke: String?, strokeWidth: Double, opacity: Double) {
        self.fill = fill
        self.stroke = stroke
        self.strokeWidth = strokeWidth
        self.opacity = opacity
    }

    enum CodingKeys: String, CodingKey {
        case fill, stroke, opacity
        case strokeWidth = "sw"
    }
}

/// Une PARTIE de la valeur : les volets « 12 » et « 00 » de « 12:00 ».
public struct StickerCatalogueInstantPart: Decodable, Equatable, Sendable {
    public let separator: String
    public let index: Int

    public init(separator: String, index: Int) {
        self.separator = separator
        self.index = index
    }
}

/// Une ligne d'un dessin, telle que le relevé l'a lue.
public struct StickerCatalogueInstantLine: Decodable, Equatable, Sendable {
    /// L'emplacement que la ligne écrit ; `nil` pour une ligne fixe.
    public let slot: String?
    /// La donnée que l'emplacement porte (`heure`, `date`, `texte`…).
    public let datum: String
    /// Le texte du dessin : la valeur par défaut de l'emplacement.
    public let text: String
    public let part: StickerCatalogueInstantPart?
    /// La ligne est écrite en capitales : la valeur saisie l'est aussi.
    public let upper: Bool
    /// La clé de la police dans `fonts`.
    public let font: String
    public let size: Double
    /// Le centre de la ligne et sa ligne de base, dans le repère de la ligne.
    public let centreX: Double
    public let baseline: Double
    /// La largeur que la ligne occupait.
    public let width: Double
    public let letterSpacing: Double
    /// La transformation du repère de la ligne vers celui du dessin (`a b c d e f`).
    public let matrix: [Double]
    public let layers: [StickerCatalogueInstantLayer]
    /// La forme de l'heure que la ligne écrit, si ce ne sont pas des chiffres nus (#23607).
    public let form: StickerCatalogueInstantForm?
    /// Sa part du texte réparti, si le texte saisi court sur plusieurs lignes (#23609).
    public let flow: StickerCatalogueInstantFlow?

    enum CodingKeys: String, CodingKey {
        case slot, datum, text, part, font, size, layers, form, flow
        case upper = "up"
        case centreX = "x"
        case baseline = "y"
        case width = "w"
        case letterSpacing = "ls"
        case matrix = "m"
    }

    public init(from decoder: any Decoder) throws {
        let row = try decoder.container(keyedBy: CodingKeys.self)
        self.slot = try row.decodeIfPresent(String.self, forKey: .slot)
        self.datum = try row.decode(String.self, forKey: .datum)
        self.text = try row.decode(String.self, forKey: .text)
        self.part = try row.decodeIfPresent(StickerCatalogueInstantPart.self, forKey: .part)
        self.upper = try row.decodeIfPresent(Bool.self, forKey: .upper) ?? false
        self.font = try row.decode(String.self, forKey: .font)
        self.size = try row.decode(Double.self, forKey: .size)
        self.centreX = try row.decode(Double.self, forKey: .centreX)
        self.baseline = try row.decode(Double.self, forKey: .baseline)
        self.width = try row.decode(Double.self, forKey: .width)
        self.letterSpacing = try row.decodeIfPresent(Double.self, forKey: .letterSpacing) ?? 0
        let matrix = try row.decode([Double].self, forKey: .matrix)
        guard matrix.count == 6, matrix.allSatisfy(\.isFinite), size > 0 else {
            throw DecodingError.dataCorruptedError(forKey: .matrix, in: row, debugDescription: "ligne illisible")
        }
        self.matrix = matrix
        self.layers = try row.decode([StickerCatalogueInstantLayer].self, forKey: .layers)
        self.form = try row.decodeIfPresent(StickerCatalogueInstantForm.self, forKey: .form)
        self.flow = try row.decodeIfPresent(StickerCatalogueInstantFlow.self, forKey: .flow)
    }

    /// Ce que la ligne écrit : la valeur de son emplacement (ou sa partie),
    /// sinon le texte du dessin. Miroir de `catalogueInstantLineText()`.
    public func shown(in slots: [String: String]) -> String {
        guard let slot, let value = slots[slot], !value.trimmed.isEmpty else { return text }
        if let flow { return Self.clipped(flow.piece(of: value), upper: upper) }
        if let form {
            guard let shaped = form.text(for: value) else { return text }
            return upper ? shaped.uppercased() : shaped
        }
        guard let part else { return Self.clipped(value, upper: upper) }
        let pieces = value.trimmed.components(separatedBy: part.separator)
        return pieces.count > part.index ? Self.clipped(pieces[part.index], upper: upper) : text
    }

    /// La taille à laquelle écrire une valeur dont la largeur, à la taille du
    /// dessin, est `natural`. Miroir de `catalogueInstantFittedSize()`.
    public func fittedSize(natural: Double) -> Double {
        let room = max(width, 1) * StickerCatalogueInstant.slack
        guard natural > room else { return size }
        return size * max(StickerCatalogueInstant.minScale, room / natural)
    }

    static func clipped(_ value: String, upper: Bool) -> String {
        let trimmed = upper ? value.trimmed.uppercased() : value.trimmed
        let scalars = Array(trimmed.unicodeScalars)
        guard scalars.count > StickerVivant.maxLength else { return trimmed }
        var kept = String.UnicodeScalarView(scalars.prefix(StickerVivant.maxLength - 1))
        while let last = kept.last, CharacterSet.whitespacesAndNewlines.contains(last) { kept.removeLast() }
        return String(kept) + "…"
    }
}

/// Une police servie à côté des dessins. Les fichiers sont publiés INTACTS
/// (licence OFL : une version modifiée ne garde pas son nom) ; une police
/// variable reçoit sa graisse par l'axe `wght` au moment d'écrire.
public struct StickerCatalogueInstantFont: Decodable, Equatable, Sendable {
    /// Le chemin du fichier sous `/stickers/catalogue/`.
    public let file: String
    public let weight: Double?

    public init(file: String, weight: Double?) {
        self.file = file
        self.weight = weight
    }

    /// Le nom du fichier, seul segment admis : `a-z`, `0-9`, `-` et `.ttf`.
    public var fileName: String? {
        guard file.hasPrefix("fonts/") else { return nil }
        let name = String(file.dropFirst("fonts/".count))
        guard name.hasSuffix(".ttf"),
              StickerCatalogueTemplate.isSegment(Substring(name.dropLast(".ttf".count))) else { return nil }
        return name
    }

    public var path: String? { fileName.map { "/stickers/catalogue/fonts/\($0)" } }
}

/// Un emplacement d'un dessin, avec sa donnée et sa valeur par défaut.
public struct StickerCatalogueInstantSlot: Equatable, Sendable {
    public let slot: String
    public let datum: String
    public let text: String
}

/// Un dessin du catalogue qui écrit sa donnée.
public struct StickerCatalogueInstant: Decodable, Equatable, Sendable {
    public static let path = "/stickers/catalogue/instants-lignes.json"
    public static let supportedVersion = 1
    /// Les emplacements voyagent sous `ligne.1`, `ligne.2`, `ligne.3`.
    public static let linePrefix = "ligne."
    /// Une valeur plus longue que le dessin rétrécit jusqu'à cette fraction de sa taille, puis se coupe.
    public static let minScale = 0.55
    /// La place qu'une valeur peut prendre au-delà de la largeur d'origine.
    public static let slack = 1.15

    /// L'empreinte du SVG relevé.
    public let source: String
    public let lines: [StickerCatalogueInstantLine]
    /// Le cadran, si le dessin montre l'heure par des aiguilles (#23606).
    public let clock: StickerCatalogueInstantClock?
    /// L'afficheur, si le dessin montre l'heure par des segments (#23630).
    public let display: StickerCatalogueInstantDisplay?
    /// La jauge, si le dessin montre sa valeur par une pièce graduée (#23532) : son film sans donnée n'a plus
    /// cette pièce, le client la pose à la valeur écrite. Une jauge illisible se retire, le dessin reste.
    public let gauge: StickerValueGauge?

    enum CodingKeys: String, CodingKey {
        case source = "src"
        case lines, clock, display, gauge
    }

    public init(from decoder: any Decoder) throws {
        let row = try decoder.container(keyedBy: CodingKeys.self)
        source = try row.decode(String.self, forKey: .source)
        lines = try row.decode([StickerCatalogueInstantLine].self, forKey: .lines)
        clock = try row.decodeIfPresent(StickerCatalogueInstantClock.self, forKey: .clock)
        display = try row.decodeIfPresent(StickerCatalogueInstantDisplay.self, forKey: .display)
        gauge = (try? row.decodeIfPresent(StickerJSONValue.self, forKey: .gauge)).flatMap { StickerValueGauge(json: $0) }
    }

    /// La jauge posée à la valeur de son emplacement : celle saisie, sinon celle que le dessin écrit ; `nil`
    /// sans jauge, ou quand le texte ne dit aucune valeur.
    public func gaugePose(_ slots: [String: String]) -> StickerGaugePose? {
        guard let gauge else { return nil }
        let typed = slots[gauge.slot]?.trimmed ?? ""
        let text = typed.isEmpty ? self.slots.first(where: { $0.slot == gauge.slot })?.text : typed
        return text.flatMap { gauge.pose(for: $0) }
    }

    /// Les emplacements du dessin, dans l'ordre, le cadran ou l'afficheur en dernier. Les
    /// volets d'une même valeur se rejoignent par leur séparateur.
    public var slots: [StickerCatalogueInstantSlot] {
        let written: [StickerCatalogueInstantSlot] = lines.reduce(into: []) {
            (slots: inout [StickerCatalogueInstantSlot], line: StickerCatalogueInstantLine) in
            guard let slot = line.slot, !slots.contains(where: { $0.slot == slot }) else { return }
            slots.append(StickerCatalogueInstantSlot(slot: slot, datum: line.datum, text: writtenText(of: line, in: slot)))
        }
        let clockSlot: (slot: String, text: String)? = clock.map { (slot: $0.slot, text: $0.text) }
        let displaySlot: (slot: String, text: String)? = display.map { (slot: $0.slot, text: $0.text) }
        let drawn: [(slot: String, text: String)] = [clockSlot, displaySlot].compactMap { $0 }
        return drawn.reduce(written) {
            (slots: [StickerCatalogueInstantSlot], shown: (slot: String, text: String)) -> [StickerCatalogueInstantSlot] in
            guard !slots.contains(where: { $0.slot == shown.slot }) else { return slots }
            return slots + [StickerCatalogueInstantSlot(slot: shown.slot, datum: StickerInstantData.heure.rawValue, text: shown.text)]
        }
    }

    /// Ce qu'écrit l'emplacement de cette ligne : sa forme, ses lignes coulées, ses volets rejoints, ou son texte.
    private func writtenText(of line: StickerCatalogueInstantLine, in slot: String) -> String {
        if let value = line.form?.value { return value }
        let parts: [String] = lines.filter { $0.slot == slot }.map(\.text)
        if line.flow != nil { return parts.joined(separator: " ") }
        if let part = line.part { return parts.joined(separator: part.separator) }
        return line.text
    }

    /// Un message à réécrire par-dessus le film sans donnée : il porte une ligne, ou il est parti en direct.
    /// Sans l'un ni l'autre, le film du catalogue, qui écrit déjà son texte d'origine, suffit ; un message de
    /// l'ancienne plaque garde sa plaque.
    public static func writes(_ slots: [String: String]) -> Bool {
        guard StickerInstantPlate.of(slots).isEmpty else { return false }
        return slots.contains { $0.key.hasPrefix(linePrefix) && !$0.value.trimmed.isEmpty } || StickerLive.of(slots) != nil
    }

    /// Ce message porte-t-il une valeur pour un des emplacements de ce dessin ?
    public func isWritten(by slots: [String: String]) -> Bool {
        self.slots.contains { slots[$0.slot]?.trimmed.isEmpty == false }
    }

    /// La donnée qui porte le marqueur du direct, si le dessin écrit une donnée de l'horloge (l'heure d'abord).
    public var livable: StickerInstantData? {
        StickerLive.clock.first { datum in slots.contains { $0.datum == datum.rawValue } }
    }

    /// Les données de l'horloge que ce dessin écrit : celles que le lecteur réécrit en direct (#23810).
    public var refreshed: [StickerInstantData] {
        StickerLive.refreshed(in: slots.compactMap { StickerInstantData(rawValue: $0.datum) })
    }

    /// L'emplacement qu'écrit une donnée : le PREMIER qui la porte. Une valeur
    /// saisie ne se recopie pas dans toutes les lignes d'un même dessin.
    public func slot(of datum: StickerInstantData) -> String? {
        slots.first { $0.datum == datum.rawValue }?.slot
    }

    /// **Ce qui PART au fil** : chaque valeur saisie dans l'emplacement de sa
    /// donnée, coupée comme la ligne la coupe ; et, s'il part EN DIRECT, le
    /// marqueur et le fuseau (`StickerLive`). Une valeur égale au texte du
    /// dessin ne part pas : le dessin l'écrit déjà.
    public func sentSlots(typed: [StickerInstantData: String], live: StickerLive? = nil) -> [String: String] {
        let written: [(String, String)] = slots.compactMap { slot in
            guard let datum = StickerInstantData(rawValue: slot.datum), self.slot(of: datum) == slot.slot,
                  let value = typed[datum]?.trimmed, !value.isEmpty, value != slot.text else { return nil }
            return (slot.slot, StickerCatalogueInstantLine.clipped(value, upper: false))
        }
        let direct = live.flatMap { $0.datum == livable ? StickerLive.slots($0.datum, timeZoneID: $0.timeZoneID) : nil } ?? [:]
        return Dictionary(written, uniquingKeysWith: { first, _ in first }).merging(direct) { _, live in live }
    }

    /// Ce que le lecteur montre : les emplacements reçus, l'emplacement qui vit
    /// réécrit à `now` quand il est parti en direct.
    public func shownSlots(_ received: [String: String], liveText: String?) -> [String: String] {
        guard let liveText, let livable else { return received }
        return shownSlots(received, liveTexts: [livable: liveText])
    }

    /// Ce que le lecteur montre d'un Instant en direct (#23810) : chaque donnée de
    /// l'horloge réécrite dans le premier emplacement qui la porte.
    public func shownSlots(_ received: [String: String], liveTexts: [StickerInstantData: String]) -> [String: String] {
        let fresh = liveTexts.compactMap { datum, text in slot(of: datum).map { ($0, text) } }
        return received.merging(Dictionary(fresh, uniquingKeysWith: { first, _ in first })) { _, now in now }
    }
}

/// `instants-lignes.json` : les dessins qui écrivent leur donnée, et leurs polices.
///
/// La lecture est tolérante ENTRÉE PAR ENTRÉE : un dessin illisible, ou qui
/// cite une police absente, est retiré seul. Une version inconnue retire tout.
public struct StickerCatalogueInstantIndex: Equatable, Sendable {
    /// Le côté du dessin.
    public let box: Double
    public let fonts: [String: StickerCatalogueInstantFont]
    private let items: [String: StickerCatalogueInstant]
    /// Les échelles, par famille (`fait-main.batterie-pile`) ; vide pour un index d'avant #23608.
    public let scales: [String: StickerCatalogueInstantScale]

    public init?(data: Data) {
        guard let head = try? JSONDecoder().decode(Head.self, from: data),
              head.v == StickerCatalogueInstant.supportedVersion, head.box > 0 else { return nil }
        let fonts = head.fonts.compactMapValues { $0.value }.filter { $0.value.fileName != nil }
        self.box = head.box
        self.fonts = fonts
        let items = head.items.compactMapValues { lossy -> StickerCatalogueInstant? in
            guard let instant = lossy.value, !instant.slots.isEmpty,
                  instant.lines.allSatisfy({ fonts[$0.font] != nil }) else { return nil }
            return instant
        }
        self.items = items
        self.scales = (head.scales ?? [:]).compactMapValues { lossy -> StickerCatalogueInstantScale? in
            guard let scale = lossy.value, !scale.steps.isEmpty,
                  scale.steps.allSatisfy({ items[$0.id] != nil }) else { return nil }
            return scale
        }
    }

    /// **Le dessin qui montre cette valeur** (#23608) : dans l'échelle du sticker,
    /// le palier de la valeur reçue ; sans échelle, sans valeur, ou avec une
    /// valeur qu'aucun palier ne dit, le sticker lui-même. C'est le LECTEUR qui
    /// l'applique, au rendu. Miroir de `catalogueInstantDrawn()`.
    public func drawnTemplateId(_ templateId: String, slots: [String: String]) -> String {
        guard let template = StickerCatalogueTemplate(templateId: templateId) else { return templateId }
        let key = "\(template.directory).\(template.name)"
        guard let scale = scales.values.first(where: { $0.steps.contains { $0.id == key } }),
              let value = slots[scale.slot], !value.trimmed.isEmpty,
              let step = scale.step(for: value),
              let drawn = StickerCatalogueTemplate(templateId: StickerCatalogueTemplate.prefix + step.id) else { return templateId }
        return drawn.templateId
    }

    /// L'Instant de ce sticker du catalogue, ou `nil` s'il n'écrit rien.
    public func instant(for template: StickerCatalogueTemplate) -> StickerCatalogueInstant? {
        items["\(template.directory).\(template.name)"]
    }

    public func instant(forTemplateId templateId: String?) -> StickerCatalogueInstant? {
        StickerCatalogueTemplate(templateId: templateId).flatMap { instant(for: $0) }
    }

    public var count: Int { items.count }

    private struct Head: Decodable {
        let v: Int
        let box: Double
        let fonts: [String: Lossy<StickerCatalogueInstantFont>]
        let items: [String: Lossy<StickerCatalogueInstant>]
        let scales: [String: Lossy<StickerCatalogueInstantScale>]?
    }

    private struct Lossy<Value: Decodable>: Decodable {
        let value: Value?
        init(from decoder: any Decoder) throws {
            value = try? Value(from: decoder)
        }
    }
}

private extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
