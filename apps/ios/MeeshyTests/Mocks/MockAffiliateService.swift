import Foundation
@testable import Meeshy
import MeeshySDK

final class MockAffiliateService: AffiliateServiceProviding, @unchecked Sendable {
    var listTokensResult: Result<[AffiliateToken], Error> = .success([])
    var fetchStatsResult: Result<AffiliateStats, Error> = .success(AffiliateStats())
    var fetchReferralCodeResult: Result<String, Error> = .success("ref_AISSA")

    var listTokensCallCount = 0
    var fetchStatsCallCount = 0
    var fetchReferralCodeCallCount = 0

    func listTokens(offset: Int, limit: Int) async throws -> [AffiliateToken] {
        listTokensCallCount += 1
        return try listTokensResult.get()
    }

    func fetchStats() async throws -> AffiliateStats {
        fetchStatsCallCount += 1
        return try fetchStatsResult.get()
    }

    func fetchReferralCode() async throws -> String {
        fetchReferralCodeCallCount += 1
        return try fetchReferralCodeResult.get()
    }

    func reset() {
        fetchReferralCodeResult = .success("ref_AISSA")
        fetchReferralCodeCallCount = 0
        listTokensResult = .success([])
        fetchStatsResult = .success(AffiliateStats())
        listTokensCallCount = 0
        fetchStatsCallCount = 0
    }
}
