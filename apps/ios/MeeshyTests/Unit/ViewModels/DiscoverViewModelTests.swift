import XCTest
@testable import Meeshy
import MeeshySDK

@MainActor
final class DiscoverViewModelTests: XCTestCase {

    // MARK: - Lifecycle

    override func setUp() async throws {
        try await super.setUp()
        // Un test voisin peut laisser une demande en attente dans ce singleton.
        FriendshipCache.shared.clear()
    }

    override func tearDown() async throws {
        FriendshipCache.shared.clear()
        try await super.tearDown()
    }

    // MARK: - Factory

    private func makeSUT(
        friendService: MockFriendService = MockFriendService(),
        userService: MockUserService = MockUserService(),
        accountEmail: String? = "me@example.com"
    ) -> (sut: DiscoverViewModel, friendService: MockFriendService, userService: MockUserService) {
        let sut = DiscoverViewModel(friendService: friendService, userService: userService, accountEmail: accountEmail)
        return (sut, friendService, userService)
    }

    private static func gatewayRefusal(_ statusCode: Int, code: String) -> MeeshyError {
        .rejected(APIRejection(statusCode: statusCode, code: code, message: "refus", isGatewayEnvelope: true))
    }

    private static let stubSearchResults: [UserSearchResult] = {
        let json = """
        [
            {"id":"u1","username":"alice","displayName":"Alice","avatar":null,"isOnline":true},
            {"id":"u2","username":"bob","displayName":"Bob","avatar":null,"isOnline":false}
        ]
        """
        return JSONStub.decode(json)
    }()

    // MARK: - performSearch

    func test_performSearch_withResults_populatesSearchResults() async {
        let (sut, _, userService) = makeSUT()
        userService.searchUsersResult = .success(Self.stubSearchResults)
        sut.searchQuery = "ali"

        await sut.performSearch()

        XCTAssertEqual(sut.searchResults.count, 2)
        XCTAssertEqual(userService.searchUsersCallCount, 1)
        XCTAssertFalse(sut.isSearching)
    }

    func test_performSearch_emptyResults_clearsSearchResults() async {
        let (sut, _, userService) = makeSUT()
        userService.searchUsersResult = .success([])
        sut.searchQuery = "nonexistent"

        await sut.performSearch()

        XCTAssertTrue(sut.searchResults.isEmpty)
    }

    func test_performSearch_queryTooShort_clearsResults() async {
        let (sut, _, userService) = makeSUT()
        sut.searchQuery = "a"

        await sut.performSearch()

        XCTAssertTrue(sut.searchResults.isEmpty)
        XCTAssertEqual(userService.searchUsersCallCount, 0)
    }

    func test_performSearch_error_clearsResults() async {
        let (sut, _, userService) = makeSUT()
        userService.searchUsersResult = .failure(NSError(domain: "test", code: 500))
        sut.searchQuery = "alice"

        await sut.performSearch()

        XCTAssertTrue(sut.searchResults.isEmpty)
        XCTAssertFalse(sut.isSearching)
    }

    func test_performSearch_trimsWhitespace() async {
        let (sut, _, userService) = makeSUT()
        userService.searchUsersResult = .success(Self.stubSearchResults)
        sut.searchQuery = "  alice  "

        await sut.performSearch()

        XCTAssertEqual(userService.searchUsersCallCount, 1)
        XCTAssertEqual(userService.lastSearchUsersQuery, "alice")
    }

    // MARK: - sendEmailInvitation

    func test_sendEmailInvitation_success_clearsEmailText() async {
        let (sut, friendService, _) = makeSUT()
        friendService.sendEmailInvitationResult = .success(())
        sut.emailText = "friend@example.com"

        await sut.sendEmailInvitation()

        XCTAssertEqual(sut.emailText, "")
        XCTAssertEqual(friendService.sendEmailInvitationCallCount, 1)
        XCTAssertEqual(friendService.lastInvitationEmail, "friend@example.com")
        XCTAssertFalse(sut.isSendingInvite)
    }

    func test_sendEmailInvitation_success_confirmsBesideTheSendButton() async {
        let (sut, friendService, _) = makeSUT()
        friendService.sendEmailInvitationResult = .success(())
        sut.emailText = "friend@example.com"

        await sut.sendEmailInvitation()

        XCTAssertEqual(sut.invitedEmail, "friend@example.com")
    }

    func test_invitedEmail_whenTheNextAddressIsTyped_isCleared() async {
        let (sut, friendService, _) = makeSUT()
        friendService.sendEmailInvitationResult = .success(())
        sut.emailText = "friend@example.com"
        await sut.sendEmailInvitation()

        sut.emailText = "o"

        XCTAssertNil(sut.invitedEmail)
    }

    func test_sendEmailInvitation_refused_confirmsNothing() async {
        let (sut, friendService, _) = makeSUT()
        friendService.sendEmailInvitationResult = .failure(Self.gatewayRefusal(409, code: "USER_ALREADY_EXISTS"))
        sut.emailText = "friend@example.com"

        await sut.sendEmailInvitation()

        XCTAssertNil(sut.invitedEmail)
    }

    func test_sendEmailInvitation_emptyEmail_doesNotSend() async {
        let (sut, friendService, _) = makeSUT()
        sut.emailText = "   "

        await sut.sendEmailInvitation()

        XCTAssertEqual(friendService.sendEmailInvitationCallCount, 0)
    }

    func test_sendEmailInvitation_trimsTheAddress() async {
        let (sut, friendService, _) = makeSUT()
        sut.emailText = "  friend@example.com \n"

        await sut.sendEmailInvitation()

        XCTAssertEqual(friendService.lastInvitationEmail, "friend@example.com")
    }

    func test_sendEmailInvitation_incompleteAddress_neverLeaves() async {
        let (sut, friendService, _) = makeSUT()
        for typed in ["friend", "friend@", "friend@example", "@example.com", "fr iend@example.com"] {
            sut.emailText = typed

            await sut.sendEmailInvitation()

            XCTAssertFalse(sut.canSendInvitation, typed)
        }
        XCTAssertEqual(friendService.sendEmailInvitationCallCount, 0)
    }

    func test_sendEmailInvitation_ownAddress_neverLeaves() async {
        let (sut, friendService, _) = makeSUT(accountEmail: "Me@Example.com")
        sut.emailText = " me@example.com"

        await sut.sendEmailInvitation()

        XCTAssertEqual(sut.emailVerdict, .ownAddress)
        XCTAssertEqual(friendService.sendEmailInvitationCallCount, 0)
        XCTAssertEqual(sut.emailHint, EmailInvitationAddressRule.hintText(for: .ownAddress))
    }

    func test_sendEmailInvitation_refused_keepsTheAddressAndSaysWhy() async {
        let (sut, friendService, _) = makeSUT()
        friendService.sendEmailInvitationResult = .failure(Self.gatewayRefusal(409, code: "USER_ALREADY_EXISTS"))
        sut.emailText = "friend@example.com"

        await sut.sendEmailInvitation()

        XCTAssertEqual(sut.emailText, "friend@example.com")
        XCTAssertEqual(sut.lastInvitationRefusal, .alreadyOnMeeshy)
        XCTAssertFalse(sut.isSendingInvite)
        XCTAssertTrue(sut.canSendInvitation)
    }

    func test_sendEmailInvitation_whileSending_neverSendsTwice() async {
        let (sut, friendService, _) = makeSUT()
        friendService.sendEmailInvitationDelay = 50_000_000
        sut.emailText = "friend@example.com"

        let first = Task { await sut.sendEmailInvitation() }
        for _ in 0..<1_000 where !sut.isSendingInvite { await Task.yield() }
        XCTAssertTrue(sut.isSendingInvite)
        XCTAssertFalse(sut.canSendInvitation)
        await sut.sendEmailInvitation()
        await first.value

        XCTAssertEqual(friendService.sendEmailInvitationCallCount, 1)
    }

    // MARK: - Pourquoi l'invitation échoue

    func test_invitationRefusal_readsTheGatewayCode() {
        let cases: [(MeeshyError, EmailInvitationRefusal)] = [
            (Self.gatewayRefusal(400, code: "VALIDATION_ERROR"), .invalidAddress),
            (Self.gatewayRefusal(409, code: "USER_ALREADY_EXISTS"), .alreadyOnMeeshy),
            (Self.gatewayRefusal(409, code: "INVITATION_OPTED_OUT"), .optedOut),
            (Self.gatewayRefusal(409, code: "SOMETHING_NEW"), .unexpected),
            (.server(statusCode: 429, message: "Trop de requetes"), .tooManyInvitations),
            (.server(statusCode: 503, message: "Envoi d'e-mail indisponible"), .emailServiceUnavailable),
            (.server(statusCode: 500, message: "Erreur serveur"), .unexpected),
            (EmailVerificationGate.localRefusal(), .emailNotVerified),
            (.forbidden(reason: "Acces refuse", body: nil), .unexpected),
            (.network(.noConnection), .offline),
            (.network(.timeout), .offline),
        ]
        for (error, expected) in cases {
            XCTAssertEqual(EmailInvitationRefusal.classify(error), expected, "\(error)")
        }
        XCTAssertEqual(EmailInvitationRefusal.classify(URLError(.notConnectedToInternet)), .offline)
        XCTAssertEqual(EmailInvitationRefusal.classify(NSError(domain: "x", code: 1)), .unexpected)
    }

    func test_invitationRefusal_codeWinsOverStatus() {
        XCTAssertEqual(EmailInvitationRefusal.classify(code: "RATE_LIMIT_EXCEEDED", statusCode: 400), .tooManyInvitations)
        XCTAssertEqual(EmailInvitationRefusal.classify(code: "EMAIL_SERVICE_UNAVAILABLE", statusCode: 500), .emailServiceUnavailable)
        XCTAssertEqual(EmailInvitationRefusal.classify(code: "EMAIL_NOT_VERIFIED", statusCode: 403), .emailNotVerified)
        XCTAssertEqual(EmailInvitationRefusal.classify(code: nil, statusCode: 400), .unexpected)
        XCTAssertEqual(EmailInvitationRefusal.classify(code: nil, statusCode: 429), .tooManyInvitations)
    }

    /// Chaque cause a SA phrase : aucune ne retombe sur le générique.
    func test_invitationRefusal_eachCauseHasItsOwnSentence() {
        let all: [EmailInvitationRefusal] = [
            .invalidAddress, .alreadyOnMeeshy, .optedOut, .tooManyInvitations,
            .emailServiceUnavailable, .emailNotVerified, .offline, .unexpected,
        ]
        let sentences = all.map { $0.message() }
        XCTAssertEqual(Set(sentences).count, all.count)
        XCTAssertFalse(sentences.contains(where: \.isEmpty))
    }

    // MARK: - Avant l'envoi

    func test_addressRule_verdicts() {
        XCTAssertEqual(EmailInvitationAddressRule.verdict(for: "   ", ownEmail: nil), .empty)
        XCTAssertEqual(EmailInvitationAddressRule.verdict(for: "awa@", ownEmail: nil), .incomplete)
        XCTAssertEqual(EmailInvitationAddressRule.verdict(for: "awa@meeshy", ownEmail: nil), .incomplete)
        XCTAssertEqual(EmailInvitationAddressRule.verdict(for: "awa@meeshy.", ownEmail: nil), .incomplete)
        XCTAssertEqual(EmailInvitationAddressRule.verdict(for: "a wa@meeshy.me", ownEmail: nil), .incomplete)
        XCTAssertEqual(EmailInvitationAddressRule.verdict(for: "a\twa@meeshy.me", ownEmail: nil), .incomplete)
        XCTAssertEqual(EmailInvitationAddressRule.verdict(for: " awa@meeshy.me ", ownEmail: nil), .valid)
        XCTAssertEqual(EmailInvitationAddressRule.verdict(for: "awa@meeshy.me", ownEmail: ""), .valid)
        XCTAssertEqual(EmailInvitationAddressRule.verdict(for: "AWA@meeshy.me", ownEmail: "awa@meeshy.me"), .ownAddress)
    }

    /// Pas de reproche à la première lettre : l'aide attend un @, ou que la personne quitte le champ.
    func test_addressRule_hintWaitsForTheAtSignOrLeavingTheField() {
        XCTAssertFalse(EmailInvitationAddressRule.showsHint(for: .incomplete, text: "a", hasLeftField: false))
        XCTAssertTrue(EmailInvitationAddressRule.showsHint(for: .incomplete, text: "awa@", hasLeftField: false))
        XCTAssertTrue(EmailInvitationAddressRule.showsHint(for: .incomplete, text: "awa", hasLeftField: true))
        XCTAssertTrue(EmailInvitationAddressRule.showsHint(for: .ownAddress, text: "me@example.com", hasLeftField: false))
        XCTAssertFalse(EmailInvitationAddressRule.showsHint(for: .valid, text: "awa@meeshy.me", hasLeftField: true))
        XCTAssertFalse(EmailInvitationAddressRule.showsHint(for: .empty, text: "", hasLeftField: true))
    }

    func test_emailHint_followsTheTyping() {
        let (sut, _, _) = makeSUT()

        sut.emailText = "awa"
        XCTAssertNil(sut.emailHint)

        sut.emailText = "awa@"
        XCTAssertEqual(sut.emailHint, EmailInvitationAddressRule.hintText(for: .incomplete))

        sut.emailText = "awa@meeshy.me"
        XCTAssertNil(sut.emailHint)
        XCTAssertNil(sut.sendUnavailableReason)
    }

    /// VoiceOver dit pourquoi « Envoyer » est grisé.
    func test_sendUnavailableReason_explainsTheDisabledButton() {
        let (sut, _, _) = makeSUT()

        XCTAssertEqual(sut.sendUnavailableReason, EmailInvitationAddressRule.unavailableReason(for: .empty))
        sut.emailText = "awa"
        XCTAssertEqual(sut.sendUnavailableReason, EmailInvitationAddressRule.unavailableReason(for: .incomplete))
        sut.emailText = "me@example.com"
        XCTAssertEqual(sut.sendUnavailableReason, EmailInvitationAddressRule.unavailableReason(for: .ownAddress))
    }

    // MARK: - Aucune requête sous deux caractères (#21317)

    /// La passerelle refuse une recherche vide : la liste « à requête vide » d'autrefois n'existe plus,
    /// et rien ne part tant que la saisie ne fait pas deux caractères.
    func test_performSearch_emptyOrBlankQuery_neverCallsTheNetwork() async {
        let (sut, _, userService) = makeSUT()
        for query in ["", "   ", " a "] {
            sut.searchQuery = query

            await sut.performSearch()
        }

        XCTAssertEqual(userService.searchUsersCallCount, 0)
        XCTAssertTrue(sut.searchResults.isEmpty)
        XCTAssertFalse(sut.isSearching)
    }

    func test_performSearch_queryShortenedBelowTwoCharacters_clearsThePreviousResults() async {
        let (sut, _, userService) = makeSUT()
        userService.searchUsersResult = .success(Self.stubSearchResults)
        sut.searchQuery = "ali"
        await sut.performSearch()

        sut.searchQuery = "a"
        await sut.performSearch()

        XCTAssertTrue(sut.searchResults.isEmpty)
        XCTAssertEqual(userService.searchUsersCallCount, 1)
    }

    func test_isQueryActive_followsTheTwoCharacterThreshold() {
        let (sut, _, _) = makeSUT()
        let expectations = ["": false, " a ": false, "ab": true, "  ab  ": true]
        for (query, isActive) in expectations {
            sut.searchQuery = query

            XCTAssertEqual(sut.isQueryActive, isActive, "« \(query) »")
        }
    }

    func test_source_noEmptyQuerySearchSurvives() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Contacts/DiscoverViewModel.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))

        XCTAssertFalse(source.contains("searchUsers(query: \"\""))
        XCTAssertFalse(source.contains("loadSuggestions"))
    }

    // MARK: - Réponses dans le désordre

    /// « ab » part, puis « abc » ; la réponse de « ab » revient la DERNIÈRE.
    /// Elle remplaçait les résultats de ce qui est tapé.
    func test_performSearch_aSlowerOlderQuery_doesNotOverwriteTheCurrentResults() async {
        let (sut, _, userService) = makeSUT()
        let release = AsyncStream<Void>.makeStream()
        let started = AsyncStream<Void>.makeStream()
        userService.searchUsersGate = { query in
            guard query == "ab" else { return }
            started.continuation.yield()
            for await _ in release.stream { break }
        }
        let old = UserSearchResult(id: "old", username: "abby", displayName: "Abby", avatar: nil, isOnline: false)
        let current = UserSearchResult(id: "current", username: "abc", displayName: "Abc", avatar: nil, isOnline: false)

        userService.searchUsersResult = .success([old])
        sut.searchQuery = "ab"
        let slow = Task { await sut.performSearch() }
        for await _ in started.stream { break }

        userService.searchUsersResult = .success([current])
        sut.searchQuery = "abc"
        await sut.performSearch()

        release.continuation.yield()
        await slow.value

        XCTAssertEqual(sut.searchResults.map(\.id), ["current"])
    }
}
