import SwiftUI
import XCTest
import MeeshySDK
@testable import Meeshy

/// **LA CARTE DU FIL EST UN TYPE VALEUR : SA TAILLE ET CELLE DE SON `BODY` SONT DES BUDGETS** (#24909).
///
/// Ouvrir le Feed plantait l'iPhone d'un `EXC_BAD_ACCESS` dans la page de garde du thread principal (1 008 Ko), avec
/// 150 cadres seulement. Les cadres Meeshy en réservaient 27 Ko ; le reste partait dans la centaine de cadres génériques
/// de SwiftUI et d'AttributeGraph. Compilés hors du module, jamais spécialisés, ils réservent sur la pile la taille de la
/// valeur de vue et de son `Body` qu'ils manipulent. La pile ne déborde pas par sa PROFONDEUR mais par sa LARGEUR —
/// même défaut que `ConversationView` (#6213 bis). Le simulateur, qui hérite des 8 Mo de macOS, ne le voit pas.
///
/// Mesuré avant le correctif : `FeedPostCard` 6 353 o et son `Body` **44 928 o** — chaque sous-vue y recopiait la
/// publication (`FeedPost`, 2 480 o, dont la publication citée et la scène), la barre d'actions y pesait 10 560 o (un
/// `ShareSubject` qui portait des `Message` en ligne), la couche galerie deux `ComposerSeedTarget?` de 5,8 Ko chacun.
/// Ces champs vivent désormais sur le tas (`HeapBoxed`, `Indirect`, `indirect enum`). Déplacer le dernier maillon
/// (1393f5a3ee, la requête Imager construite au toucher) n'y changeait rien : le suivant tombait à la même place.
///
/// Un budget se lit sur une mesure : il dit qu'un champ ajouté ne regonfle pas la chaîne en silence. Le relever demande
/// de mesurer la pile sur un iPhone, jamais sur le simulateur.
final class FeedPostCardValueSizeGuardTests: XCTestCase {

    private static let budgets: [(String, Int, Int)] = [
        ("FeedPost", MemoryLayout<FeedPost>.size, 768),
        ("RepostContent", MemoryLayout<RepostContent>.size, 576),
        ("FeedPostCard", MemoryLayout<FeedPostCard>.size, 2_560),
        ("FeedPostCard.Body", MemoryLayout<FeedPostCard.Body>.size, 12_288),
        ("FeedPostActionsBar", MemoryLayout<FeedPostActionsBar>.size, 512),
        ("ShareSubject", MemoryLayout<ShareSubject>.size, 16),
        ("SharedContentWrapper", MemoryLayout<SharedContentWrapper>.size, 64),
        ("ComposerSeedTarget", MemoryLayout<ComposerSeedTarget>.size, 128),
        ("AudioFullscreenSource", MemoryLayout<AudioFullscreenSource>.size, 256),
        ("CommentImagerButton", MemoryLayout<CommentImagerButton>.size, 64),
        ("SocialVoiceTranslated", MemoryLayout<SocialVoiceTranslated>.size, 96),
        ("FeedPostRow", MemoryLayout<FeedPostRow>.size, 1_536),
        ("FeedView", MemoryLayout<FeedView>.size, 3_072),
    ]

    func test_feedChain_staysWithinItsValueBudgets() {
        Self.budgets.forEach { print("SIZE \($0.0)=\($0.1)") }
        let over = Self.budgets.filter { $0.1 > $0.2 }
        XCTAssertTrue(over.isEmpty, """
            Hors budget : \(over.map { "\($0.0)=\($0.1) o (budget \($0.2))" }.joined(separator: ", ")).
            Un champ lourd porté par valeur dans la chaîne du fil se range sur le tas (`HeapBoxed` dans le SDK, \
            `Indirect` dans l'app) ; une sous-vue reçoit des valeurs, jamais le modèle entier en double (#24909).
            """)
    }

    /// Sans ce témoin, la garde ci-dessus mesurerait 8 octets et passerait toujours : sous
    /// `SWIFT_ENABLE_OPAQUE_TYPE_ERASURE`, `some View` devient `DebugReplaceableView`.
    func test_bodyMeasure_isTheRealViewTree() {
        XCTAssertFalse(String(reflecting: FeedPostCard.Body.self).contains("DebugReplaceableView"))
        XCTAssertGreaterThan(MemoryLayout<FeedPostCard.Body>.size, 1_024)
    }

    func test_heapBoxedFields_keepValueSemantics() {
        let quoted = RepostContent(id: "r", author: "a", content: "x")
        var original = FeedPost(author: "a", content: "x", repost: quoted)
        let copy = original
        original.repost = nil
        XCTAssertNil(original.repost)
        XCTAssertEqual(copy.repost?.id, "r")
    }
}
