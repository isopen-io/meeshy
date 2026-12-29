// apps/ios/MeeshyTests/Unit/Components/SyncPillTypingObservationTests.swift

import XCTest
import Combine
import MeeshySDK
@testable import Meeshy

/// **La pastille de frappe apparaît instantanément depuis n'importe quel
/// écran, iPad compris** (issue #4049).
///
/// Le défaut n'était ni dans le transport ni dans le modèle : le gateway
/// diffuse `typing:start` dans la room de la conversation, à laquelle chaque
/// socket est joint dès l'authentification, et `ConversationListViewModel`
/// s'y abonne dans son `init`. Le signal ARRIVAIT. Ce qui manquait était
/// l'OBSERVATION, et elle manquait des deux côtés à la fois :
///
/// - l'hôte ne l'observe pas — `ConversationListVMOwner` (`RootView.swift`,
///   `iPadRootView.swift`) n'a délibérément aucun `@Published`, pour que le
///   churn du VM ne ré-évalue pas `RootView.body` (« Zero Unnecessary
///   Re-render ») ; c'est juste et cela reste ;
/// - la bannière ne l'observe pas non plus — elle le reçoit en `let`, et un
///   `let` sur un `ObservableObject` n'abonne rien. L'injection est en `let`
///   pour une bonne raison elle aussi : `@EnvironmentObject` dans un
///   `.overlay` crash dans ce dépôt (motif documenté 4×).
///
/// Deux décisions justes qui, mises bout à bout, laissaient `entries` sans
/// personne pour le recalculer. `TypingEntriesSource` est le maillon qui
/// observe POUR la bannière : il republie les frappeurs sans que l'hôte ait
/// à les regarder. Il prend un PUBLISHER, pas le view-model — c'est ce qui le
/// rend testable sans monter la moitié de l'application.
@MainActor
final class SyncPillTypingObservationTests: XCTestCase {

    func test_source_republishesEveryTypingChange() {
        let upstream = CurrentValueSubject<[String: String], Never>([:])
        let source = TypingEntriesSource(publisher: upstream.eraseToAnyPublisher())

        var observed: [[String: String]] = []
        let cancellable = source.objectWillChange
            .sink { _ in observed.append(source.typingUsers) }
        defer { cancellable.cancel() }

        upstream.send(["conv1": "alice"])
        upstream.send(["conv1": "alice", "conv2": "bob"])
        upstream.send([:])

        XCTAssertEqual(
            source.typingUsers, [:],
            "la source suit l'amont jusqu'à la dernière valeur — c'est elle que la bannière lit."
        )
        XCTAssertEqual(
            observed.count, 3,
            "chaque changement de frappeurs doit produire un `objectWillChange` : c'est le signal qui fait recalculer `entries`, donc apparaître la pastille. Sans lui, la frappe n'atteint jamais le pixel."
        )
    }

    func test_source_adoptsTheCurrentValueImmediately() {
        let upstream = CurrentValueSubject<[String: String], Never>(["conv1": "alice"])
        let source = TypingEntriesSource(publisher: upstream.eraseToAnyPublisher())

        XCTAssertEqual(
            source.typingUsers, ["conv1": "alice"],
            "quelqu'un écrivait DÉJÀ au moment où la bannière se monte : la pastille doit le montrer sans attendre la frappe suivante."
        )
    }

    func test_source_withoutUpstream_staysEmptyAndHarmless() {
        let source = TypingEntriesSource(publisher: nil)

        XCTAssertEqual(
            source.typingUsers, [:],
            "flux invité (aucune liste de conversations) : pas d'entrées de frappe, et surtout aucun crash — le reste de la pastille (statut, file d'attente) doit continuer de fonctionner."
        )
    }

    /// À code ou dans le Kernel, une conversation ne s'annonce jamais dans l'app : qui y écrit non plus (#26802).
    func test_source_neverNamesWhoTypesInAProtectedConversation() {
        let upstream = CurrentValueSubject<[String: String], Never>(["protected": "alice"])
        let source = TypingEntriesSource(publisher: upstream.eraseToAnyPublisher(), hides: { $0 == "protected" })
        XCTAssertEqual(source.typingUsers, [:], "déjà en cours au montage")

        upstream.send(["protected": "alice", "conv2": "bob"])

        XCTAssertEqual(source.typingUsers, ["conv2": "bob"])
    }

    /// Le code posé pendant que quelqu'un y écrit : son nom part aussitôt, sans attendre la frappe suivante.
    func test_source_aConversationProtectedMidTyping_goesQuietAtOnce() {
        let upstream = CurrentValueSubject<[String: String], Never>(["conv1": "alice", "conv2": "bob"])
        let changed = PassthroughSubject<Void, Never>()
        var hidden: Set<String> = []
        let source = TypingEntriesSource(publisher: upstream.eraseToAnyPublisher(), hides: { hidden.contains($0) },
                                         hidingChanged: changed.eraseToAnyPublisher())
        XCTAssertEqual(source.typingUsers, ["conv1": "alice", "conv2": "bob"])

        hidden = ["conv1"]
        changed.send()

        XCTAssertEqual(source.typingUsers, ["conv2": "bob"])
    }

    // MARK: - Le câblage, gardé par forme de source

    private func source(_ relativePath: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Components
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
            .appendingPathComponent("Meeshy")
        return AppSourceGuard.stripComments(
            try String(contentsOf: root.appendingPathComponent(relativePath), encoding: .utf8)
        )
    }

    func test_connectionBanner_readsTheObservedSource_notTheUnobservedViewModel() throws {
        let code = try source("Features/Main/Components/ConnectionBanner.swift")
        XCTAssertTrue(
            code.contains("@StateObject private var typingSource: TypingEntriesSource"),
            "la bannière doit OBSERVER les frappeurs ; sans `@StateObject`/`@ObservedObject`, aucun changement ne la ré-évalue."
        )
        XCTAssertTrue(
            code.contains("typingUsers: typingSource.typingUsers"),
            "les entrées de frappe se composent depuis la source OBSERVÉE — lire `conversationListViewModel.typingUsers` directement rétablirait le défaut #4049 à l'identique."
        )
        XCTAssertTrue(
            code.contains("hides: { ConversationLockManager.shared.mayBeLocked($0) }"),
            "la pastille consulte le verrou : sans lui, elle nommerait qui écrit dans une conversation protégée (#26802)."
        )
        XCTAssertTrue(
            code.contains("hidingChanged: NotificationCenter.default.publisher(for: .conversationContentLocksDidChange)"),
            "un code posé pendant qu'on écrit doit taire la mention aussitôt (#26802)."
        )
        XCTAssertFalse(
            code.contains("conversationListViewModel.typingUsers"),
            "un accès direct au view-model non observé est précisément ce qui ne déclenchait aucun rendu."
        )
    }

    func test_hosts_stillOwnTheViewModelWithoutObservingIt() throws {
        XCTAssertTrue(
            try source("Features/Main/Views/RootScopeModels.swift").contains("ConversationListVMOwner()"),
            "La portée racine POSSÈDE le VM sans l'observer — le correctif #4049 confine la re-render à la bannière, il ne la rend pas à `RootView.body` (« Zero Unnecessary Re-render »)."
        )
        for host in ["Features/Main/Views/RootView.swift", "Features/Main/Views/iPadRootView.swift"] {
            let code = try source(host)
            XCTAssertTrue(
                code.contains("let conversationVMOwner"),
                "\(host) : l'hôte tient le possesseur en `let`, jamais en `@ObservedObject`."
            )
            XCTAssertFalse(code.contains("@ObservedObject private var conversationVMOwner") || code.contains("@ObservedObject var conversationVMOwner"), host)
        }
    }
}
