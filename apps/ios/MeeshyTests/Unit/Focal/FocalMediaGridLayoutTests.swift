import XCTest
import MeeshySDK
@testable import Meeshy

/// F-082 (WS-3), puis #25144 (décision porteur 2026-12-20 : « les grilles de
/// médias suivent les ratios de leurs pièces ») — la table de cases de
/// `FocalMediaGridLayout` traduit la loi PARTAGÉE `MediaGridLayout`, rejouée
/// sur ses dix-neuf vecteurs par `MediaGridLayoutVectorTests` : chaque pièce
/// garde le rapport de son média, et il n'existe plus de hauteur fixe de 180
/// ou de 240.
///
/// Les attendus sont écrits d'après les vecteurs partagés
/// (`packages/shared/fixtures/reading-modes/media-grid.vectors.json`) ou
/// déduits de la loi par des relations (la somme des largeurs et de
/// l'interstice vaut la largeur de la grille ; deux cases empilées et leur
/// interstice valent la hauteur du héros) — jamais recopiés depuis le code
/// qu'ils gardent. Ce qui reste propre au Fil et se garde ici : la
/// traduction de la loi en cases, le « +N » posé sur la dernière case
/// visible, et la largeur de la colonne de contenu.
final class FocalMediaGridLayoutTests: XCTestCase {

    private let gridMaxWidth: CGFloat = 300
    private let gridSpacing: CGFloat = 2
    private let accuracy: CGFloat = 0.001

    private func assertSlot(
        _ slot: FocalMediaSlot,
        width: CGFloat,
        height: CGFloat,
        overflow: Int = 0,
        _ context: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertEqual(slot.width, width, accuracy: accuracy, "[\(context)] largeur", file: file, line: line)
        XCTAssertEqual(slot.height, height, accuracy: accuracy, "[\(context)] hauteur", file: file, line: line)
        XCTAssertEqual(slot.overflowCount, overflow, "[\(context)] « +N »", file: file, line: line)
    }

    // MARK: - Ce qui n'est pas une grille

    func test_slots_withoutAnyPiece_isEmpty() {
        XCTAssertEqual(FocalMediaGridLayout.slots(ratios: []), [])
    }

    /// Une pièce seule n'est pas une grille : son emplacement est celui de
    /// `soloImageSlot` / `soloVideoSlot`, jamais une case de cette table.
    func test_slots_aSinglePiece_isNotAGrid() {
        XCTAssertEqual(FocalMediaGridLayout.slots(ratios: [1.5]), [])
    }

    // MARK: - Deux pièces : une rangée justifiée

    /// Deux paysages 4/3 se posent côte à côte SANS rognage : 149 de large
    /// chacun, 111,75 de haut (vecteur « deux paysages 4/3 ») — et plus 180.
    func test_slots_twoLandscapes_sitSideBySide_atTheirRatio() {
        let slots = FocalMediaGridLayout.slots(ratios: [4.0 / 3.0, 4.0 / 3.0])
        guard slots.count == 2 else { return XCTFail("deux pièces ⇒ deux cases, reçu \(slots.count)") }
        assertSlot(slots[0], width: 149, height: 111.75, "paysage 1")
        assertSlot(slots[1], width: 149, height: 111.75, "paysage 2")
    }

    /// Deux portraits 3/4 montent à la hauteur de leur rapport (198,67), au lieu
    /// d'être rognés dans un cadre de 180 (vecteur « deux portraits 3/4 »).
    func test_slots_twoPortraits_riseToTheirRatio_notToAFixedHeight() {
        let slots = FocalMediaGridLayout.slots(ratios: [0.75, 0.75])
        guard slots.count == 2 else { return XCTFail("deux pièces ⇒ deux cases, reçu \(slots.count)") }
        assertSlot(slots[0], width: 149, height: 198.666667, "portrait 1")
        assertSlot(slots[1], width: 149, height: 198.666667, "portrait 2")
        XCTAssertNotEqual(slots[0].height, 180, "plus aucune hauteur fixe de 180")
    }

    /// Le plancher d'une paire est 0,3 × largeur : deux panoramas 1,8 y touchent
    /// (90 sur 300), à n'importe quelle largeur — jamais 0,5 × largeur.
    func test_slots_twoPanoramas_touchTheFloorOfThreeTenthsOfTheWidth() {
        let atNominalWidth = FocalMediaGridLayout.slots(ratios: [1.8, 1.8])
        XCTAssertEqual(atNominalWidth.map(\.height).first ?? 0, 0.3 * gridMaxWidth, accuracy: accuracy)

        let onAnIPhoneRow = FocalMediaGridLayout.slots(ratios: [1.8, 1.8], maxWidth: 249)
        XCTAssertEqual(onAnIPhoneRow.map(\.height).first ?? 0, 0.3 * 249, accuracy: accuracy)
    }

    /// Les largeurs se partagent au PRORATA des rapports (ici 1,5 et 0,8, tous
    /// deux dans les bornes de la loi) et les deux cases ont la même hauteur.
    func test_slots_aLandscapeAndAPortrait_shareTheWidthInProportionToTheirRatios() {
        let slots = FocalMediaGridLayout.slots(ratios: [1.5, 0.8])
        guard slots.count == 2 else { return XCTFail("deux pièces ⇒ deux cases, reçu \(slots.count)") }
        XCTAssertEqual(slots[0].width * 0.8, slots[1].width * 1.5, accuracy: 1e-6, "largeurs au prorata des rapports")
        XCTAssertEqual(slots[0].width + gridSpacing + slots[1].width, gridMaxWidth, accuracy: accuracy)
        XCTAssertEqual(slots[0].height, slots[1].height, accuracy: accuracy, "une rangée a une hauteur commune")
    }

    // MARK: - Trois pièces : un héros à gauche, deux cases empilées à droite

    /// Le héros garde 60 % de la largeur utile (178,8 / 119,2, comme avant) et
    /// SA hauteur suit son rapport : un portrait 3/4 donne 238,4 (vecteur
    /// « un héros portrait »), les deux cases de droite s'en partagent la hauteur.
    func test_slots_threePieces_aPortraitHero_fixesTheHeightOfTheTwoCellsOnTheRight() {
        let slots = FocalMediaGridLayout.slots(ratios: [0.75, 4.0 / 3.0, 4.0 / 3.0])
        guard slots.count == 3 else { return XCTFail("trois pièces ⇒ trois cases, reçu \(slots.count)") }
        assertSlot(slots[0], width: 178.8, height: 238.4, "héros")
        assertSlot(slots[1], width: 119.2, height: 118.2, "haut droite")
        assertSlot(slots[2], width: 119.2, height: 118.2, "bas droite")
        XCTAssertEqual(slots[1].height + gridSpacing + slots[2].height, slots[0].height, accuracy: accuracy,
                       "les deux cases empilées et leur interstice valent la hauteur du héros")
    }

    /// Un héros paysage ne descend pas sous 0,55 × largeur (vecteur « un héros
    /// paysage prend la hauteur plancher ») : 165 sur 300.
    func test_slots_threePieces_aLandscapeHero_takesTheFloorHeight() {
        let slots = FocalMediaGridLayout.slots(ratios: [16.0 / 9.0, 0.75, 0.75])
        guard slots.count == 3 else { return XCTFail("trois pièces ⇒ trois cases, reçu \(slots.count)") }
        XCTAssertEqual(slots[0].height, 0.55 * gridMaxWidth, accuracy: accuracy)
        assertSlot(slots[1], width: 119.2, height: 81.5, "haut droite")
    }

    // MARK: - Quatre pièces : deux rangées justifiées

    func test_slots_fourLandscapes_makeTwoRowsAtTheirRatio() {
        let slots = FocalMediaGridLayout.slots(ratios: [4.0 / 3.0, 4.0 / 3.0, 4.0 / 3.0, 4.0 / 3.0])
        guard slots.count == 4 else { return XCTFail("quatre pièces ⇒ quatre cases, reçu \(slots.count)") }
        for (index, slot) in slots.enumerated() {
            assertSlot(slot, width: 149, height: 111.75, "paysage \(index + 1)")
        }
    }

    /// Chaque rangée de quatre portraits est bornée à la moitié de la largeur
    /// (150) : la bulle n'est pas haute de deux écrans (vecteur « quatre
    /// portraits »).
    func test_slots_fourPortraits_eachRowIsCappedAtHalfTheWidth() {
        let slots = FocalMediaGridLayout.slots(ratios: [0.75, 0.75, 0.75, 0.75])
        guard slots.count == 4 else { return XCTFail("quatre pièces ⇒ quatre cases, reçu \(slots.count)") }
        for (index, slot) in slots.enumerated() {
            assertSlot(slot, width: 149, height: 0.5 * gridMaxWidth, "portrait \(index + 1)")
        }
    }

    // MARK: - Au-delà de quatre : le « +N » est posé sur la dernière case

    /// Sept pièces : la géométrie de quatre (les trois dernières ne se dessinent
    /// pas), et un « +3 » sur la DERNIÈRE case seulement.
    func test_slots_sevenPieces_showFour_andCarryTheOverflowOnTheLastSlot() {
        let landscape: CGFloat = 4.0 / 3.0
        let seven = FocalMediaGridLayout.slots(ratios: [landscape, landscape, landscape, landscape, 0.75, 0.75, 0.75])
        let four = FocalMediaGridLayout.slots(ratios: [landscape, landscape, landscape, landscape])

        XCTAssertEqual(seven.count, 4)
        XCTAssertEqual(seven.map(\.overflowCount), [0, 0, 0, 3])
        XCTAssertEqual(seven.map(\.width), four.map(\.width), "même géométrie que quatre pièces")
        XCTAssertEqual(seven.map(\.height), four.map(\.height), "même géométrie que quatre pièces")
    }

    func test_slots_exactlyFourPieces_carryNoOverflow() {
        let slots = FocalMediaGridLayout.slots(ratios: [1, 1, 1, 1])
        XCTAssertEqual(slots.map(\.overflowCount), [0, 0, 0, 0])
    }

    func test_slots_fivePieces_carryAnOverflowOfOne() {
        let slots = FocalMediaGridLayout.slots(ratios: [1, 1, 1, 1, 1])
        XCTAssertEqual(slots.map(\.overflowCount), [0, 0, 0, 1])
    }

    /// Une colonne sans place (largeur nulle à la première mesure de la rangée)
    /// ne vide pas la table : la rangée indexe `slots` par pièce visible, donc
    /// chaque pièce garde sa case — de taille nulle — et le « +N » reste sur la
    /// dernière.
    func test_slots_withoutRoom_stillHoldOneEmptySlotPerVisiblePiece() {
        let three = FocalMediaGridLayout.slots(ratios: [1, 1, 1], maxWidth: 0)
        XCTAssertEqual(three, Array(repeating: FocalMediaSlot(width: 0, height: 0), count: 3))

        let six = FocalMediaGridLayout.slots(ratios: [1, 1, 1, 1, 1, 1], maxWidth: -10)
        XCTAssertEqual(six.map(\.width), [0, 0, 0, 0])
        XCTAssertEqual(six.map(\.height), [0, 0, 0, 0])
        XCTAssertEqual(six.map(\.overflowCount), [0, 0, 0, 2])
    }

    // MARK: - Rapports inconnus et largeur de la colonne

    /// Un média dont la taille est inconnue (`nil`) vaut 4/3 — le rapport d'une
    /// photo d'appareil, celui que la loi donne partout.
    func test_slots_unknownRatios_areFourByThree() {
        XCTAssertEqual(
            FocalMediaGridLayout.slots(ratios: [nil, nil]),
            FocalMediaGridLayout.slots(ratios: [4.0 / 3.0, 4.0 / 3.0])
        )
        XCTAssertEqual(
            FocalMediaGridLayout.slots(ratios: [nil, nil, nil, nil]),
            FocalMediaGridLayout.slots(ratios: [4.0 / 3.0, 4.0 / 3.0, 4.0 / 3.0, 4.0 / 3.0])
        )
    }

    /// Le Fil lit `gridMaxWidth` et l'interstice de la loi partagée : un seul
    /// jeu de constantes pour les deux surfaces.
    func test_gridConstants_matchTheSharedLaw() {
        XCTAssertEqual(FocalMediaGridLayout.gridMaxWidth, 300)
        XCTAssertEqual(FocalMediaGridLayout.gridSpacing, 2)
        XCTAssertEqual(FocalMediaGridLayout.gridSpacing, MediaGridLayout.defaultSpacing)
    }
}

// MARK: - Vidéo solo au format réel (2026-08-21)

extension FocalMediaGridLayoutTests {

    /// Une vidéo portrait 9:16 n'est plus letterboxée dans un 300 × 240 : la
    /// hauteur est plafonnée par la MÊME loi que la bulle (1.6 × largeur) et la
    /// largeur suit le format — aucune bande noire.
    func test_soloVideoSlot_portrait_followsTheAspectRatio_capped() {
        let slot = FocalMediaGridLayout.soloVideoSlot(aspectRatio: 9.0 / 16.0)
        XCTAssertEqual(slot.height, 480)
        XCTAssertEqual(slot.width, 270)
        XCTAssertEqual(slot.overflowCount, 0)
    }

    func test_soloVideoSlot_landscape16by9_keepsFullWidth() {
        let slot = FocalMediaGridLayout.soloVideoSlot(aspectRatio: 16.0 / 9.0)
        XCTAssertEqual(slot.width, 300)
        XCTAssertEqual(slot.height, 169)
    }

    func test_soloVideoSlot_withoutMetadata_assumes16by9() {
        XCTAssertEqual(
            FocalMediaGridLayout.soloVideoSlot(aspectRatio: nil),
            FocalMediaGridLayout.soloVideoSlot(aspectRatio: 16.0 / 9.0)
        )
        XCTAssertEqual(
            FocalMediaGridLayout.soloVideoSlot(aspectRatio: 0),
            FocalMediaGridLayout.soloVideoSlot(aspectRatio: 16.0 / 9.0)
        )
    }

    func test_soloVideoSlot_square_isBoundedByTheGridWidth() {
        let slot = FocalMediaGridLayout.soloVideoSlot(aspectRatio: 1)
        XCTAssertEqual(slot.width, 300)
        XCTAssertEqual(slot.height, 300)
    }

    /// Parité avec la loi de la bulle : même plafond (1.6), même repli.
    func test_soloVideoSlot_heightMatchesTheBubbleLaw() {
        var attachment = MeeshyMessageAttachment(id: "a", mimeType: "video/mp4", fileUrl: "https://x/v.mp4", uploadedBy: "u")
        attachment.width = 720
        attachment.height = 1280
        let expected = attachment.videoHeight(forWidth: FocalMediaGridLayout.gridMaxWidth, maxRatio: FocalMediaGridLayout.soloVideoMaxHeightRatio).rounded()
        XCTAssertEqual(FocalMediaGridLayout.soloVideoSlot(aspectRatio: attachment.videoAspectRatio).height, expected)
    }

    // MARK: - La grille tient dans la colonne de contenu (#7881)

    /// iPhone 16 Pro : 402 − 2 × 12 de section = 378 pour la rangée ;
    /// − 2 × 16 de marge − 29 de colonne du nom (le média part de la colonne
    /// du nom, #7995) − 62 de colonne d'heure − 6 d'espacement = 249.
    func test_gridWidth_onAnIPhone16ProRow_fitsTheContentColumn() {
        XCTAssertEqual(FocalMediaGridLayout.gridWidth(rowWidth: 378), 249)
    }

    /// 300 + 2 × 16 + 29 + 62 + 6 = 429 : la première rangée où le gabarit tient.
    func test_gridWidth_onAWideRow_keepsTheNominalWidth() {
        XCTAssertEqual(FocalMediaGridLayout.gridWidth(rowWidth: 429), gridMaxWidth)
        XCTAssertEqual(FocalMediaGridLayout.gridWidth(rowWidth: 428), gridMaxWidth - 1)
    }

    func test_gridWidth_withoutAKnownRowWidth_keepsTheNominalWidth() {
        XCTAssertEqual(FocalMediaGridLayout.gridWidth(rowWidth: nil), gridMaxWidth)
        XCTAssertEqual(FocalMediaGridLayout.gridWidth(rowWidth: 0), gridMaxWidth)
    }

    /// La grille suit la largeur donnée (la colonne de contenu) : à 249, la
    /// rangée d'une paire et celles de quatre pièces la remplissent exactement,
    /// et la vidéo seule reste dans la colonne.
    func test_slots_followTheGivenWidth() {
        let width: CGFloat = 249

        let pair = FocalMediaGridLayout.slots(ratios: [4.0 / 3.0, 4.0 / 3.0], maxWidth: width)
        guard pair.count == 2 else { return XCTFail("deux pièces ⇒ deux cases, reçu \(pair.count)") }
        assertSlot(pair[0], width: 123.5, height: 92.625, "paire à 249")
        XCTAssertEqual(pair[0].width + gridSpacing + pair[1].width, width, accuracy: accuracy)

        let hero = FocalMediaGridLayout.slots(ratios: [0.75, 4.0 / 3.0, 4.0 / 3.0], maxWidth: width)
        guard hero.count == 3 else { return XCTFail("trois pièces ⇒ trois cases, reçu \(hero.count)") }
        XCTAssertEqual(hero[0].width + gridSpacing + hero[1].width, width, accuracy: accuracy)

        let quad = FocalMediaGridLayout.slots(ratios: [4.0 / 3.0, 4.0 / 3.0, 4.0 / 3.0, 4.0 / 3.0], maxWidth: width)
        guard quad.count == 4 else { return XCTFail("quatre pièces ⇒ quatre cases, reçu \(quad.count)") }
        XCTAssertEqual(quad[2].width + gridSpacing + quad[3].width, width, accuracy: accuracy)

        XCTAssertLessThanOrEqual(FocalMediaGridLayout.soloVideoSlot(aspectRatio: 16.0 / 9.0, maxWidth: width).width, width)
    }
}

// MARK: - Une image seule s'affiche entière, à ses proportions (#18678)

/// Retour porteur : la miniature d'une image seule était recadrée dans un
/// 300 × 240 fixe. Sa case suit désormais le ratio réel, bornée en largeur et
/// en hauteur ; l'image s'y pose en `.fit`, donc jamais coupée.
extension FocalMediaGridLayoutTests {

    func test_soloImageFrame_portrait9by16_isBoundedByTheHeightAndKeepsTheRatio() {
        let size = BubbleSoloImageFrame.size(width: 1080, height: 1920, maxWidth: 300)
        XCTAssertEqual(size, CGSize(width: 270, height: 480))
    }

    func test_soloImageFrame_landscape16by9_keepsTheFullWidth() {
        let size = BubbleSoloImageFrame.size(width: 1920, height: 1080, maxWidth: 300)
        XCTAssertEqual(size, CGSize(width: 300, height: 169))
    }

    func test_soloImageFrame_square_isASquareOfTheGridWidth() {
        XCTAssertEqual(BubbleSoloImageFrame.size(width: 1000, height: 1000, maxWidth: 300),
                       CGSize(width: 300, height: 300))
        XCTAssertEqual(BubbleSoloImageFrame.size(width: 1000, height: 1000, maxWidth: 249),
                       CGSize(width: 249, height: 249))
    }

    /// Un panorama 8:1 ne tombe pas sous la hauteur minimale : la case garde
    /// un plancher, l'image y est posée entière (bandes, jamais de coupe).
    func test_soloImageFrame_extremePanorama_keepsAMinimumHeight() {
        let size = BubbleSoloImageFrame.size(width: 4000, height: 500, maxWidth: 300)
        XCTAssertEqual(size, CGSize(width: 300, height: BubbleSoloImageFrame.minSide))
    }

    func test_soloImageFrame_extremeTallImage_keepsAMinimumWidth() {
        let size = BubbleSoloImageFrame.size(width: 100, height: 2000, maxWidth: 300)
        XCTAssertEqual(size, CGSize(width: BubbleSoloImageFrame.minSide, height: 480))
    }

    func test_soloImageFrame_withoutDimensions_fallsBackToTheHistoricFrame() {
        let fallback = CGSize(width: 300, height: BubbleSoloImageFrame.fallbackHeight)
        XCTAssertEqual(BubbleSoloImageFrame.size(width: nil, height: nil, maxWidth: 300), fallback)
        XCTAssertEqual(BubbleSoloImageFrame.size(width: 0, height: 1080, maxWidth: 300), fallback)
        XCTAssertEqual(BubbleSoloImageFrame.size(width: 1920, height: -1, maxWidth: 300), fallback)
    }

    /// Même plafond de hauteur que la vidéo seule : une image et une vidéo
    /// portrait de même format occupent la même case.
    func test_soloImageFrame_sharesTheSoloVideoHeightCap() {
        XCTAssertEqual(BubbleSoloImageFrame.maxHeightRatio, FocalMediaGridLayout.soloVideoMaxHeightRatio)
    }

    func test_focalSoloImageSlot_followsTheBubbleLaw() {
        let slot = FocalMediaGridLayout.soloImageSlot(width: 1080, height: 1920, maxWidth: 249)
        let expected = BubbleSoloImageFrame.size(width: 1080, height: 1920, maxWidth: 249)
        XCTAssertEqual(slot, FocalMediaSlot(width: expected.width, height: expected.height))
    }

    /// La bulle et le Fil posent la case seule par cette loi et l'image en
    /// `.fit` ; la grille à 2, 3 et 4+ pièces reste en remplissage.
    func test_bothSurfaces_drawTheSoloImageWholeAndKeepTheGridFilled() throws {
        let iosRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let bubble = AppSourceGuard.stripComments(try String(
            contentsOf: iosRoot.appendingPathComponent("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift"),
            encoding: .utf8))
        let focal = AppSourceGuard.stripComments(try String(
            contentsOf: iosRoot.appendingPathComponent("Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift"),
            encoding: .utf8))
        XCTAssertTrue(bubble.contains("BubbleSoloImageFrame.size("), "la bulle doit dimensionner l'image seule par la loi")
        XCTAssertFalse(bubble.contains("solo: true)\n                    .frame(width: gridMaxWidth, height: 240)"),
                       "l'image seule ne se recadre plus dans un 300 × 240 fixe")
        XCTAssertTrue(focal.contains("FocalMediaGridLayout.soloImageSlot("), "le Fil doit dimensionner l'image seule par la loi")
        XCTAssertTrue(bubble.contains("solo ? .fit : .fill"), "la case seule de la bulle pose l'image entière")
        XCTAssertTrue(focal.contains(".fit : .fill"), "la case seule du Fil pose l'image entière")
    }
}

// MARK: - Une loi, deux surfaces : la bulle et le Fil posent la même grille (#25144)

/// La bulle (`BubbleStandardLayout+Media`) et le Fil (`FocalAttachmentBlock`)
/// posent leurs deux, trois et quatre pièces par la MÊME fonction
/// (`MediaGridLayout.make`) nourrie des MÊMES rapports (`MediaGridLayout.ratios(of:)`),
/// et ni l'une ni l'autre ne garde de hauteur fixe de grille. Ce témoin est de
/// SOURCE parce que les deux grilles sont des vues SwiftUI : leur géométrie
/// pure est éprouvée par `MediaGridLayoutVectorTests` et par les tests de
/// cases ci-dessus, ce qui reste à garder est que les deux hôtes la LISENT.
extension FocalMediaGridLayoutTests {

    private func strippedSource(_ relativePath: String) throws -> String {
        let iosRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return AppSourceGuard.stripComments(try String(
            contentsOf: iosRoot.appendingPathComponent(relativePath), encoding: .utf8))
    }

    func test_bothSurfaces_readTheSharedGridLaw_andKeepNoFixedGridHeight() throws {
        let bubble = try strippedSource("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
        let focal = try strippedSource("Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift")

        XCTAssertTrue(bubble.contains("MediaGridLayout.make("), "la bulle pose sa grille par la loi partagée")
        XCTAssertTrue(bubble.contains("MediaGridLayout.ratios(of: items)"), "la bulle donne à la loi le rapport de chaque pièce")
        XCTAssertTrue(focal.contains("MediaGridLayout.make("), "le Fil pose sa grille par la loi partagée")
        XCTAssertTrue(focal.contains("MediaGridLayout.ratios(of: items)"), "le Fil donne à la loi le rapport de chaque pièce")

        XCTAssertFalse(bubble.contains(".frame(width: gridMaxWidth, height: 180)"), "la paire de la bulle n'a plus de hauteur fixe")
        XCTAssertFalse(bubble.contains(".frame(width: gridMaxWidth, height: 240)"), "trois et quatre pièces n'ont plus de hauteur fixe")
        XCTAssertFalse(focal.contains("height: 180"), "le Fil n'a plus de case de 180")
        XCTAssertFalse(focal.contains("height: 240"), "le Fil n'a plus de case de 240")
    }

    /// La géométrie dépend de la taille déclarée de chaque pièce : une pièce
    /// dont la taille arrive APRÈS coup (métadonnées de l'envoi) doit franchir
    /// la porte `Equatable` du bloc, sans quoi la grille resterait posée sur le
    /// rapport de repli (4/3).
    @MainActor
    func test_focalAttachmentBlock_equality_followsTheDeclaredSizeOfItsPieces() {
        func block(width: Int?, height: Int?) -> FocalAttachmentBlock {
            let first = MeeshyMessageAttachment(id: "p1", mimeType: "image/jpeg", fileUrl: "https://x/p1.jpg",
                                                width: width, height: height, uploadedBy: "u")
            let second = MeeshyMessageAttachment(id: "p2", mimeType: "image/jpeg", fileUrl: "https://x/p2.jpg",
                                                 width: 800, height: 600, uploadedBy: "u")
            return FocalAttachmentBlock(items: [first, second], accentHex: "#31B6BA", messageDeliveryStatus: .sent)
        }

        XCTAssertEqual(block(width: 800, height: 600), block(width: 800, height: 600))
        XCTAssertNotEqual(block(width: nil, height: nil), block(width: 800, height: 600),
                          "une taille qui arrive repose la grille")
        XCTAssertNotEqual(block(width: 800, height: 600), block(width: 600, height: 800),
                          "un portrait n'est pas un paysage : le rapport change, la grille aussi")
    }
}
