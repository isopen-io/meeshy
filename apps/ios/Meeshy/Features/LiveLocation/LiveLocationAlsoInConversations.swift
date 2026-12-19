import Foundation
import MeeshySDK
import MeeshyUI

// MARK: - Le plan

/// **« Aussi dans nos conversations »** (#24832) : partager ma position avec des personnes poste aussi, dans notre
/// conversation privée avec chacune, la carte en direct pour la durée choisie. Un partage, un geste : la carte de la
/// personne et la carte du fil disent la même chose, et s'arrêtent ensemble.
///
/// Ce qui ne reçoit rien, et pourquoi :
/// - l'option coupée ;
/// - un POINT choisi à la main : il ne bouge pas, une carte « en direct » mentirait ;
/// - une personne que le partage n'a pas atteinte (refus de la passerelle) ;
/// - une conversation chiffrée de bout en bout : la position en direct y est refusée tant que #24660 n'est pas livrée,
///   par le même refus que partout (#13365), et la feuille le dit sous l'option.
enum LiveLocationAlsoInConversations {
    static let isOnByDefault = true

    /// Le plafond que la passerelle accepte pour la position en direct d'une conversation : « jusqu'à ce que j'arrête »
    /// y vaut huit heures.
    static let ceilingMinutes = 480

    enum Skip: Equatable {
        case optionOff
        case fixedPoint
        case nobodyReached
    }

    struct Plan: Equatable {
        let userIds: [String]
        let durationMinutes: Int
    }

    enum Decision: Equatable {
        case send(Plan)
        case skip(Skip)
    }

    static func durationMinutes(for term: SharedLocationShareTerm) -> Int {
        switch term {
        case .bounded(let duration): return min(duration.rawValue, ceilingMinutes)
        case .untilStopped: return ceilingMinutes
        }
    }

    /// `reached` : les personnes à qui le partage est parti, dans l'ordre du geste. `conversationOnly` : celles que la
    /// carte n'atteint pas (la plateforme, hors de mes cercles, #25032) — la conversation est leur SEUL chemin, donc
    /// l'option coupée ne les retient pas.
    static func decision(reached: [String], term: SharedLocationShareTerm, isOn: Bool, isFixedPoint: Bool,
                         conversationOnly: [String] = []) -> Decision {
        guard isOn || !conversationOnly.isEmpty else { return .skip(.optionOff) }
        guard !isFixedPoint else { return .skip(.fixedPoint) }
        var seen = Set<String>()
        let people = ((isOn ? reached : []) + conversationOnly).filter { seen.insert($0).inserted }
        guard !people.isEmpty else { return .skip(.nobodyReached) }
        return .send(Plan(userIds: people, durationMinutes: durationMinutes(for: term)))
    }

    /// Chaque personne du plan reçoit sa carte, l'une après l'autre ; le lien garde de quoi l'arrêter avec le partage.
    @MainActor
    static func run(_ plan: Plan, links: LiveLocationPeopleLinks = .shared,
                    send: (String, Int) async -> String? = { userId, minutes in
                        await LiveLocationDirectSend.run(to: userId, durationMinutes: minutes)
                    }) async {
        for userId in plan.userIds {
            guard let conversationId = await send(userId, plan.durationMinutes) else { continue }
            links.link(userId: userId, conversationId: conversationId)
        }
    }
}

// MARK: - L'arrêt lié

/// **Arrêter le partage avec une personne arrête la carte en direct qu'il a postée chez elle** (#24832). Le lien ne
/// vit qu'en mémoire, comme la position en direct qu'il désigne : l'app relancée n'a plus ni l'une ni l'autre à arrêter.
@MainActor
final class LiveLocationPeopleLinks {
    static let shared = LiveLocationPeopleLinks()

    private let sharer: ConversationLiveLocationSharing
    private var conversations: [String: String] = [:]

    init(sharer: ConversationLiveLocationSharing = ConversationLiveLocationSharer.shared) {
        self.sharer = sharer
    }

    nonisolated deinit {}

    func link(userId: String, conversationId: String) {
        conversations[userId] = conversationId
    }

    func conversation(for userId: String) -> String? {
        conversations[userId]
    }

    /// Une carte déjà terminée (échéance, arrêt depuis le fil) n'est pas rouverte : seul un partage en cours s'arrête.
    func stop(for userId: String) {
        guard let conversationId = conversations.removeValue(forKey: userId),
              sharer.shares[conversationId] != nil else { return }
        sharer.stop(conversationId: conversationId)
    }
}

// MARK: - Les mots

enum LiveLocationAlsoInConversationsCopy {
    static var title: String {
        String(localized: "locationMap.share.alsoInConversations", defaultValue: "Aussi dans nos conversations",
               bundle: .main)
    }

    static var note: MeeshyInfoNote {
        MeeshyInfoNote(
            question: String(localized: "locationMap.share.alsoInConversations.question",
                             defaultValue: "Qu'arrive-t-il dans nos conversations ?", bundle: .main),
            text: String(localized: "locationMap.share.alsoInConversations.answer",
                         defaultValue: "La carte en direct arrive dans vos conversations, sauf si elles sont chiffrées.",
                         bundle: .main)
        )
    }
}
