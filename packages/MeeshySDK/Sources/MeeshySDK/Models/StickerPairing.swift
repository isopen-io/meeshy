import Foundation

/// **Une moitié d'un sticker à deux (#22857).**
///
/// `key` nomme la COMBINAISON — les deux moitiés et le sticker entier que leur
/// réunion affiche ; `role` dit laquelle des deux moitiés c'est. Un sticker
/// porte une moitié par combinaison où il entre : la moitié d'un duo existant
/// peut être complétée par sa moitié d'origine ET par celle qu'un autre
/// créateur a dessinée pour elle (`packages/shared/utils/sticker-combinations.ts`).
public struct StickerHalf: Equatable, Hashable, Sendable, Codable {

    public enum Role: String, Sendable, Codable, CaseIterable {
        case a
        case b

        public var complementary: Role { self == .a ? .b : .a }
    }

    public let key: String
    public let role: Role

    public init(key: String, role: Role) {
        self.key = key
        self.role = role
    }
}

/// Ce que la loi d'appariement lit d'un message. `halves` est vide pour tout ce
/// qui n'est pas une moitié : un texte, un sticker ordinaire, le sticker entier
/// d'un duo, un message supprimé.
public struct StickerPairingMessage: Equatable, Sendable {
    public let id: String
    public let senderId: String
    public let replyToId: String?
    public let halves: [StickerHalf]

    public init(id: String, senderId: String, replyToId: String?, halves: [StickerHalf]) {
        self.id = id
        self.senderId = senderId
        self.replyToId = replyToId
        self.halves = halves
    }
}

/// Ce qu'un message devient à l'écran.
public enum StickerPairing: Equatable, Sendable {
    /// Il n'est pas une moitié. (`none` côté TypeScript ; ce nom-ci évite `Optional.none`.)
    case ordinary
    /// Une moitié seule, que l'une des moitiés `awaits` compléterait.
    case open(awaits: [StickerHalf])
    /// La moitié complétée par le message juste en dessous : elle disparaît dans la fusion.
    case absorbed(intoId: String)
    /// La moitié complétée plus loin : elle reste à sa place et renvoie à la fusion.
    case completed(byId: String)
    /// La moitié qui complète : c'est elle qui porte le sticker entier de la combinaison `key`, signé de ses deux auteurs.
    case fusion(key: String, withId: String, authorA: String, authorB: String)
}

/// La moitié qu'un lecteur est invité à compléter, et les moitiés qui la
/// complètent, à envoyer EN RÉPONSE à `messageId`.
public struct AwaitedStickerHalf: Equatable, Sendable {
    public let messageId: String
    public let complements: [StickerHalf]

    public init(messageId: String, complements: [StickerHalf]) {
        self.messageId = messageId
        self.complements = complements
    }
}

/// **La loi d'appariement des stickers à deux (#22857)** — deux moitiés envoyées
/// par deux personnes s'affichent comme UN sticker : leur fusion.
///
/// Miroir Swift de `resolveStickerPairings` et `awaitedStickerHalf`
/// (`packages/shared/utils/sticker-pairing.ts`) ; `StickerPairingVectorTests`
/// rejoue le fichier de vecteurs commun
/// (`packages/shared/fixtures/sticker-pairing/sticker-pairing.vectors.json`).
///
/// Rien ne voyage de plus sur le fil : l'appariement se DÉDUIT de la
/// conversation. Message par message, du plus ancien au plus récent, une moitié
/// désigne UNE candidate — le message auquel elle répond si elle répond à
/// quelque chose, sinon le message juste au-dessus. La candidate la complète si
/// les deux stickers partagent une combinaison, chacun dans un rôle, qu'ils
/// viennent de deux personnes, et qu'aucune fusion n'a déjà pris la candidate.
/// Si plusieurs combinaisons les réunissent, la plus petite clé l'emporte.
/// Sinon la moitié reste ouverte.
///
/// Le résultat ne dépend que de l'ENSEMBLE des moitiés d'un sticker, jamais de
/// l'ordre où elles sont déclarées. Les clés se comparent par leurs unités
/// UTF-16, comme `===` et `<` le font en TypeScript : l'égalité de `String` en
/// Swift confond deux encodages d'un même caractère, et son ordre range
/// autrement les caractères hors du plan de base.
public enum StickerPairingLaw {

    /// Au-delà de ce nombre de messages, une moitié restée seule n'est plus proposée à compléter.
    public static let defaultReach = 8

    /// Les moitiés qui compléteraient ce sticker : une par combinaison et par
    /// rôle, rangées par clé puis par rôle.
    public static func complements(of halves: [StickerHalf]) -> [StickerHalf] {
        let sorted = halves
            .map { StickerHalf(key: $0.key, role: $0.role.complementary) }
            .sorted(by: precedes)
        return sorted.enumerated().compactMap { index, half in
            index > 0 && same(sorted[index - 1], half) ? nil : half
        }
    }

    /// L'appariement de chaque message, à la même place que le message.
    public static func resolve(_ messages: [StickerPairingMessage]) -> [StickerPairing] {
        let found = Self.pairs(in: messages)
        let asLater = found.reduce(into: [Int: Pair]()) { $0[$1.later] = $1 }
        let asEarlier = found.reduce(into: [Int: Pair]()) { $0[$1.earlier] = $1 }
        return messages.enumerated().map { index, message in
            guard !message.halves.isEmpty else { return StickerPairing.ordinary }
            if let pair = asLater[index] {
                return fusion(earlier: messages[pair.earlier], later: message, pair: pair)
            }
            guard let pair = asEarlier[index] else {
                return .open(awaits: complements(of: message.halves))
            }
            return pair.later == index + 1
                ? .absorbed(intoId: messages[pair.later].id)
                : .completed(byId: messages[pair.later].id)
        }
    }

    /// La moitié la plus récente qu'une AUTRE personne a laissée ouverte, dans
    /// les `reach` derniers messages. Les stickers qui la complètent se
    /// proposent en premier, et celui qu'on choisit s'envoie en réponse à
    /// `messageId` : la fusion tient alors même si un autre message arrive
    /// entre-temps.
    public static func awaitedHalf(
        in messages: [StickerPairingMessage],
        viewerId: String,
        reach: Int = StickerPairingLaw.defaultReach
    ) -> AwaitedStickerHalf? {
        let pairings = resolve(messages)
        let from = max(0, messages.count - reach)
        for index in stride(from: messages.count - 1, through: from, by: -1) {
            let message = messages[index]
            guard case .open(let awaits) = pairings[index], message.senderId != viewerId else {
                continue
            }
            return AwaitedStickerHalf(messageId: message.id, complements: awaits)
        }
        return nil
    }

    private struct Pair {
        let earlier: Int
        let later: Int
        let key: String
        let earlierRole: StickerHalf.Role
    }

    private static func pairs(in messages: [StickerPairingMessage]) -> [Pair] {
        let indexById = Dictionary(
            messages.enumerated().map { ($0.element.id, $0.offset) },
            uniquingKeysWith: { _, last in last }
        )
        var taken = Set<Int>()
        var found: [Pair] = []
        for (later, message) in messages.enumerated() {
            guard let earlier = candidateIndex(of: later, in: messages, indexById: indexById),
                  let half = completedHalf(of: messages[earlier], by: message),
                  !taken.contains(earlier)
            else { continue }
            taken.insert(earlier)
            taken.insert(later)
            found.append(Pair(earlier: earlier, later: later, key: half.key, earlierRole: half.role))
        }
        return found
    }

    private static func candidateIndex(
        of index: Int,
        in messages: [StickerPairingMessage],
        indexById: [String: Int]
    ) -> Int? {
        guard let replyToId = messages[index].replyToId else {
            return index > 0 ? index - 1 : nil
        }
        guard let target = indexById[replyToId], target < index else { return nil }
        return target
    }

    /// La moitié de `earlier` par laquelle `later` le complète : la plus petite clé, le rôle `a` d'abord.
    private static func completedHalf(of earlier: StickerPairingMessage, by later: StickerPairingMessage) -> StickerHalf? {
        guard earlier.senderId != later.senderId else { return nil }
        return earlier.halves
            .filter { half in later.halves.contains { sameKey($0.key, half.key) && $0.role != half.role } }
            .min(by: precedes)
    }

    private static func fusion(
        earlier: StickerPairingMessage,
        later: StickerPairingMessage,
        pair: Pair
    ) -> StickerPairing {
        let earlierIsA = pair.earlierRole == .a
        return .fusion(
            key: pair.key,
            withId: earlier.id,
            authorA: earlierIsA ? earlier.senderId : later.senderId,
            authorB: earlierIsA ? later.senderId : earlier.senderId
        )
    }

    private static func sameKey(_ left: String, _ right: String) -> Bool {
        left.utf16.elementsEqual(right.utf16)
    }

    private static func same(_ left: StickerHalf, _ right: StickerHalf) -> Bool {
        sameKey(left.key, right.key) && left.role == right.role
    }

    private static func precedes(_ left: StickerHalf, _ right: StickerHalf) -> Bool {
        guard sameKey(left.key, right.key) else {
            return left.key.utf16.lexicographicallyPrecedes(right.key.utf16)
        }
        return left.role == .a && right.role == .b
    }
}
