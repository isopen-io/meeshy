import Foundation

// MARK: - À la mesure de chacun (#9635, #21268)
//
// MIROIR de `MissionProfile`, `missionAvailableFor`, `missionTarget` et `drawnMissionOf`
// (`packages/shared/utils/game/missions.ts`). Avec un profil, l'objectif dérive de la moyenne quotidienne du geste :
// un compte peu actif commence au plancher du gabarit, un compte actif est poussé au-delà de sa moyenne selon la
// difficulté. Sans profil, l'objectif est `⌈ baseTarget × (1 + 0,3 × bande) ⌉`, borné.

/// L'habitude du compte qui mesure un geste : une opération créditée, et la part de cette opération qui compte.
public struct MissionHabit: Sendable, Equatable {
    /// La clé d'opération d'engagement (`content.text_message`, `tool.post_reaction`…).
    public let operation: String
    public let ratio: Double?

    public init(_ operation: String, ratio: Double? = nil) {
        self.operation = operation
        self.ratio = ratio
    }

    static let text = MissionHabit("content.text_message")
    /// Répondre dans des conversations distinctes : un message sur cinq.
    static let textShare = MissionHabit("content.text_message", ratio: 0.2)
}

/// Ce qu'un compte apporte au tirage : ce qu'il peut faire, et ce qu'il fait d'ordinaire (par jour, par opération).
public struct MissionProfile: Sendable, Equatable {
    public let capabilities: [MissionCapability]
    public let habits: [String: Double]

    public init(capabilities: [MissionCapability], habits: [String: Double]) {
        self.capabilities = capabilities
        self.habits = habits
    }

    /// Ce que le compte fait de cette opération par jour ; une valeur absente, négative ou non finie vaut 0.
    public func perDay(_ operation: String) -> Double {
        GameMissions.finite(habits[operation])
    }
}

public extension GameMissions {

    /// Le facteur appliqué à l'habitude du compte, par difficulté : une difficile pousse au-delà de la moyenne.
    static func habitFactor(_ difficulty: MissionDifficulty) -> Double {
        switch difficulty {
        case .easy: 0.5
        case .medium: 1
        case .hard: 1.25
        case .gold: 1.5
        }
    }

    /// Un gabarit que ce profil peut faire. Sans profil, tous.
    static func available(_ template: MissionTemplate, for profile: MissionProfile?) -> Bool {
        guard let profile else { return true }
        return template.requires.allSatisfy { profile.capabilities.contains($0) }
    }

    /// L'objectif d'un gabarit pour un compte, toujours borné par le plancher et le plafond du gabarit.
    static func target(_ template: MissionTemplate, difficulty: MissionDifficulty, level: Int,
                       profile: MissionProfile?) -> Int {
        guard let profile else {
            return clampTarget(template, objective(baseTarget: template.baseTarget, level: level))
        }
        guard let habit = template.habit else { return template.minTarget }
        let perDay = profile.perDay(habit.operation)
        let scaled = perDay * (habit.ratio ?? 1) * habitFactor(difficulty) * Double(10 + 3 * band(forLevel: level))
        return clampTarget(template, Int((scaled / 10 - 1e-9).rounded(.up)))
    }

    /// Une mission tirée sur ce gabarit, à cette difficulté, pour ce compte. `targetCap` (la mission personnelle) :
    /// l'objectif ne le dépasse pas, jamais sous le plancher du gabarit ; absent, le calibrage des missions du jour.
    static func drawnMission(_ template: MissionTemplate, difficulty: MissionDifficulty, level: Int, flameDays: Int,
                             profile: MissionProfile? = nil, targetCap: Int? = nil) -> DrawnMission {
        let level = min(scaleMaxLevel, max(GameLevels.minLevel, level))
        let calibrated = target(template, difficulty: difficulty, level: level, profile: profile)
        let capped = targetCap.map { max(template.minTarget, min(calibrated, $0)) } ?? calibrated
        return DrawnMission(
            difficulty: difficulty,
            templateKey: template.key,
            signal: template.signal,
            prism: template.prism,
            target: capped,
            reward: reward(basePoints: basePoints(for: difficulty) + template.unitPoints * capped, level: level,
                           flameDays: flameDays),
            glory: GameGlory.missionGlory(difficulty)
        )
    }

    /// Un compte positif et fini, sinon 0.
    static func finite(_ value: Double?) -> Double {
        guard let value, value.isFinite, value > 0 else { return 0 }
        return value
    }

    private static func clampTarget(_ template: MissionTemplate, _ target: Int) -> Int {
        min(template.maxTarget, max(template.minTarget, target))
    }
}
