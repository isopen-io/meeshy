import XCTest
import MeeshyUI
@testable import Meeshy

/// **Un seul réglage de peau pour l'appel et le viseur** (OPUS-15, décision de
/// Jacques du 2026-11-08) : la force du lissage et le Teint naturel, gardés, lus
/// par les deux.
@MainActor
final class SkinRetouchSettingTests: XCTestCase {
    private var suiteName = ""
    private var defaults: UserDefaults!

    override func setUp() {
        super.setUp()
        suiteName = "SkinRetouchSettingTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        defaults = nil
        super.tearDown()
    }



    // MARK: - La lecture du réglage

    func test_load_sansRienDeGarde_rendLeReglageParDefautDeLAppel() {
        let reglage = SkinRetouchSettingStore.load(from: defaults)
        XCTAssertEqual(reglage.smoothingIntensity, VideoFilterConfig.default.skinSmoothingIntensity)
        XCTAssertEqual(reglage.naturalComplexionEnabled, VideoFilterConfig.default.naturalComplexionEnabled)
        XCTAssertEqual(reglage, .standard)
    }

    func test_save_puisLoad_rendLeReglageEcrit() {
        SkinRetouchSettingStore.save(SkinRetouchSetting(smoothingIntensity: 0.8, naturalComplexionEnabled: false), to: defaults)
        let relu = SkinRetouchSettingStore.load(from: defaults)
        XCTAssertEqual(relu.smoothingIntensity, 0.8, accuracy: 0.0001, "le lissage à 80 % en appel est à 80 % au viseur")
        XCTAssertFalse(relu.naturalComplexionEnabled)
    }

    func test_load_valeurHorsBornes_estRameneeAuCurseur() {
        defaults.set(Float(5), forKey: SkinRetouchSettingStore.intensityKey)
        XCTAssertEqual(SkinRetouchSettingStore.load(from: defaults).smoothingIntensity, VideoFilterConfig.smoothingIntensityRange.upperBound)
        defaults.set(Float(0), forKey: SkinRetouchSettingStore.intensityKey)
        XCTAssertEqual(SkinRetouchSettingStore.load(from: defaults).smoothingIntensity, VideoFilterConfig.smoothingIntensityRange.lowerBound)
    }

    func test_load_valeurIllisible_rendLeDefaut() {
        defaults.set("beaucoup", forKey: SkinRetouchSettingStore.intensityKey)
        defaults.set("oui", forKey: SkinRetouchSettingStore.naturalComplexionKey)
        XCTAssertEqual(SkinRetouchSettingStore.load(from: defaults), .standard)
        defaults.set(Float.nan, forKey: SkinRetouchSettingStore.intensityKey)
        XCTAssertEqual(SkinRetouchSettingStore.load(from: defaults).smoothingIntensity, SkinRetouchSetting.standard.smoothingIntensity)
    }

    func test_save_previentUneFoisParChangement_jamaisSansChangement() {
        let annonce = expectation(forNotification: SkinRetouchSettingStore.didChange, object: nil)
        annonce.expectedFulfillmentCount = 1
        annonce.assertForOverFulfill = true
        let reglage = SkinRetouchSetting(smoothingIntensity: 0.6, naturalComplexionEnabled: true)
        SkinRetouchSettingStore.save(reglage, to: defaults)
        SkinRetouchSettingStore.save(reglage, to: defaults)
        wait(for: [annonce], timeout: 1)
    }

    // MARK: - L'appel lit le même réglage

    func test_applied_poseForceEtTeint_sansToucherAuReste() {
        var config = VideoFilterConfig.default.selectingFaceEffect(.smoothing)
        config.brightness = 0.2
        let reglee = SkinRetouchSetting(smoothingIntensity: 0.8, naturalComplexionEnabled: false).applied(to: config)
        XCTAssertEqual(reglee.skinSmoothingIntensity, 0.8, accuracy: 0.0001)
        XCTAssertFalse(reglee.naturalComplexionEnabled)
        XCTAssertEqual(reglee.brightness, 0.2, "le reste de l'appel est intact")
        XCTAssertEqual(reglee.activeFaceEffect, .smoothing)
        XCTAssertEqual(SkinRetouchSetting(config: reglee), SkinRetouchSetting(smoothingIntensity: 0.8, naturalComplexionEnabled: false))
    }

    // MARK: - Le viseur décide comme l'appel

    func test_plan_lissage_suitLaForceDuReglage_etLeTeintNaturel() throws {
        let reglage = SkinRetouchSetting(smoothingIntensity: 0.8, naturalComplexionEnabled: true)
        let plan = try XCTUnwrap(SkinRetouchRule.plan(effect: .smoothing, setting: reglage, isConstrained: false))
        XCTAssertEqual(plan.smoothing, 0.8, accuracy: 0.0001, "plus de 0,4 figé")
        XCTAssertEqual(plan.tone, 1)
        let appel = CallSkinRetouchPlan.make(config: reglage.applied(to: VideoFilterConfig.default.selectingFaceEffect(.smoothing)),
                                             ladder: CallVideoDegradation(), isConstrained: false)
        XCTAssertEqual(plan, appel, "même décision qu'en appel")
    }

    func test_plan_sansEffet_teintNaturelSeul() throws {
        let plan = try XCTUnwrap(SkinRetouchRule.plan(effect: .none, setting: .standard, isConstrained: false))
        XCTAssertEqual(plan.tone, 1)
        XCTAssertEqual(plan.smoothing, 0)
    }

    func test_plan_sansEffetNiTeint_rien() {
        let reglage = SkinRetouchSetting(smoothingIntensity: 0.4, naturalComplexionEnabled: false)
        XCTAssertNil(SkinRetouchRule.plan(effect: .none, setting: reglage, isConstrained: false))
    }

    func test_plan_effetStylise_aucuneRetouche() {
        XCTAssertNil(SkinRetouchRule.plan(effect: .toad, setting: .standard, isConstrained: false))
    }

    func test_plan_appareilContraint_coupeLeTeintCommeEnAppel() throws {
        XCTAssertNil(SkinRetouchRule.plan(effect: .none, setting: .standard, isConstrained: true))
        let plan = try XCTUnwrap(SkinRetouchRule.plan(effect: .smoothing, setting: .standard, isConstrained: true))
        XCTAssertEqual(plan.tone, 0)
        XCTAssertFalse(plan.usesFinePass)
    }

    // MARK: - Le curseur du viseur

    func test_curseurs_laForceDuLissageParaitAvecLeLissage() {
        XCTAssertEqual(ComposerLookTuningSliders.rows(for: ComposerPhotoLook(filter: .natural)), [])
        XCTAssertEqual(ComposerLookTuningSliders.rows(for: ComposerPhotoLook(filter: .natural, effect: .smoothing)),
                       [.smoothing])
        XCTAssertEqual(ComposerLookTuningSliders.rows(for: ComposerPhotoLook(filter: .golden, effect: .smoothing)),
                       [.intensity, .smoothing])
        XCTAssertEqual(ComposerLookTuningSliders.rows(for: ComposerPhotoLook(filter: .golden, effect: .toad)),
                       [.intensity])
    }

    func test_curseurs_deuxTiennentSousLEnTete_aCoteDuPave() {
        XCTAssertLessThanOrEqual(MeeshyControlSize.tapTarget + 2 * ComposerLookTuningSliders.height,
                                 ComposerLookTuningPanel.padSide,
                                 "le réglage garde sa hauteur fixe (#21475)")
    }
}
