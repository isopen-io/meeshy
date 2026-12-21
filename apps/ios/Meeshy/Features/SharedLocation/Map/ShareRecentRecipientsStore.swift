import Foundation
import MeeshySDK

@MainActor
protocol ShareRecentRecipientsProviding: AnyObject {
    func recent() -> [String]
    func record(_ userIds: [String])
}

final class ShareRecentRecipientsStore: ShareRecentRecipientsProviding {
    nonisolated deinit {}

    private let key: String?
    private let defaults: UserDefaults

    init(userId: String, defaults: UserDefaults = .standard) {
        self.key = userId.isEmpty ? nil : "sharedLocation.recentRecipients." + userId
        self.defaults = defaults
    }

    static func current() -> ShareRecentRecipientsStore {
        ShareRecentRecipientsStore(userId: AuthManager.shared.currentUser?.id ?? "")
    }

    func recent() -> [String] {
        guard let key else { return [] }
        return defaults.stringArray(forKey: key) ?? []
    }

    func record(_ userIds: [String]) {
        guard let key else { return }
        let next = ShareRecentRecipients.recorded(recent(), sent: userIds)
        guard next != recent() else { return }
        defaults.set(next, forKey: key)
    }
}
