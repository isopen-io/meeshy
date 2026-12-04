import Combine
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

/// L'avancée du défi retenu (#21154, servie depuis #21145) : le total du groupe, MA part, la cible commune, fini ou
/// non, et le signe d'un contributeur d'un défi fini. Ni part d'autrui, ni classement, ni heure.
public struct GroupChallengeProgress: Codable, Sendable, Equatable, Hashable {
    public let total: Int
    public let mine: Int
    public let commonTarget: Int
    public let done: Bool
    public let sign: Bool

    public init(total: Int, mine: Int, commonTarget: Int, done: Bool, sign: Bool) {
        self.total = total
        self.mine = mine
        self.commonTarget = commonTarget
        self.done = done
        self.sign = sign
    }

    private enum CodingKeys: String, CodingKey {
        case total, mine, commonTarget, done, sign
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        total = try container.decode(Int.self, forKey: .total)
        mine = try container.decode(Int.self, forKey: .mine)
        commonTarget = try container.decode(Int.self, forKey: .commonTarget)
        done = try container.decode(Bool.self, forKey: .done)
        sign = try container.decode(Bool.self, forKey: .sign)
        guard total >= 0, mine >= 0, commonTarget >= 0 else {
            throw DecodingError.dataCorruptedError(forKey: .total, in: container, debugDescription: "avancée illisible")
        }
    }
}

/// La semaine du défi d'une conversation de groupe. Une proposition illisible est ÉCARTÉE ; une semaine sans clé,
/// sans drapeau, ou dont le défi choisi est illisible, est illisible. Une avancée illisible est ABSENTE : elle seule
/// s'efface (une passerelle d'avant #21145 n'en sert pas).
public struct GroupChallengeWeek: Codable, Sendable, Equatable {
    public let weekKey: String
    /// Un groupe d'au moins trois membres actifs : le seuil reste au serveur, le client ne le recompte pas.
    public let eligible: Bool
    public let proposals: [GroupChallengeOffer]
    public let chosen: GroupChallengeOffer?
    /// `nil` sans défi retenu, d'une passerelle d'avant #21145, ou illisible.
    public let progress: GroupChallengeProgress?

    public init(weekKey: String, eligible: Bool, proposals: [GroupChallengeOffer], chosen: GroupChallengeOffer?,
                progress: GroupChallengeProgress? = nil) {
        self.weekKey = weekKey
        self.eligible = eligible
        self.proposals = proposals
        self.chosen = chosen
        self.progress = progress
    }

    private enum CodingKeys: String, CodingKey {
        case weekKey, eligible, proposals, chosen, progress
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
        progress = try? container.decodeIfPresent(GroupChallengeProgress.self, forKey: .progress)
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

/// L'avancée telle qu'elle se montre sous le défi choisi : le groupe et MA part, chacun contre sa cible.
public struct GroupChallengeProgressView: Equatable, Sendable {
    public let total: Int
    public let commonTarget: Int
    public let mine: Int
    public let partTarget: Int
    /// La part remplie de la barre commune, entre 0 et 1.
    public let ratio: Double
    public let done: Bool
    /// Le signe d'un contributeur, et seulement d'un défi fini.
    public let sign: Bool

    public init(total: Int, commonTarget: Int, mine: Int, partTarget: Int, ratio: Double, done: Bool, sign: Bool) {
        self.total = total
        self.commonTarget = commonTarget
        self.mine = mine
        self.partTarget = partTarget
        self.ratio = ratio
        self.done = done
        self.sign = sign
    }
}

/// Ce que la section « Défi du groupe » montre : rien, les défis proposés, ou celui que le groupe a choisi et son
/// avancée (`nil` d'une passerelle qui ne la sert pas : le défi garde alors sa ligne de cibles).
public enum GroupChallengeView: Equatable, Sendable {
    case hidden
    case choose([GroupChallengeOffer])
    case chosen(GroupChallengeOffer, GroupChallengeProgressView?)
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
        if let chosen = week.chosen {
            return .chosen(chosen, week.progress.map { progressView($0, partTarget: chosen.partTarget) })
        }
        guard week.eligible, !week.proposals.isEmpty else { return .hidden }
        return .choose(week.proposals)
    }

    /// L'avancée du défi retenu, telle qu'elle se montre. Personne n'est nommé : aucune part d'autrui n'est servie,
    /// donc aucune ne peut se montrer ; le signe ne paraît qu'à qui a contribué, et seulement d'un défi fini.
    public static func progressView(_ progress: GroupChallengeProgress, partTarget: Int) -> GroupChallengeProgressView {
        let ratio: Double = progress.commonTarget > 0
            ? min(1, Double(progress.total) / Double(progress.commonTarget))
            : (progress.done ? 1 : 0)
        return GroupChallengeProgressView(
            total: progress.total, commonTarget: progress.commonTarget, mine: progress.mine, partTarget: partTarget,
            ratio: ratio, done: progress.done, sign: progress.done && progress.sign)
    }

    /// Le choix appliqué AVANT la réponse : le défi touché, avec les cibles que la semaine servie porte déjà, et une
    /// avancée à zéro — un geste ne compte qu'une fois le défi retenu. Une clé hors des proposés ne change rien.
    public static func withChosen(_ week: GroupChallengeWeek, templateKey: String) -> GroupChallengeWeek {
        guard let touched = week.proposals.first(where: { $0.key == templateKey }) else { return week }
        return GroupChallengeWeek(
            weekKey: week.weekKey,
            eligible: week.eligible,
            proposals: week.proposals,
            chosen: touched,
            progress: GroupChallengeProgress(
                total: 0, mine: 0, commonTarget: touched.commonTarget, done: false, sign: false)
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

// MARK: - L'avancée en direct (#21256, iso du web #21258 et d'Android #21257)

/// Ce qui fait relire la semaine d'UNE conversation, et la façon de l'écouter. Aucun état, aucun singleton : l'écran
/// passe son centre de notifications, son signal de reconnexion et ses deux lectures.
public enum GroupChallengeLive {

    /// L'annonce `group-challenge:progressed` de CETTE conversation, et chaque reconnexion de la socket — une avancée
    /// faite pendant la coupure n'a été annoncée à personne, comme le rattrapage du web (`CATCH_UP_FAMILIES`).
    /// L'annonce d'une autre conversation, ou un objet illisible, ne relit rien.
    public static func signals(
        conversationId: String,
        center: NotificationCenter,
        reconnect: AnyPublisher<Void, Never>
    ) -> AnyPublisher<Void, Never> {
        center.publisher(for: .groupChallengeProgressed)
            .compactMap { $0.object as? GroupChallengeProgressedEvent }
            .filter { $0.conversationId == conversationId }
            .map { _ in () }
            .merge(with: reconnect)
            .eraseToAnyPublisher()
    }

    /// Écoute AVANT la lecture d'ouverture, pour qu'une annonce arrivée pendant celle-ci ne se perde pas ; les annonces
    /// rapprochées se fondent en une relecture (le tampon garde la dernière). S'arrête avec la tâche qui l'appelle.
    @MainActor
    public static func follow(
        _ signals: AnyPublisher<Void, Never>,
        open: @MainActor () async -> Void,
        refresh: @MainActor () async -> Void
    ) async {
        let (stream, continuation) = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
        let subscription = signals.sink { _ in continuation.yield(()) }
        defer {
            subscription.cancel()
            continuation.finish()
        }
        await open()
        for await _ in stream {
            guard !Task.isCancelled else { return }
            await refresh()
        }
    }
}
