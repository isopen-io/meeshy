import XCTest
@testable import MeeshySDK

/// **L'enfileur de la réaction d'un commentaire est NOMMÉ** (#24817).
///
/// `OutboxKind.toggleLikeComment` a vécu déclaré, avec son payload et son
/// dispatcher, et **aucun site de production ne l'enfilait** : hors ligne
/// complet, la réaction d'un commentaire n'entrait nulle part, l'optimiste
/// était annulé sous le doigt, et le geste était perdu. Rien ne rougissait —
/// le genre compilait, son dispatcher était testé, et deux témoins
/// l'exerçaient depuis un enregistrement fabriqué à la main.
///
/// > Un genre sans enfileur est indiscernable d'un genre enfilé : les deux
/// > compilent, les deux ont des témoins, et seul le second fait quelque
/// > chose. La question n'est pas « le dispatcher est-il juste ? » mais
/// > **« qui ENFILE ce qu'il dispatche ? »**.
///
/// **Ce que ce témoin garde, et lui seul** : que l'enfileur est CE site-là —
/// le dernier repli du transport, après le socket et le REST. La propriété de
/// CLASSE — chaque `OutboxKind` confronté à ses enfileurs, avec deux
/// inventaires déclarés pour ceux qu'un autre chemin sert et ceux que personne
/// ne sert — est tenue par `OutboxKindEnqueuerInventoryGuardTests` (#24895),
/// qui partage le même balayage (`OutboxEnqueuerSweep`).
final class CommentReactionOutboxMountingGuardTests: XCTestCase {

    /// Le site attendu, nommé : c'est le dernier repli du transport, après le
    /// socket et le REST (`CommentHeartTransport.enqueue`).
    private static let expectedHost = "apps/ios/Meeshy/Features/Main/Views/CommentHeartTransport.swift"

    func test_aProductionSiteEnqueuesTheCommentReactionKind() throws {
        let hosts = try OutboxEnqueuerSweep().productionEnqueuers(of: "toggleLikeComment")

        XCTAssertFalse(
            hosts.isEmpty,
            "`.toggleLikeComment` est déclaré, son payload et son dispatcher aussi — et personne ne l'enfile : hors ligne, la réaction est PERDUE"
        )
        XCTAssertTrue(
            hosts.contains(Self.expectedHost),
            "l'enfileur attendu est \(Self.expectedHost) ; trouvés : \(hosts.sorted())"
        )
    }
}
