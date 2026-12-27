import XCTest

/// La légende d'une page de la galerie porte la marque de traduction (#6504, #26315). Garde de SOURCE : la page ne se
/// monte pas sans un document de scène, un lecteur et un post complets ; la loi est prouvée à part
/// (`GallerySceneCaptionContentTests`, `SocialTranslationTests`).
final class SceneFullscreenCaptionTranslationGuardTests: XCTestCase {

    private func source(_ chemin: String) throws -> String {
        try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()   // Views
                .deletingLastPathComponent()   // Unit
                .deletingLastPathComponent()   // MeeshyTests
                .deletingLastPathComponent()   // ios
                .appendingPathComponent(chemin),
            encoding: .utf8
        )
    }

    private var bloc: String {
        get throws { try source("Meeshy/Features/Main/Views/ConversationMediaGalleryView+SceneCaption.swift") }
    }

    /// L'hôte qui tient le post à jour pendant l'ouverture.
    private var hote: String {
        get throws { try source("Meeshy/Features/Main/Views/SocialMediaGalleryPresentation.swift") }
    }

    func test_theCaption_carriesTheMark_andItsSheet() throws {
        let code = try bloc
        XCTAssertTrue(code.contains("accessory: mark"), "la marque se pose à l'emplacement de la légende")
        XCTAssertTrue(code.contains("SocialTranslationMark("))
        XCTAssertTrue(code.contains(".modifier(SocialTranslated(content: content, translation: translation, surface: .dark))"))
        XCTAssertFalse(code.contains("requestMediaCaptionTranslation("), "une seule façon de demander")
    }

    /// La langue choisie appartient au contenu affiché : la page suivante en porte un autre.
    func test_changingPage_forgetsTheChosenLanguage() throws {
        let code = try source("Meeshy/Features/Main/Views/ConversationMediaGalleryView+Captions.swift")
        let start = try XCTUnwrap(code.range(of: "GalleryCaptionBlock("))
        XCTAssertTrue(String(code[start.lowerBound...].prefix(800)).contains(".id(id)"))
    }

    /// **Une traduction arrivée PENDANT que le plein écran est ouvert s'y affiche**
    /// (#6560). Recette staging 2026-09-14 : l'espagnol demandé depuis la feuille
    /// est gravé en 0,6 s, le store du fil le reçoit — et la roue tourne encore
    /// 30 s plus tard ; fermer puis rouvrir montre « Español ». Tant qu'il couvre
    /// le fil, la carte hôte ne relaie pas le post neuf : l'hôte de la galerie
    /// écoute lui-même les traductions de SON post, et c'est le post à jour qu'il
    /// remet aux pages scène.
    func test_uneTraductionArriveePendantLOuverture_sAfficheSansFermer() throws {
        let code = try hote
        XCTAssertTrue(code.contains(".onReceive(SocialSocketManager.shared.mediaCaptionTranslationUpdated"),
                      "L'hôte n'écoute pas les traductions de légende : il attend un post que la carte ne relaie pas.")
        XCTAssertTrue(code.contains(".onReceive(SocialSocketManager.shared.postTranslationUpdated"),
                      "L'hôte n'écoute pas les traductions du texte du post, que la même feuille demande.")
        XCTAssertTrue(code.contains("CaptionTranslationArrival.applying("),
                      "Les traductions reçues ne sont pas pliées sur le post affiché.")
        let contexte = try XCTUnwrap(code.range(of: "GallerySceneContext("), "Les pages scène ne reçoivent plus leur post.")
        XCTAssertTrue(String(code[contexte.lowerBound...].prefix(200)).contains("post: affiche"),
                      "La marque et la feuille lisent le post de la carte, sans les traductions arrivées.")
    }
}
