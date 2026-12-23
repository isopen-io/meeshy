import Foundation

/// Une entrée d'un fil de commentaires : son texte (« Auteur : texte ») et son
/// niveau d'imbrication — 0 pour la racine, 1 pour une réponse, etc.
public struct MessageCardThreadLine: Equatable, Sendable {
    public let text: String
    public let level: Int
    /// Qui parle et ce qu'il dit, quand la ligne les connaît — `nil` : un pli (« +N réponses »).
    public let author: String?
    public let words: String
    /// Le pseudo de qui parle, quand on le connaît.
    public let handle: String?
    /// La ligne est la réponse visée : son nom suit le traitement de la réponse, les autres celui de la citation.
    public let isReply: Bool
    /// Le masque du nom : `author` n'est alors que le mot du catalogue (#26087).
    public let mask: ImagerNameMask?

    public init(text: String, level: Int) {
        self.init(author: nil, words: text, level: level)
    }

    public init(author: String?, words: String, level: Int, handle: String? = nil, isReply: Bool = false, mask: ImagerNameMask? = nil) {
        self.handle = handle
        self.isReply = isReply
        self.mask = mask
        self.author = author
        self.words = words
        self.text = author.map { words.isEmpty ? $0 : "\($0) : \(words)" } ?? words
        self.level = min(MessageCardThread.maxLevel, max(0, level))
    }

    func saying(_ words: String) -> MessageCardThreadLine {
        MessageCardThreadLine(author: author, words: words, level: level, handle: handle, isReply: isReply, mask: mask)
    }
}

/// **L'IMBRICATION D'UN FIL SUR LA CARTE** (#10915) — LOIS PURES, miroir de
/// `apps/web/src/lib/export/message-card-thread.ts`.
///
/// Une réponse se lit RETIRÉE sous sa racine : chaque niveau décale le texte de
/// `indent`, et une ligne de SÉPARATION précède chaque entrée de niveau ≥ 1.
/// Cette séparation est celle que le template configure déjà
/// (`MessageCardTemplateID.link` : orbite, filet, guillemets, flèche, fil,
/// bulles, silence) — pas de barre propre au fil. Elle est dessinée au retrait
/// du niveau, sur `separatorWidth(level:)`, dans une ligne de texte vide qui
/// donne aussi l'air entre deux entrées. Au-delà de `maxLevel` niveaux on ne
/// creuse plus. Le texte d'un niveau est coupé dans la largeur qui RESTE
/// (`minimumWidth` au moins).
public enum MessageCardThread {

    public static let indent: Double = 44
    public static let maxLevel: Int = 3
    public static let minimumWidth: Double = 240
    /// La longueur de la séparation d'une entrée de niveau 1 ; elle décroît d'un `indent` par niveau.
    public static let separatorLength: Double = 160

    /// Une ligne peinte : son texte, son niveau, et si elle porte la séparation (texte vide).
    public struct Row: Equatable, Sendable {
        public let text: String
        public let level: Int
        public let separator: Bool
        /// Le nom masqué qui ouvre la ligne — `nil` : la ligne s'écrit en clair.
        public var name: ImagerPaintedName?
    }

    /// Les lignes peintes d'un fil : chaque entrée coupée dans la largeur qui reste à son niveau,
    /// précédée d'une ligne de séparation dès le niveau 1.
    public static func rows(of lines: [MessageCardThreadLine], width: Double, font: MessageCardFont, measure: MessageCardMeasure) -> [Row] {
        lines.flatMap { line -> [Row] in
            let room = max(minimumWidth, width - Double(line.level) * indent)
            let masked = line.mask.flatMap { mask in line.author.map { ImagerPaintedName(text: $0, mask: mask) } }
            let body = MessageCardText.wrap(line.text, maxWidth: room, font: font, measure: measure).enumerated().map { index, text in
                Row(text: text, level: line.level, separator: false, name: index == 0 ? masked : nil)
            }
            return line.level > 0 ? [Row(text: "", level: line.level, separator: true)] + body : body
        }
    }

    /// Le retrait d'un niveau, du bord de départ du bloc.
    public static func shift(level: Int) -> Double {
        Double(min(maxLevel, max(0, level))) * indent
    }

    /// La longueur de la séparation d'un niveau : `separatorLength − (niveau − 1) × indent`, au moins `indent`.
    public static func separatorWidth(level: Int) -> Double {
        max(indent, separatorLength - Double(max(1, level) - 1) * indent)
    }
}
