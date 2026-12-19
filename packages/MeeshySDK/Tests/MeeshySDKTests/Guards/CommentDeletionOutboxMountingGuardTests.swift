import XCTest
@testable import MeeshySDK

/// **L'enfileur de la suppression d'un commentaire est NOMMÉ** (#24930).
///
/// `OutboxKind.deleteComment` a vécu déclaré, avec son payload et son
/// dispatcher, et **aucun site de production ne l'enfilait** : réseau coupé,
/// les trois sites qui suppriment un commentaire rendaient leur optimiste sous
/// le doigt et le geste était perdu. Rien ne rougissait — le genre compilait,
/// son dispatcher était exercé depuis un enregistrement fabriqué à la main.
///
/// Même forme que `CommentReactionOutboxMountingGuardTests` (#24817), un cran
/// plus bas dans le même écran : la question n'est pas « le dispatcher est-il
/// juste ? » mais **« qui ENFILE ce qu'il dispatche ? »**.
///
/// **Ce que ce témoin garde, et lui seul** : que l'enfileur est CE site-là — le
/// repli du transport, après l'appel REST. La propriété de CLASSE est tenue par
/// `OutboxKindEnqueuerInventoryGuardTests` (#24895), dont ce lot retire
/// l'entrée d'orphelin de ce genre : les deux sens du cliquet se répondent.
final class CommentDeletionOutboxMountingGuardTests: XCTestCase {

    /// Le site attendu, nommé : c'est le repli du transport, après le REST
    /// (`CommentDeletionTransport.enqueue`).
    private static let expectedHost = "apps/ios/Meeshy/Features/Main/Views/CommentDeletionTransport.swift"

    func test_aProductionSiteEnqueuesTheCommentDeletionKind() throws {
        let hosts = try OutboxEnqueuerSweep().productionEnqueuers(of: "deleteComment")

        XCTAssertFalse(
            hosts.isEmpty,
            "`.deleteComment` est déclaré, son payload et son dispatcher aussi — et personne ne l'enfile : hors ligne, la suppression est PERDUE"
        )
        XCTAssertTrue(
            hosts.contains(Self.expectedHost),
            "l'enfileur attendu est \(Self.expectedHost) ; trouvés : \(hosts.sorted())"
        )
    }
}
