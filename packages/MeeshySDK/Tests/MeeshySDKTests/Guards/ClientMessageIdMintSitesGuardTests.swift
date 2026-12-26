import Foundation
import XCTest

/// **Une `clientMessageId` ne se fabrique qu'à la COMPOSITION d'un message** (#6915).
///
/// Sur 28 groupes de messages dupliqués en production, les 28 portaient une
/// clé PAR copie : la déduplication serveur fonctionnait, elle ne pouvait
/// simplement rien reconnaître, parce que chaque ré-émission refabriquait sa
/// clé. Un renvoi (retry, rejeu de file, réémission socket, ré-invocation)
/// porte la clé du message composé, il n'en fabrique jamais une.
///
/// Ce cliquet tient l'inventaire EXACT des sites qui fabriquent une clé, dans
/// les deux sens : un site absent de la table n'en a pas le droit, et un site
/// qui ne fabrique plus doit sortir de la table. Les chemins d'ÉMISSION
/// (sockets, dispatcher de la file) n'y figurent pas, et un repli
/// `?? ClientMessageId.generate()` n'y est toléré que dans un initialiseur
/// qui CRÉE une composition.
final class ClientMessageIdMintSitesGuardTests: XCTestCase {

    /// Chaque entrée est un site de composition : un geste de l'utilisateur
    /// (ou une ligne de file créée) donne naissance à UN message.
    private static let compositionSites: [String: Int] = [
        // L'envoi du composeur : `reusedClientMessageId ?? generate()`, le rejeu réutilise.
        "apps/ios/Meeshy/Features/Main/ViewModels/ConversationViewModel+Send.swift": 1,
        // La redirection vers le tête-à-tête lisible compose un message dans une AUTRE conversation.
        "apps/ios/Meeshy/Features/Main/ViewModels/Conversation/EndToEndReadableRedirect.swift": 1,
        // Un groupe de médias choisi reçoit sa clé une fois, à la sélection.
        "apps/ios/Meeshy/Features/Main/Views/OutgoingMediaGroup.swift": 1,
        // Le sticker posé reçoit sa clé une fois, puis la passe en `reusedClientMessageId`.
        "apps/ios/Meeshy/Features/Main/Views/ConversationView+Sticker.swift": 1,
        // Le texte d'un lot de pièces jointes, composé une fois.
        "apps/ios/Meeshy/Features/Main/Views/ConversationView+AttachmentHandlers.swift": 1,
        // Un transfert : une clé par destination, mémorisée par `dedupKey`.
        "apps/ios/Meeshy/Features/Main/Services/MessageForwardService.swift": 1,
        // Une réponse directe reçoit sa clé une fois, à sa création, qu'elle parte scellée ou en clair.
        "apps/ios/Meeshy/Features/Main/Services/MoodSpotlight/MoodReplySender.swift": 1,
        // Des mots d'un Bring composés hors de la conversation : une reprise renvoie la même valeur, donc la même clé.
        "apps/ios/Meeshy/Features/Bring/BringWords.swift": 1,
        // La réponse tapée sous une notification : un geste = une ligne de file.
        "apps/ios/Meeshy/Features/Main/Services/NotificationActionHandler+Reply.swift": 1,
        // La réponse rapide d'un appel refusé : un refus = une ligne de file.
        "apps/ios/Meeshy/Features/Call/Services/CallDeclineMessenger.swift": 1,
        // Le message laissé après un appel manqué : une prise envoyée = un message.
        "apps/ios/Meeshy/Features/Call/Services/VoicemailSender.swift": 1,
        // Un partage : un texte posté par destination, et le message qui porte les fichiers relayés.
        "apps/ios/Meeshy/Features/Share/ShareDispatcher.swift": 2,
        // L'extension de partage ne lie pas le SDK : une cible choisie = une clé.
        "apps/ios/MeeshyShareExtension/ShareSender.swift": 1,
        // La fabrique elle-même.
        "packages/MeeshySDK/Sources/MeeshySDK/Utils/ClientMessageId.swift": 1,
        // Un sondage composé reçoit sa clé une fois, à l'ouverture de la feuille : un envoi relancé la garde.
        "apps/ios/Meeshy/Features/Main/ViewModels/PollComposeViewModel.swift": 1,
        // La copie d'un vocal talkie : une clé par copie produite.
        "apps/ios/Meeshy/Features/Talkie/TalkieVoiceCopy.swift": 1,
        // La carte en direct postée hors de la conversation ouverte : un partage lancé = une carte composée.
        "apps/ios/Meeshy/Features/LiveLocation/LiveLocationShareOffer.swift": 1,
        // La clé d'un texte composé, réutilisée tant que le texte ne change pas.
        "packages/MeeshySDK/Sources/MeeshySDK/Utils/ComposedMessageKey.swift": 1,
        // Une réaction (pas un message) mise en file une fois, coalescée ensuite.
        "packages/MeeshySDK/Sources/MeeshySDK/Persistence/OfflineQueue+Mutations.swift": 1,
    ]

    private static let emissionTrees = [
        "packages/MeeshySDK/Sources/MeeshySDK/Sockets",
    ]

    private static let emissionFilePrefixes = [
        "apps/ios/Meeshy/Features/Main/Services/OutboxDispatcher",
    ]

    private static let scannedTrees = [
        "apps/ios/Meeshy",
        "apps/ios/MeeshyNotificationExtension",
        "apps/ios/MeeshyNotificationContentExtension",
        "apps/ios/MeeshyWidgets",
        "apps/ios/MeeshyShareExtension",
        "apps/ios/MeeshyBroadcastExtension",
        "packages/MeeshySDK/Sources",
    ]

    /// La fabrique, ou sa forme écrite en ligne : une clé fabriquée à la main
    /// échappait à l'inventaire.
    private static let mintPattern = #"ClientMessageId\.generate\b|"cid_\\\(UUID\(\)"#

    func test_seulsLesSitesDeCompositionFabriquentUneCle() throws {
        let counts = try mintCounts()
        for (path, count) in counts.sorted(by: { $0.key < $1.key }) {
            XCTAssertLessThanOrEqual(
                count, Self.compositionSites[path] ?? 0,
                """
                \(path) fabrique \(count) clientMessageId pour \(Self.compositionSites[path] ?? 0) \
                tolérée(s). Une clé s'attribue à la COMPOSITION : un renvoi porte la clé \
                du message composé (#6915). Si ce site compose vraiment un message, \
                l'inscrire dans `compositionSites` avec sa raison.
                """
            )
        }
    }

    func test_laTableNeGardePasDeSiteQuiNeFabriquePlus() throws {
        let counts = try mintCounts()
        for (path, tolerated) in Self.compositionSites.sorted(by: { $0.key < $1.key }) {
            XCTAssertEqual(
                counts[path] ?? 0, tolerated,
                "\(path) est inscrit pour \(tolerated) site(s) et en contient \(counts[path] ?? 0) : ajuster la table."
            )
        }
    }

    func test_aucunCheminDEmissionNeFabriqueUneCle() throws {
        let counts = try mintCounts()
        let emitting = counts.keys.filter { path in
            Self.emissionTrees.contains { path.hasPrefix($0 + "/") }
                || Self.emissionFilePrefixes.contains { path.hasPrefix($0) }
        }
        XCTAssertEqual(emitting.sorted(), [], "un chemin d'émission fabrique sa clé au lieu de porter celle de la composition")
    }

    /// La réponse du fil rendait son texte au composeur après un échec, et le
    /// nouvel appui fabriquait une clé neuve : la copie que le serveur avait
    /// peut-être déjà reçue devenait un doublon. Le COMPORTEMENT est tenu par
    /// `ThreadReplySubmissionTests` (app) et `ComposedMessageSubmitterTests` ;
    /// ce cliquet tient que la vue passe bien par ce chemin.
    func test_laReponseDuFilPasseParSaComposition() throws {
        let source = try String(
            contentsOf: repoRoot().appendingPathComponent("apps/ios/Meeshy/Features/Main/Views/ThreadView.swift"),
            encoding: .utf8
        )
        XCTAssertTrue(Self.submitsThroughItsComposition(source), "la réponse part par la composition retenue")
        XCTAssertFalse(source.contains("replyDispatcher.dispatch("),
                       "la vue n'émet pas à côté de sa composition")
    }

    /// L'appel du fil se lit à ce qu'il TIENT — le texte, et LA composition retenue —, pas à sa forme : un argument
    /// de plus (la langue confirmée, #26317) ou un retour à la ligne ne le font pas disparaître.
    func test_leDetecteurDeLaReponseDuFilNeLitQueSaComposition() {
        let recognised = [
            "replyDispatcher.submit(text, composition: replyComposition)",
            "replyDispatcher.submit(text, language: answered ?? declared,\n    composition: replyComposition) { key in",
        ]
        let refused = [
            "replyDispatcher.submit(text, language: declared)",
            "replyDispatcher.submit(text, composition: ComposedMessageSubmitter())",
            "replyDispatcher.submit(text, language: declared, composition: anotherComposition)",
        ]
        recognised.forEach { XCTAssertTrue(Self.submitsThroughItsComposition($0), $0) }
        refused.forEach { XCTAssertFalse(Self.submitsThroughItsComposition($0), $0) }
    }

    /// Le salut de l'onboarding : « Réessayer » renvoyait sous une clé neuve.
    func test_leSalutDeLOnboardingPasseParSaComposition() throws {
        let source = try String(
            contentsOf: repoRoot().appendingPathComponent("apps/ios/Meeshy/Features/Onboarding/OnboardingViewModel.swift"),
            encoding: .utf8
        )
        XCTAssertTrue(source.contains("greetingComposition.submit(text)"), "le salut part par sa composition")
    }

    func test_leDetecteurReconnaitLesFormesDuDepot() {
        let recognised = [
            "let cid = clientMessageId ?? ClientMessageId.generate()",
            "let tempId = ClientMessageId.generate()",
            "newClientMessageId: @escaping () -> String = ClientMessageId.generate,",
            #"let clientMessageId = "cid_\(UUID().uuidString.lowercased())""#,
        ]
        let ignored = [
            "// let cid = ClientMessageId.generate()",
            "/// `ClientMessageId.generate()` au moment de la composition",
            "* ClientMessageId.generate()",
            "ClientMessageId.isValid(cid)",
            #"optimistic: subject.id.hasPrefix("cid_"),"#,
        ]
        recognised.forEach { XCTAssertTrue(Self.mints($0), $0) }
        ignored.forEach { XCTAssertFalse(Self.mints($0), $0) }
    }

    func test_leBalayageVoitBienLArbre() throws {
        let sdkLines = try swiftSources(in: "packages/MeeshySDK/Sources")
            .reduce(0) { $0 + $1.source.split(separator: "\n", omittingEmptySubsequences: false).count }
        let appLines = try swiftSources(in: "apps/ios/Meeshy")
            .reduce(0) { $0 + $1.source.split(separator: "\n", omittingEmptySubsequences: false).count }
        XCTAssertGreaterThan(sdkLines, 500, "le balayage ne lit pas le SDK : le détecteur est aveugle")
        XCTAssertGreaterThan(appLines, 500, "le balayage ne lit pas l'app : le détecteur est aveugle")
    }

    private static let threadReplySubmission = #"replyDispatcher\.submit\(text,[^()]*\bcomposition:\s*replyComposition\)"#

    static func submitsThroughItsComposition(_ source: String) -> Bool {
        source.range(of: threadReplySubmission, options: .regularExpression) != nil
    }

    static func mints(_ line: String) -> Bool {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard !trimmed.hasPrefix("//"), !trimmed.hasPrefix("*") else { return false }
        return trimmed.range(of: mintPattern, options: .regularExpression) != nil
    }

    private func repoRoot() -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
    }

    private func swiftSources(in tree: String) throws -> [(relative: String, source: String)] {
        let root = repoRoot()
        guard let walker = FileManager.default.enumerator(at: root.appendingPathComponent(tree), includingPropertiesForKeys: nil) else {
            return []
        }
        return try walker.compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
            .map { url in
                (url.path.replacingOccurrences(of: root.path + "/", with: ""), try String(contentsOf: url, encoding: .utf8))
            }
    }

    private func mintCounts() throws -> [String: Int] {
        try Self.scannedTrees
            .flatMap { try swiftSources(in: $0) }
            .reduce(into: [String: Int]()) { counts, file in
                let hits = file.source.split(separator: "\n", omittingEmptySubsequences: false)
                    .filter { Self.mints(String($0)) }.count
                if hits > 0 { counts[file.relative, default: 0] += hits }
            }
    }
}
