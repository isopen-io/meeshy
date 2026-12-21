import Foundation

/// Un message du bloc, tel que l'appui long de la ligne de l'auteur le nomme
/// (#24913) : son début, et ce que sa loi (`MessageRowOffer`) lui permet.
struct FocalBlockMember: Equatable {
    let id: String
    let excerpt: String
    let canReply: Bool
    let canForward: Bool
}

/// Les deux verbes de la ligne de l'auteur qui visent un message du bloc.
enum FocalBlockVerb: Equatable {
    case reply, forward

    /// Répondre n'est qu'une icône ; seul Transférer porte sa légende.
    var showsLegend: Bool { self == .forward }
}

/// Une entrée de l'appui long : un message, ou « Tout » pour le bloc entier.
struct FocalBlockChoice: Equatable {
    let title: String
    let ids: [String]
}

/// **La ligne de l'auteur agit sur le BLOC qu'elle coiffe** (#24913).
///
/// Au toucher, Répondre et Transférer visent l'en-tête. À l'appui long, un menu
/// nomme chaque message du bloc par son début ; Transférer y ajoute « Tout »,
/// qui ouvre l'écran de partage avec le bloc. Un bloc d'un seul message n'a pas
/// de menu : l'appui long revient au toucher.
enum FocalAuthorBlock {
    /// Le début d'un message tient sur une ligne de menu.
    static let excerptLength = 48

    static var allTitle: String {
        String(localized: "focal.author.block.all", defaultValue: "Tout", bundle: .main)
    }

    static var accessibilityAllTitle: String {
        String(localized: "focal.author.block.a11y.forward_all", defaultValue: "Transférer tout le bloc", bundle: .main)
    }

    /// Un message sans texte ni pièce à nommer.
    static var untitled: String {
        String(localized: "focal.author.block.untitled", defaultValue: "Message", bundle: .main)
    }

    static func opensMenu(blockSize: Int) -> Bool { blockSize > 1 }

    /// Une seule ligne, sans blancs répétés, coupée d'un « … ».
    static func excerpt(_ text: String) -> String {
        let words = text.split(whereSeparator: { $0.isWhitespace || $0.isNewline })
        let line = words.joined(separator: " ")
        guard !line.isEmpty else { return untitled }
        guard line.count > excerptLength else { return line }
        return String(line.prefix(excerptLength - 1)) + "…"
    }

    /// Les entrées du menu, dans l'ordre du fil. « Tout » vient en tête de
    /// Transférer dès que deux messages au moins peuvent sortir ; il ne porte
    /// que ceux-là. On répond toujours à UN message.
    static func choices(_ verb: FocalBlockVerb, of members: [FocalBlockMember]) -> [FocalBlockChoice] {
        let allowed = members.filter { allows(verb, $0) }
        let each = allowed.map { FocalBlockChoice(title: $0.excerpt, ids: [$0.id]) }
        guard verb == .forward, allowed.count > 1 else { return each }
        return [FocalBlockChoice(title: allTitle, ids: allowed.map(\.id))] + each
    }

    /// Les mêmes entrées pour VoiceOver : le verbe dit avec le message.
    static func accessibilityChoices(_ verb: FocalBlockVerb, of members: [FocalBlockMember]) -> [FocalBlockChoice] {
        choices(verb, of: members).map { choice in
            guard choice.ids.count == 1 else { return FocalBlockChoice(title: accessibilityAllTitle, ids: choice.ids) }
            return FocalBlockChoice(title: String(format: accessibilityFormat(verb), choice.title), ids: choice.ids)
        }
    }

    /// Le titre du menu qui s'ouvre.
    static func menuTitle(_ verb: FocalBlockVerb) -> String {
        switch verb {
        case .reply: return String(localized: "focal.author.block.menu.reply", defaultValue: "Répondre à…", bundle: .main)
        case .forward: return String(localized: "focal.author.block.menu.forward", defaultValue: "Transférer…", bundle: .main)
        }
    }

    private static func allows(_ verb: FocalBlockVerb, _ member: FocalBlockMember) -> Bool {
        verb == .reply ? member.canReply : member.canForward
    }

    private static func accessibilityFormat(_ verb: FocalBlockVerb) -> String {
        switch verb {
        case .reply: return String(localized: "focal.author.block.a11y.reply", defaultValue: "Répondre à : %@", bundle: .main)
        case .forward: return String(localized: "focal.author.block.a11y.forward", defaultValue: "Transférer : %@", bundle: .main)
        }
    }
}

/// Ce que l'hôte remet à la ligne de l'auteur d'un bloc (#24913).
///
/// `size` est connu au montage : il décide seul si l'appui long ouvre un menu.
/// `members` n'est lu qu'à l'ouverture du menu ou par VoiceOver : un en-tête ne
/// paie pas le début de chaque message à chaque défilement.
struct FocalAuthorBlockOffer {
    let headId: String
    let size: Int
    let members: () -> [FocalBlockMember]
    let reply: (String) -> Void
    let forward: ([String]) -> Void

    var opensMenu: Bool { FocalAuthorBlock.opensMenu(blockSize: size) }

    /// Le toucher : l'en-tête du bloc.
    func performPrimary(_ verb: FocalBlockVerb) {
        perform(verb, ids: [headId])
    }

    func perform(_ verb: FocalBlockVerb, ids: [String]) {
        switch verb {
        case .reply: ids.first.map(reply)
        case .forward: if !ids.isEmpty { forward(ids) }
        }
    }
}
