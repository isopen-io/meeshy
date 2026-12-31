import Combine
import XCTest
@testable import Meeshy

/// Le champ de recherche de la liste reconnaît le code des chats protégés (#26798) : il s'efface, le dit une fois, et ne
/// cherche rien avec lui.
@MainActor
final class ConversationSearchTextModelTests: XCTestCase {

    private var cancellables = Set<AnyCancellable>()

    private func makeSUT(code: String? = "nuage") -> ConversationSearchTextModel {
        ConversationSearchTextModel(isCode: { $0 == code }, pause: .milliseconds(20))
    }

    private func eventually(_ condition: () -> Bool) async throws {
        for _ in 0..<100 where !condition() { try await Task.sleep(for: .milliseconds(10)) }
    }

    func test_typingTheCode_emptiesTheField_andSaysItOnce() async throws {
        let sut = makeSUT()
        var typed = 0
        sut.codeTyped.sink { typed += 1 }.store(in: &cancellables)

        sut.text = "nuage"
        try await eventually { sut.text.isEmpty }
        try await Task.sleep(for: .milliseconds(80))

        XCTAssertEqual(sut.text, "")
        XCTAssertEqual(typed, 1)
    }

    /// « nuages » passe par « nuage » : seule une pause sur le code le tape.
    func test_aLongerWord_isAnOrdinarySearch() async throws {
        let sut = makeSUT()
        var typed = 0
        sut.codeTyped.sink { typed += 1 }.store(in: &cancellables)

        for text in ["nuag", "nuage", "nuages"] { sut.text = text }
        try await Task.sleep(for: .milliseconds(80))

        XCTAssertEqual(sut.text, "nuages")
        XCTAssertEqual(sut.searched, "nuages")
        XCTAssertEqual(typed, 0)
    }

    /// Ni la recherche de messages du serveur, ni « Chercher partout » ne reçoivent le code, même avant qu'il s'efface.
    func test_theCode_neverLeavesTheField() {
        let sut = makeSUT()
        var searched: [String] = []
        sut.searchedText.sink { searched.append($0) }.store(in: &cancellables)

        for text in ["nuages", "nuage"] {
            sut.text = text
            XCTAssertEqual(sut.searched, text == "nuage" ? "" : text)
        }

        XCTAssertEqual(searched, ["", "nuages", ""])
    }

    func test_whatLeavesTheField_goesThroughTheSameDoor() throws {
        let model = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationSearchTextModel.swift"))
        XCTAssertTrue(model.contains("text: searchedText"))
        let hosts = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Navigation/SceneCommandHosts.swift"))
        XCTAssertTrue(hosts.contains("GlobalSearchView(initialQuery: conversationViewModel.searchTextModel.searched)"))
    }
}
