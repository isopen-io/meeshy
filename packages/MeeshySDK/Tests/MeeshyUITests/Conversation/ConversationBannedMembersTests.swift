import XCTest
@testable import MeeshySDK
@testable import MeeshyUI

/// #23697 — le modérateur iOS lit la liste des bannis SERVIE par la passerelle
/// (`GET …/participants/banned`) et lève un bannissement depuis elle, au lieu
/// de ne pouvoir le faire que dans la seconde qui suit le ban.
@MainActor
final class ConversationBannedMembersTests: XCTestCase {

    private let ada = BannedParticipant(participantId: "p-ada", userId: "u-ada", displayName: "Ada", canLift: true)
    private let guest = BannedParticipant(participantId: "p-guest", displayName: "Invité", canLift: true)
    private let boss = BannedParticipant(participantId: "p-boss", userId: "u-boss", displayName: "Boss", role: .admin, canLift: false)

    private func makeSUT(role: MemberRole, service: BanListConversationService) -> ConversationSettingsViewModel {
        ConversationSettingsViewModel(
            conversation: MeeshyConversation(id: "conv-1", identifier: "conv-1", type: .group),
            currentUserRole: role,
            imageUploader: UserService.shared,
            conversationService: service
        )
    }

    func test_loadBannedParticipants_moderator_showsTheServedList() async {
        let service = BanListConversationService(banned: [ada, guest, boss])
        let sut = makeSUT(role: .moderator, service: service)

        await sut.loadBannedParticipants()

        XCTAssertEqual(sut.bannedParticipants.map(\.id), ["p-ada", "p-guest", "p-boss"])
        XCTAssertEqual(service.listCalls, 1)
    }

    func test_loadBannedParticipants_member_neverAsks() async {
        let service = BanListConversationService(banned: [ada])
        let sut = makeSUT(role: .member, service: service)

        await sut.loadBannedParticipants()

        XCTAssertFalse(sut.canListBans)
        XCTAssertTrue(sut.bannedParticipants.isEmpty)
        XCTAssertEqual(service.listCalls, 0)
    }

    func test_loadBannedParticipants_failure_keepsTheShownListWithoutAlert() async {
        let service = BanListConversationService(banned: [ada])
        let sut = makeSUT(role: .moderator, service: service)
        await sut.loadBannedParticipants()

        service.listError = MeeshyError.network(.timeout)
        await sut.loadBannedParticipants()

        XCTAssertEqual(sut.bannedParticipants.map(\.id), ["p-ada"])
        XCTAssertFalse(sut.showError)
    }

    func test_liftBan_visitor_targetsItsParticipantRow_andRereadsTheList() async {
        let service = BanListConversationService(banned: [ada, guest])
        let sut = makeSUT(role: .moderator, service: service)
        await sut.loadBannedParticipants()
        service.banned = [ada]

        await sut.liftBan(guest)

        XCTAssertEqual(service.unbanKeys, ["p-guest"])
        XCTAssertEqual(sut.bannedParticipants.map(\.id), ["p-ada"])
        XCTAssertFalse(sut.showError)
    }

    func test_liftBan_leavesTheListBeforeTheAnswer() async {
        let service = BanListConversationService(banned: [ada, guest])
        let sut = makeSUT(role: .moderator, service: service)
        await sut.loadBannedParticipants()
        let shownDuringTheCall = ShownDuringTheCall()
        service.onUnban = { shownDuringTheCall.ids = sut.bannedParticipants.map(\.id) }

        await sut.liftBan(ada)

        XCTAssertEqual(service.unbanKeys, ["p-ada"])
        XCTAssertEqual(shownDuringTheCall.ids, ["p-guest"])
    }

    func test_liftBan_refused_putsThePersonBackAtItsPlace() async {
        let service = BanListConversationService(banned: [ada, guest, boss])
        let sut = makeSUT(role: .moderator, service: service)
        await sut.loadBannedParticipants()
        service.unbanError = MeeshyError.forbidden(reason: nil, body: nil)

        await sut.liftBan(guest)

        XCTAssertEqual(sut.bannedParticipants.map(\.id), ["p-ada", "p-guest", "p-boss"])
        XCTAssertTrue(sut.showError)
    }

    func test_liftBan_rowTheGatewayDoesNotLetLift_sendsNothing() async {
        let service = BanListConversationService(banned: [boss])
        let sut = makeSUT(role: .moderator, service: service)
        await sut.loadBannedParticipants()

        await sut.liftBan(boss)

        XCTAssertTrue(service.unbanKeys.isEmpty)
        XCTAssertEqual(sut.bannedParticipants.map(\.id), ["p-boss"])
    }

    func test_liftBan_withheldMembership_saysWhy() async {
        let service = BanListConversationService(banned: [ada])
        service.unbanOutcome = ParticipantUnbanOutcome(
            membershipRestored: false,
            membershipWithheld: MembershipWithheld(code: "CONVERSATION_CLOSED", message: "Closed.")
        )
        let sut = makeSUT(role: .moderator, service: service)
        await sut.loadBannedParticipants()

        await sut.liftBan(ada)

        XCTAssertEqual(sut.unbanWithheldNotice?.code, "CONVERSATION_CLOSED")
    }
}

@MainActor
private final class ShownDuringTheCall {
    var ids: [String] = []
}

/// Un double qui ne sert que la liste des bannis, la levée et la relecture des membres.
private final class BanListConversationService: ConversationServiceProviding, @unchecked Sendable {
    var banned: [BannedParticipant]
    var listError: Error?
    var unbanError: Error?
    var unbanOutcome = ParticipantUnbanOutcome(membershipRestored: true)
    var onUnban: (@MainActor () -> Void)?
    private(set) var listCalls = 0
    private(set) var unbanKeys: [String] = []

    init(banned: [BannedParticipant]) { self.banned = banned }

    func listBannedParticipants(conversationId: String) async throws -> [BannedParticipant] {
        listCalls += 1
        if let listError { throw listError }
        return banned
    }

    func unbanParticipant(conversationId: String, key: String) async throws -> ParticipantUnbanOutcome {
        unbanKeys.append(key)
        if let onUnban { await onUnban() }
        if let unbanError { throw unbanError }
        return unbanOutcome
    }

    func getParticipants(conversationId: String, limit: Int, cursor: String?) async throws -> PaginatedAPIResponse<[APIParticipant]> {
        PaginatedAPIResponse(success: true, data: [], pagination: nil, error: nil)
    }

    func list(offset: Int, limit: Int) async throws -> OffsetPaginatedAPIResponse<[APIConversation]> { throw MeeshyError.network(.timeout) }
    func listPage(before cursor: String?, limit: Int, currentUserId: String) async throws -> ConversationPage { throw MeeshyError.network(.timeout) }
    func search(query: String) async throws -> [APIConversation] { [] }
    func getById(_ conversationId: String) async throws -> APIConversation { throw MeeshyError.network(.timeout) }
    func create(type: String, title: String?, participantIds: [String]) async throws -> CreateConversationResponse { throw MeeshyError.network(.timeout) }
    func delete(conversationId: String) async throws {}
    func obsolete(conversationId: String) async throws -> ConversationObsoleteResult { throw MeeshyError.network(.timeout) }
    func markRead(conversationId: String) async throws {}
    func markAsReceived(conversationId: String) async throws {}
    func markUnread(conversationId: String) async throws {}
    func deleteForMe(conversationId: String) async throws {}
    func listSharedWith(userId: String, limit: Int) async throws -> [APIConversation] { [] }
    func findDirectWith(userId: String) async throws -> APIConversation? { nil }
    func removeParticipant(conversationId: String, key: String) async throws {}
    func updateParticipantRole(conversationId: String, userId: String, role: String) async throws {}
    func update(conversationId: String, title: String?, description: String?, avatar: String?, banner: String?, defaultWriteRole: String?, isAnnouncementChannel: Bool?, slowModeSeconds: Int?, autoTranslateEnabled: Bool?) async throws -> APIConversation { throw MeeshyError.network(.timeout) }
    func leave(conversationId: String) async throws {}
    func banParticipant(conversationId: String, key: String) async throws {}
}
