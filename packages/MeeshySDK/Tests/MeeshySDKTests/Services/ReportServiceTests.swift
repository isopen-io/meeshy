import XCTest
@testable import MeeshySDK

/// L'adresse d'un signalement, et ce qu'elle dit du privilège (#4155).
///
/// Ces témoins visaient `/admin/reports` — une adresse qui annonçait un
/// privilège que le geste n'exige pas. Elle reste servie en adaptateur, mais
/// c'est `/reports` que l'app doit appeler : le jour où le préfixe `/admin`
/// est durci, un témoin qui pointe encore l'ancienne adresse ne prévient pas.
final class ReportServiceTests: XCTestCase {

    private var mock: MockAPIClient!
    private var service: ReportService!

    override func setUp() {
        super.setUp()
        mock = MockAPIClient()
        service = ReportService(api: mock)
    }

    override func tearDown() {
        mock.reset()
        super.tearDown()
    }

    // MARK: - reportMessage

    func testReportMessagePostsToAdminReports() async throws {
        let reportData = ReportResponseData(id: "report1")
        let response = APIResponse<ReportResponseData>(success: true, data: reportData, error: nil)
        mock.stub("/reports", result: response)

        try await service.reportMessage(messageId: "msg123", reportType: "SPAM", reason: "Obvious spam")

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/reports")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
    }

    func testReportMessageWithNilReason() async throws {
        let reportData = ReportResponseData(id: "report2")
        let response = APIResponse<ReportResponseData>(success: true, data: reportData, error: nil)
        mock.stub("/reports", result: response)

        try await service.reportMessage(messageId: "msg456", reportType: "HARASSMENT")

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/reports")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
    }

    // MARK: - reportUser

    func testReportUserPostsToAdminReports() async throws {
        let reportData = ReportResponseData(id: "report3")
        let response = APIResponse<ReportResponseData>(success: true, data: reportData, error: nil)
        mock.stub("/reports", result: response)

        try await service.reportUser(userId: "user789", reportType: "IMPERSONATION", reason: "Fake account")

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/reports")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
    }

    func testReportUserWithNilReason() async throws {
        let reportData = ReportResponseData(id: "report4")
        let response = APIResponse<ReportResponseData>(success: true, data: reportData, error: nil)
        mock.stub("/reports", result: response)

        try await service.reportUser(userId: "user000", reportType: "SPAM")

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.method, "POST")
    }

    // MARK: - reportUser, messages joints (#19609)

    func testReportUser_withAttachedMessages_sendsTheirIds() async throws {
        let response = APIResponse<ReportResponseData>(success: true, data: ReportResponseData(id: "report5"), error: nil)
        mock.stub("/reports", result: response)

        try await service.reportUser(userId: "user789", reportType: "harassment", reason: nil,
                                     attachedMessageIds: ["m1", "m2"])

        XCTAssertEqual(mock.lastRequest?.bodyJSON?["attachedMessageIds"] as? [String], ["m1", "m2"])
    }

    func testReportUser_withoutAttachedMessages_sendsTheBodyOfBefore() async throws {
        let response = APIResponse<ReportResponseData>(success: true, data: ReportResponseData(id: "report6"), error: nil)
        mock.stub("/reports", result: response)

        try await service.reportUser(userId: "user789", reportType: "spam", reason: nil, attachedMessageIds: [])

        XCTAssertNil(mock.lastRequest?.bodyJSON?["attachedMessageIds"], "une passerelle ancienne ne voit aucune différence")
    }

    func testReportUser_attachedMessages_areCappedAtTen() async throws {
        let response = APIResponse<ReportResponseData>(success: true, data: ReportResponseData(id: "report7"), error: nil)
        mock.stub("/reports", result: response)

        try await service.reportUser(userId: "user789", reportType: "spam", reason: nil,
                                     attachedMessageIds: (1...12).map { "m\($0)" })

        XCTAssertEqual((mock.lastRequest?.bodyJSON?["attachedMessageIds"] as? [String])?.count, 10)
    }

    // MARK: - reportComment (#8709)

    func testReportCommentPostsACommentTargetToReports() async throws {
        let response = APIResponse<ReportResponseData>(success: true, data: ReportResponseData(id: "report-c"), error: nil)
        mock.stub("/reports", result: response)

        try await service.reportComment(commentId: "cmt123", reportType: "harassment", reason: "Insultes")

        XCTAssertEqual(mock.lastRequest?.endpoint, "/reports")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["reportedType"] as? String, "comment")
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["reportedEntityId"] as? String, "cmt123")
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["reportType"] as? String, "harassment")
    }

    // MARK: - reportCommunity (#21974)

    func testReportCommunity_postsACommunityTargetToReports() async throws {
        let response = APIResponse<ReportResponseData>(success: true, data: ReportResponseData(id: "report-cy"), error: nil)
        mock.stub("/reports", result: response)

        try await service.reportCommunity(communityId: "cy123", reportType: "spam", reason: "Arnaque")

        XCTAssertEqual(mock.lastRequest?.endpoint, "/reports")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["reportedType"] as? String, "community")
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["reportedEntityId"] as? String, "cy123")
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["reportType"] as? String, "spam")
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["reason"] as? String, "Arnaque")
    }

    func testReportCommunity_propagatesANotFoundRefusal() async {
        mock.errorToThrow = MeeshyError.server(statusCode: 404, message: "Not found")

        do {
            try await service.reportCommunity(communityId: "cy404", reportType: "spam", reason: nil)
            XCTFail("Expected error to be thrown")
        } catch let error as MeeshyError {
            guard case .server(statusCode: 404, _) = error else { return XCTFail("Expected the 404 untouched, got \(error)") }
        } catch {
            XCTFail("Unexpected error type: \(error)")
        }
    }

    // MARK: - reportStory

    func testReportStoryPostsToAdminReports() async throws {
        let reportData = ReportResponseData(id: "report5")
        let response = APIResponse<ReportResponseData>(success: true, data: reportData, error: nil)
        mock.stub("/reports", result: response)

        try await service.reportStory(storyId: "story123", reportType: "INAPPROPRIATE", reason: "Violent content")

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/reports")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
    }

    func testReportStoryWithNilReason() async throws {
        let reportData = ReportResponseData(id: "report6")
        let response = APIResponse<ReportResponseData>(success: true, data: reportData, error: nil)
        mock.stub("/reports", result: response)

        try await service.reportStory(storyId: "story456", reportType: "SPAM")

        XCTAssertEqual(mock.requestCount, 1)
    }

    // MARK: - reportConversation

    func testReportConversationPostsToAdminReports() async throws {
        let reportData = ReportResponseData(id: "report7")
        let response = APIResponse<ReportResponseData>(success: true, data: reportData, error: nil)
        mock.stub("/reports", result: response)

        try await service.reportConversation(
            conversationId: "conv123",
            reportType: "SCAM",
            reason: "Financial scam attempt"
        )

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual(mock.lastRequest?.endpoint, "/reports")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
    }

    func testReportConversationWithNilReason() async throws {
        let reportData = ReportResponseData(id: "report8")
        let response = APIResponse<ReportResponseData>(success: true, data: reportData, error: nil)
        mock.stub("/reports", result: response)

        try await service.reportConversation(conversationId: "conv456", reportType: "HARASSMENT")

        XCTAssertEqual(mock.requestCount, 1)
    }

    // MARK: - All report types hit same endpoint

    func testAllReportTypesUseAdminReportsEndpoint() async throws {
        let reportData = ReportResponseData(id: "r1")
        let response = APIResponse<ReportResponseData>(success: true, data: reportData, error: nil)
        mock.stub("/reports", result: response)

        try await service.reportMessage(messageId: "m1", reportType: "SPAM")
        try await service.reportUser(userId: "u1", reportType: "SPAM")
        try await service.reportStory(storyId: "s1", reportType: "SPAM")
        try await service.reportConversation(conversationId: "c1", reportType: "SPAM")

        XCTAssertEqual(mock.requestCount, 4)
        for request in mock.requests {
            XCTAssertEqual(request.endpoint, "/reports")
            XCTAssertEqual(request.method, "POST")
        }
    }

    // MARK: - Error handling

    func testReportMessagePropagatesNetworkError() async {
        mock.errorToThrow = MeeshyError.network(.noConnection)

        do {
            try await service.reportMessage(messageId: "m1", reportType: "SPAM")
            XCTFail("Expected error to be thrown")
        } catch let error as MeeshyError {
            if case .network(.noConnection) = error {
                // expected
            } else {
                XCTFail("Expected network noConnection, got \(error)")
            }
        } catch {
            XCTFail("Expected MeeshyError, got \(type(of: error))")
        }
    }

    func testReportUserPropagatesAuthError() async {
        mock.errorToThrow = MeeshyError.auth(.sessionExpired)

        do {
            try await service.reportUser(userId: "u1", reportType: "HARASSMENT")
            XCTFail("Expected error to be thrown")
        } catch let error as MeeshyError {
            if case .auth(.sessionExpired) = error {
                // expected
            } else {
                XCTFail("Expected auth sessionExpired, got \(error)")
            }
        } catch {
            XCTFail("Expected MeeshyError, got \(type(of: error))")
        }
    }

    func testReportStoryPropagatesServerError() async {
        mock.errorToThrow = MeeshyError.server(statusCode: 429, message: "Trop de requetes")

        do {
            try await service.reportStory(storyId: "s1", reportType: "SPAM")
            XCTFail("Expected error to be thrown")
        } catch let error as MeeshyError {
            if case .server(let code, _) = error {
                XCTAssertEqual(code, 429)
            } else {
                XCTFail("Expected server error, got \(error)")
            }
        } catch {
            XCTFail("Expected MeeshyError, got \(type(of: error))")
        }
    }
}
