import XCTest
@testable import MeeshySDK
@testable import MeeshyUI

/// **Le repli d'une ligne de réaction gravée avant son emoji est un JUMEAU, et
/// cette cible est la seule qui voit les deux** (#24817).
///
/// `ToggleLikeCommentPayload.legacyEmoji` vit dans `MeeshySDK` ; le cœur du
/// produit vit dans `MeeshyQuickReactions.heart`, dans `MeeshyUI` — une cible
/// qui DÉPEND de `MeeshySDK`, donc inatteignable depuis elle. Le littéral ne
/// peut pas être importé : il est recopié.
///
/// Une divergence ne se verrait depuis aucun des deux fichiers, et son
/// symptôme serait muet — un rejeu hors ligne qui pose une réaction que
/// personne n'a touchée. D'où ce témoin, dans la seule cible où les deux
/// modules sont visibles à la fois.
final class ToggleLikeCommentLegacyEmojiParityTests: XCTestCase {

    func test_legacyEmoji_isTheProductHeart() {
        XCTAssertEqual(
            ToggleLikeCommentPayload.legacyEmoji,
            MeeshyQuickReactions.heart,
            "le repli d'une ligne durable doit être le cœur que le produit sert, pas un littéral qui lui ressemble"
        )
    }

    /// Ce qui rend le repli légitime n'est pas sa place dans la liste rapide —
    /// `standard` commence par 👍 — mais le fait que `heart` soit l'émoji du
    /// geste SIMPLE (double-tap, appui bref sur le cœur), le seul que le
    /// commentaire servait quand ces lignes-là ont pu être gravées.
    ///
    /// `@MainActor` parce que `standard` l'est : la cible `MeeshyUI` compile
    /// sous `defaultIsolation: MainActor`, et seul `heart` y est déclaré
    /// `nonisolated`. Le bundle de tests, lui, garde `nonisolated` par défaut —
    /// un corps qui touche l'UI y opte explicitement (`Package.swift`).
    @MainActor
    func test_productHeart_isCarriedByTheQuickList() {
        XCTAssertTrue(MeeshyQuickReactions.standard.contains(MeeshyQuickReactions.heart))
    }
}
