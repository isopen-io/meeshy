import CoreImage
import XCTest
@testable import Meeshy

/// **« Effets » entre Filtres et Cadres, et la famille choisie descend au niveau
/// de son rail** (#10311, directive porteur 2026-10-12).
@MainActor
final class ComposerLookEffectsFamilyTests: XCTestCase {

    // MARK: - Filtres · Effets · Cadres

    func test_families_areFiltersThenEffectsThenFrames() {
        XCTAssertEqual(ComposerLookFamily.allCases, [.filters, .effects, .frames])
    }

    // MARK: - #18639 — une seule entrée « Effets » au rail

    func test_rail_offersOneLooksEntry_effects_withTheCallWordAndPictogram() {
        XCTAssertEqual(ComposerLookStripRule.railFamily, .effects)
        XCTAssertEqual(ComposerCaptureCopy.looksName, CallControlsCopy.effectsCaption, "le mot de l'appel")
        XCTAssertEqual(ComposerCaptureCopy.looksSymbol, "wand.and.stars")
    }

    func test_rail_mountsOneLooksEntry_neverTheFamilies() throws {
        let bande = try Self.code("Meeshy/Features/Composer/ComposerLookStrip.swift")
        let debut = try XCTUnwrap(bande.range(of: "struct ComposerLookRail: View {"))
        let fin = try XCTUnwrap(bande.range(of: "struct ComposerLookStrip: View {", range: debut.upperBound..<bande.endIndex))
        let rail = String(bande[debut.upperBound..<fin.lowerBound])
        XCTAssertFalse(rail.contains("ComposerLookFamily.allCases"), "plus Filtres · Effets · Cadres")
        XCTAssertTrue(rail.contains("ComposerCaptureCopy.looksName"))
        let bas = try Self.code("Meeshy/Features/Composer/ComposerCaptureBottomRow.swift")
        XCTAssertEqual(bas.components(separatedBy: "session.toggleFamily(ComposerLookStripRule.railFamily)").count - 1, 3,
                       "capture, bande ouverte et retouche ouvrent la même bande mêlée")
    }

    func test_toggleTheLooksEntry_opensThenFoldsTheMixedBand() {
        let session = ComposerCaptureSession(stage: .armed)
        session.toggleFamily(ComposerLookStripRule.railFamily)
        XCTAssertNotNil(session.openFamily)
        XCTAssertEqual(ComposerLookStripFilterRule.items(ComposerLookStripFilter()).count,
                       1 + ComposerLookStripFilterRule.catalogue.count, "la bande mêle filtres, effets et cadres")
        session.toggleFamily(ComposerLookStripRule.railFamily)
        XCTAssertNil(session.openFamily, "la retoucher la replie")
    }

    func test_effectsBand_startsWithNone_andOffersTheCallEffects() {
        let bande = ComposerLookStripRule.items(.effects)
        XCTAssertEqual(bande, CallFaceEffect.allCases.map { ComposerLookStripItem.effect($0) })
        XCTAssertEqual(bande.first, .effect(.none), "« Aucun » en tête : on revient à la prise nue d'un toucher")
    }

    func test_effectsFamily_wearsTheCallWord_andItsOwnPictogram() {
        XCTAssertEqual(ComposerCaptureCopy.familyName(.effects), CallControlsCopy.effectsCaption, "le mot de l'appel")
        let pictos = ComposerLookFamily.allCases.map(ComposerCaptureCopy.familySymbol)
        XCTAssertEqual(Set(pictos).count, pictos.count, "trois familles, trois pictogrammes")
        XCTAssertEqual(ComposerCaptureCopy.itemName(.effect(.toad)), CallEffectsCopy.name(.toad))
    }

    // MARK: - Filtre, effet et cadre se combinent

    func test_choosingAnEffect_keepsTheFilterAndTheFrame() throws {
        let cadre = try XCTUnwrap(Self.firstRealFrame())
        let avant = ComposerPhotoLook(filter: .warm, frame: cadre)
        let apres = ComposerLookStripRule.look(of: .effect(.angel), combinedWith: avant)
        XCTAssertEqual(apres, ComposerPhotoLook(filter: .warm, frame: cadre, effect: .angel))
        XCTAssertTrue(ComposerLookStripRule.isChosen(.effect(.angel), in: apres))
    }

    func test_choosingAFilterOrAFrame_keepsTheEffect() throws {
        let cadre = try XCTUnwrap(Self.firstRealFrame())
        let avant = ComposerPhotoLook(effect: .demon)
        XCTAssertEqual(ComposerLookStripRule.look(of: .filter(.cool), combinedWith: avant).effect, .demon)
        XCTAssertEqual(ComposerLookStripRule.look(of: .frame(cadre), combinedWith: avant).effect, .demon)
    }

    func test_anEffect_touchesTheLook_andIsPaintedLive() {
        let regard = ComposerPhotoLook(effect: .volcano)
        XCTAssertFalse(regard.isUntouched, "une prise avec effet ne part pas brute")
        XCTAssertTrue(ComposerLiveLookRule.rendersLive(regard))
        XCTAssertEqual(regard.withoutFrame.effect, .volcano, "le temps que le cadre cuise, l'effet reste")
        XCTAssertNotEqual(regard.captureFrameId, ComposerPhotoLook().captureFrameId,
                          "un autre effet est une autre version dans Photos")
    }

    // MARK: - Le peintre unique pose l'effet partout

    func test_apply_withoutEffectNorNaturalComplexion_returnsTheSameImage() {
        let image = CIImage(color: .red).cropped(to: CGRect(x: 0, y: 0, width: 90, height: 160))
        let reglage = SkinRetouchSetting(smoothingIntensity: 0.4, naturalComplexionEnabled: false)
        let rendu = ComposerFaceEffects.live.apply(.none, to: image, probing: image, still: true,
                                                   setting: reglage, isConstrained: false)
        XCTAssertTrue(rendu === image, "sans effet ni Teint naturel, rien n'est calculé")
    }

    /// OPUS-15 — le Teint naturel se cherche un visage ; sans visage, l'image repart telle quelle.
    func test_apply_naturalComplexionWithoutFace_returnsTheSameImage() {
        let image = CIImage(color: .red).cropped(to: CGRect(x: 0, y: 0, width: 90, height: 160))
        let rendu = ComposerFaceEffects.export().apply(.none, to: image, probing: image, still: true,
                                                       setting: .standard, isConstrained: false)
        XCTAssertTrue(rendu === image, "sans visage, le Teint naturel ne touche rien")
    }

    func test_probeSize_keepsProportions_inEvenPixels_neverLargerThanTheSource() {
        XCTAssertEqual(ComposerFaceEffects.probeSize(of: CGSize(width: 1080, height: 1920)), CGSize(width: 360, height: 640))
        XCTAssertEqual(ComposerFaceEffects.probeSize(of: CGSize(width: 162, height: 288)), CGSize(width: 162, height: 288))
        XCTAssertEqual(ComposerFaceEffects.probeSize(of: .zero), .zero)
    }

    func test_painter_photoAndExport_carryTheEffect() throws {
        let peintre = try Self.code("Meeshy/Features/Composer/ComposerLookPainter.swift")
        XCTAssertTrue(peintre.contains("faces.apply(look.effect, to: tonifiee, probing: source, still: still,\n"),
                      "l'effet se pose à l'étage du visage ; la tenue de l'appareil suit (OPUS-14)")
        XCTAssertTrue(peintre.contains("rotation: faceRotation) },"))
        XCTAssertTrue(peintre.contains("declared: ComposerPhotoLookRule.colorSpace(of: image), still: true, overlay: overlay, headroom: headroom)"),
                      "la photo cherche son visage sur elle, et le texte de la retouche (#12591) part avec elle")
        let export = try Self.code("Meeshy/Features/Composer/ComposerLookVideoExporter.swift")
        XCTAssertTrue(export.contains("let visages = ComposerFaceEffects.export()"))
        XCTAssertTrue(export.contains("faces: visages, overlay: overlay)"),
                      "la vidéo qui part porte l'effet vu à l'aperçu, et le texte de la retouche (#12591)")
    }

    // MARK: - La famille ouverte descend au niveau de son rail

    func test_editScene_anOpenFamily_takesThePlaceOfTheToolsRow() {
        XCTAssertEqual(ComposerEditScene.bottomReserve([.band]), ComposerEditScene.familyRow + ComposerEditScene.gap * 2,
                       "la bande ne s'empile plus au-dessus des outils")
        XCTAssertGreaterThanOrEqual(ComposerEditScene.familyRow,
                                    ComposerEditScene.bandHeight + 2 * ComposerTriggerOutline.outset)
    }

    func test_bottomRow_editing_putsTheBandBesideItsRail_neverAbove() throws {
        let bas = try Self.code("Meeshy/Features/Composer/ComposerCaptureBottomRow.swift")
        XCTAssertTrue(bas.contains("if session.openFamily != nil {\n                familyRow"))
        let rangee = try XCTUnwrap(bas.range(of: "private var familyRow: some View {"))
        let fin = try XCTUnwrap(bas.range(of: "private func mediaTrack", range: rangee.upperBound..<bas.endIndex))
        let corps = String(bas[rangee.upperBound..<fin.lowerBound])
        XCTAssertTrue(corps.contains("HStack("), "le rail et la bande sur la même rangée")
        let rail = try XCTUnwrap(corps.range(of: "ComposerLookRail("))
        let bande = try XCTUnwrap(corps.range(of: "ComposerLookStrip("))
        XCTAssertLessThan(rail.lowerBound, bande.lowerBound, "le rail à gauche, la bande à sa droite")
        let panneaux = try XCTUnwrap(bas.range(of: "private var editPanelsAndTools: some View {"))
        let finPanneaux = try XCTUnwrap(bas.range(of: "private var familyRow", range: panneaux.upperBound..<bas.endIndex))
        XCTAssertFalse(bas[panneaux.upperBound..<finPanneaux.lowerBound].contains("ComposerLookStrip("),
                       "plus de bande en panneau flottant au-dessus du rail")
    }

    private static func firstRealFrame() -> ComposerPhotoFrame? {
        ComposerLookStripRule.items(.frames).lazy.compactMap { item -> ComposerPhotoFrame? in
            guard case .frame(let cadre) = item, cadre != ComposerPhotoFrame.none else { return nil }
            return cadre
        }.first
    }

    private static func code(_ relative: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(relative)
        return try String(contentsOf: url, encoding: .utf8)
    }
}
