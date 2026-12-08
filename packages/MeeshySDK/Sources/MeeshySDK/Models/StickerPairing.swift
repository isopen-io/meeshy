import Foundation

/// **Une moitié d'un sticker à deux (#22857).**
///
/// Le catalogue dit de chaque sticker s'il est une moitié (`u: { key, role }`,
/// `packages/shared/types/sticker-catalogue.ts`). `key` nomme le sticker entier
/// que deux moitiés composent ; `role` dit laquelle des deux c'est.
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

/// Ce que la loi d'appariement lit d'un message. `half` est nul pour tout ce
/// qui n'est pas une moitié : un texte, un sticker ordinaire, le sticker entier
/// d'un duo, un message supprimé.
public struct StickerPairingMessage: Equatable, Sendable {
    public let id: String
    public let senderId: String
    public let replyToId: String?
    public let half: StickerHalf?

    public init(id: String, senderId: String, replyToId: String?, half: StickerHalf?) {
        self.id = id
        self.senderId = senderId
        self.replyToId = replyToId
        self.half = half
    }
}

/// Ce qu'un message devient à l'écran.
public enum StickerPairing: Equatable, Sendable {
    /// Il n'est pas une moitié. (`none` côté TypeScript ; ce nom-ci évite `Optional.none`.)
    case ordinary
    /// Une moitié seule, qui attend le rôle `awaits`.
    case open(awaits: StickerHalf.Role)
    /// La moitié complétée par le message juste en dessous : elle disparaît dans la fusion.
    case absorbed(intoId: String)
    /// La moitié complétée plus loin : elle reste à sa place et renvoie à la fusion.
    case completed(byId: String)
    /// La moitié qui complète : c'est elle qui porte le sticker entier, signé de ses deux auteurs.
    case fusion(key: String, withId: String, authorA: String, authorB: String)
}

/// La moitié qu'un lecteur est invité à compléter, et le rôle qu'il doit
/// envoyer, EN RÉPONSE à `messageId`.
public struct AwaitedStickerHalf: Equatable, Sendable {
    public let messageId: String
    public let key: String
    public let role: StickerHalf.Role

    public init(messageId: String, key: String, role: StickerHalf.Role) {
        self.messageId = messageId
        self.key = key
        self.role = role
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
/// elle est une moitié du même duo, de l'autre rôle, d'une autre personne, et
/// qu'aucune fusion ne l'a déjà prise. Sinon la moitié reste ouverte.
public enum StickerPairingLaw {

    /// Au-delà de ce nombre de messages, une moitié restée seule n'est plus proposée à compléter.
    public static let defaultReach = 8

    /// L'appariement de chaque message, à la même place que le message.
    public static func resolve(_ messages: [StickerPairingMessage]) -> [StickerPairing] {
        let found = Self.pairs(in: messages)
        let earlierOfLater = found.reduce(into: [Int: Int]()) { $0[$1.later] = $1.earlier }
        let laterOfEarlier = found.reduce(into: [Int: Int]()) { $0[$1.earlier] = $1.later }
        return messages.enumerated().map { index, message in
            guard let half = message.half else { return StickerPairing.ordinary }
            if let earlier = earlierOfLater[index] {
                return fusion(earlier: messages[earlier], later: message, half: half)
            }
            guard let later = laterOfEarlier[index] else {
                return .open(awaits: half.role.complementary)
            }
            return later == index + 1
                ? .absorbed(intoId: messages[later].id)
                : .completed(byId: messages[later].id)
        }
    }

    /// La moitié la plus récente qu'une AUTRE personne a laissée ouverte, dans
    /// les `reach` derniers messages. Sa complémentaire se propose en premier et
    /// s'envoie en réponse à `messageId` : la fusion tient alors même si un autre
    /// message arrive entre-temps.
    public static func awaitedHalf(
        in messages: [StickerPairingMessage],
        viewerId: String,
        reach: Int = StickerPairingLaw.defaultReach
    ) -> AwaitedStickerHalf? {
        let pairings = resolve(messages)
        let from = max(0, messages.count - reach)
        for index in stride(from: messages.count - 1, through: from, by: -1) {
            let message = messages[index]
            guard case .open = pairings[index], message.senderId != viewerId, let half = message.half else {
                continue
            }
            return AwaitedStickerHalf(messageId: message.id, key: half.key, role: half.role.complementary)
        }
        return nil
    }

    private struct Pair {
        let earlier: Int
        let later: Int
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
                  completes(message, messages[earlier]),
                  !taken.contains(earlier)
            else { continue }
            taken.insert(earlier)
            taken.insert(later)
            found.append(Pair(earlier: earlier, later: later))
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

    private static func completes(_ later: StickerPairingMessage, _ earlier: StickerPairingMessage) -> Bool {
        guard let laterHalf = later.half, let earlierHalf = earlier.half else { return false }
        return earlierHalf.key == laterHalf.key
            && earlierHalf.role != laterHalf.role
            && earlier.senderId != later.senderId
    }

    private static func fusion(
        earlier: StickerPairingMessage,
        later: StickerPairingMessage,
        half: StickerHalf
    ) -> StickerPairing {
        let laterIsA = half.role == .a
        return .fusion(
            key: half.key,
            withId: earlier.id,
            authorA: laterIsA ? later.senderId : earlier.senderId,
            authorB: laterIsA ? earlier.senderId : later.senderId
        )
    }
}
