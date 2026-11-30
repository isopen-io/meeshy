import Foundation

// MARK: - Le défi de groupe de la semaine (#17380, #21062, client iOS #21073)
//
// MIROIR de `packages/shared/types/game-group-challenge.ts` (le contrat) et de
// `apps/web/src/lib/view/group-challenge.ts` (la loi d'affichage). La loi du tirage,
// des cibles et des refus vit dans `packages/shared/utils/game/group-challenge.ts`
// et la passerelle l'applique : ce client lit, choisit, et ne recompte rien.
//
// Ce qui se sert ne nomme ni ne date personne : ni qui a choisi, ni quand.

/// Un défi tel qu'il se sert : sa clé, la part de chacun et la cible commune du groupe.
public struct GroupChallengeOffer: Codable, Sendable, Equatable, Hashable {
    public let key: String
    public let partTarget: Int
    public let commonTarget: Int

    public init(key: String, partTarget: Int, commonTarget: Int) {
        self.key = key
        self.partTarget = partTarget
        self.commonTarget = commonTarget
    }

    private enum CodingKeys: String, CodingKey {
        case key, partTarget, commonTarget
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        key = try container.decode(String.self, forKey: .key)
        partTarget = try container.decode(Int.self, forKey: .partTarget)
        commonTarget = try container.decode(Int.self, forKey: .commonTarget)
        guard !key.isEmpty, partTarget >= 0, commonTarget >= 0 else {
            throw DecodingError.dataCorruptedError(forKey: .key, in: container, debugDescription: "défi illisible")
        }
    }
}

/// La semaine du défi d'une conversation de groupe. Une proposition illisible est ÉCARTÉE ; une semaine sans clé,
/// sans drapeau, ou dont le défi choisi est illisible, est illisible.
public struct GroupChallengeWeek: Codable, Sendable, Equatable {
    public let weekKey: String
    /// Un groupe d'au moins trois membres actifs : le seuil reste au serveur, le client ne le recompte pas.
    public let eligible: Bool
    public let proposals: [GroupChallengeOffer]
    public let chosen: GroupChallengeOffer?

    public init(weekKey: String, eligible: Bool, proposals: [GroupChallengeOffer], chosen: GroupChallengeOffer?) {
        self.weekKey = weekKey
        self.eligible = eligible
        self.proposals = proposals
        self.chosen = chosen
    }

    private enum CodingKeys: String, CodingKey {
        case weekKey, eligible, proposals, chosen
    }

    private struct Lenient: Decodable {
        let offer: GroupChallengeOffer?
        init(from decoder: Decoder) throws {
            offer = try? GroupChallengeOffer(from: decoder)
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        weekKey = try container.decode(String.self, forKey: .weekKey)
        eligible = try container.decode(Bool.self, forKey: .eligible)
        chosen = try container.decodeIfPresent(GroupChallengeOffer.self, forKey: .chosen)
        let lenient: [Lenient] = (try? container.decodeIfPresent([Lenient].self, forKey: .proposals)) ?? []
        proposals = lenient.compactMap(\.offer)
    }
}

/// Pourquoi un choix est refusé — la `reason` que la passerelle pose à la racine de `GROUP_CHALLENGE_NOT_ALLOWED`.
public enum GroupChallengeRefusal: String, Sendable, Hashable, CaseIterable {
    /// Aussi pour une conversation inconnue : rien ne dit qu'elle existe.
    case notMember = "not-member"
    case notAGroup = "not-a-group"
    case alreadyChosen = "already-chosen"
    case notOffered = "not-offered"

    /// Le code de refus, hors de `GameErrorCode` : le contrat le tient dans sa propre table
    /// (`GAME_GROUP_CHALLENGE_ERROR_CODES`), que `GameRoutesTests` ne compare pas.
    public static let errorCode = "GROUP_CHALLENGE_NOT_ALLOWED"
}

/// Ce qu'un choix qui échoue dit : un refus du défi (avec sa raison, `nil` si ce client ne la connaît pas), ou
/// tout autre échec (réseau, 5xx, refus d'un autre code).
public enum GroupChallengeChoiceFailure: Equatable, Sendable {
    case refused(GroupChallengeRefusal?)
    case other

    public init(_ error: Error) {
        guard case MeeshyError.rejected(let rejection) = error, rejection.code == GroupChallengeRefusal.errorCode else {
            self = .other
            return
        }
        self = .refused(rejection.reason.flatMap(GroupChallengeRefusal.init(rawValue:)))
    }
}

public struct GroupChallengeChooseRequest: Encodable, Sendable, Equatable {
    public let requestId: String
    public let templateKey: String

    public init(requestId: String, templateKey: String) {
        self.requestId = requestId
        self.templateKey = templateKey
    }
}

/// Ce que la section « Défi du groupe » montre : rien, les défis proposés, ou celui que le groupe a choisi.
public enum GroupChallengeView: Equatable, Sendable {
    case hidden
    case choose([GroupChallengeOffer])
    case chosen(GroupChallengeOffer)
}

/// La loi d'affichage, pure : le miroir de `apps/web/src/lib/view/group-challenge.ts`.
public enum GameGroupChallengeLaw {
    /// Les types que la passerelle tient pour un groupe (`GROUP_CONVERSATION_TYPES` de `GroupChallengeService`).
    public static let groupTypes: Set<MeeshyConversation.ConversationType> = [.group, .public]

    /// Les clés de `GROUP_CHALLENGE_TEMPLATES` : un défi qu'un serveur plus récent servirait garde un nom générique.
    public static let namedTemplates: [String] = ["group-messages", "group-voice", "group-reactions", "group-prism"]

    /// On ne DEMANDE la semaine qu'à un membre inscrit, jeu visible, dans une conversation de groupe.
    public static func mayAsk(type: MeeshyConversation.ConversationType, signedIn: Bool, gameHidden: Bool) -> Bool {
        signedIn && !gameHidden && groupTypes.contains(type)
    }

    /// Le groupe a choisi ⇒ ce défi, même s'il est passé sous trois membres depuis : un choix tient toute la
    /// semaine. Sinon ses défis proposés, s'il est éligible et qu'il y en a.
    public static func view(of week: GroupChallengeWeek?) -> GroupChallengeView {
        guard let week else { return .hidden }
        if let chosen = week.chosen { return .chosen(chosen) }
        guard week.eligible, !week.proposals.isEmpty else { return .hidden }
        return .choose(week.proposals)
    }

    /// Le choix appliqué AVANT la réponse : le défi touché, avec les cibles que la semaine servie porte déjà.
    public static func withChosen(_ week: GroupChallengeWeek, templateKey: String) -> GroupChallengeWeek {
        GroupChallengeWeek(
            weekKey: week.weekKey,
            eligible: week.eligible,
            proposals: week.proposals,
            chosen: week.proposals.first { $0.key == templateKey } ?? week.chosen
        )
    }

    /// La clé connue d'un défi, ou `nil` pour un défi que ce client ne sait pas nommer.
    public static func namedTemplate(_ key: String) -> String? {
        namedTemplates.contains(key) ? key : nil
    }
}

// MARK: - Le service

/// La semaine et le choix du défi de groupe. Un QUATRIÈME protocole, pour la même raison que les autres : les
/// doubles de test existants n'ont pas à connaître ces routes, qu'un serveur antérieur à #21062 ne sert pas.
public protocol GameGroupChallengeServiceProviding: Sendable {
    func fetchGroupChallengeWeek(conversationId: String) async throws -> GroupChallengeWeek
    /// Le `requestId` se génère UNE fois par intention ; rejouer le même choix rend le même état.
    func chooseGroupChallenge(conversationId: String, templateKey: String, requestId: String) async throws -> GroupChallengeWeek
}
