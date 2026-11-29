import Foundation
import MeeshySDK

extension OnboardingViewModel {
    // MARK: - Le crédit réel (#7908)

    func readScoreBaseline() async {
        guard let current = try? await progress.fetchProgress() else { return }
        knownScore = current.level.engagementScore
        servedElanFactor = Self.factor(current.elan)
    }

    /// Ce que le serveur a crédité pour un geste : l'écart entre deux lectures
    /// de la progression, élan compris. Tant que le crédit n'est pas visible,
    /// l'annonce retombe sur ce que `/me/onboarding` a SERVI pour ce geste
    /// (`stepRewards`), sinon sur le barème multiplié par l'élan servi — jamais
    /// le barème nu.
    func creditedPoints(weight: Int, served: Int?) async -> Int {
        let estimate = served ?? weight * servedElanFactor
        guard let before = knownScore else { return estimate }
        for attempt in 0..<Self.creditReadAttempts {
            if attempt > 0 { await pause(Self.creditReadDelay) }
            guard let current = try? await progress.fetchProgress() else { continue }
            let score = current.level.engagementScore
            guard score > before else { continue }
            knownScore = score
            servedElanFactor = Self.factor(current.elan)
            return score - before
        }
        knownScore = before + estimate
        return estimate
    }

    private static func factor(_ elan: APIEngagementProgress.Elan?) -> Int {
        max(1, Int((elan?.factor ?? 1).rounded()))
    }
}
