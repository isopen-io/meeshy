import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// Passe d'interface « Sang » (#21517, #25874) : les écrans de sécurité (chute, inactivité, sommeil, déplacement,
/// batterie, Bring, Rivière, Kernel) écrivent la conséquence d'un geste en entier, disent un échec À CÔTÉ du geste,
/// bougent sur les jetons de K26 et posent leurs boutons d'action au kit.
@MainActor
final class SangScreensPassGuardTests: XCTestCase {

    private static func source(_ path: String) -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/\(path)")
        let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        return text.components(separatedBy: "\n")
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    private static let touchedViews = [
        "FallDetection/ProfileFallRow.swift",
        "FallDetection/FallViews.swift",
        "FallDetection/FallConsentSettingsSection.swift",
        "InactivityCheck/ProfileInactivityRow.swift",
        "InactivityCheck/InactivityCheckSettingsSection.swift",
        "Sleep/SleepSettingsSections.swift",
        "Motion/MotionSettingsSections.swift",
        "Battery/BatteryAskSheet.swift",
        "Battery/BatteryAskOwnLevel.swift",
        "Battery/ProfileBatteryRow.swift",
        "Battery/BatteryPullRequestsCard.swift",
        "Bring/BringRingView.swift",
        "Bring/BringBackdrop.swift",
        "Bring/ProfileBringRow.swift",
        "Bring/BringReplyPanel.swift",
        "Bring/BringSendSheet.swift",
        "River/View/RiverTimeHandle.swift",
        "River/View/RiverStreamHost.swift",
        "Kernel/KernelPinPad.swift",
        "Kernel/KernelSettingsEntry.swift",
        "Kernel/KernelViewerView.swift",
        "Kernel/KernelBrowseViews.swift",
        "Kernel/KernelHomeView.swift",
        "Kernel/KernelSetupView.swift",
        "Kernel/KernelSetupScreens.swift",
        "Kernel/SourcesSheet.swift",
        "Kernel/SourcesScenes.swift",
        "Kernel/SourcesConversations.swift",
    ]

    // MARK: - Le kit, partout

    func test_touchedViews_whenRead_declareNoLocalCurveNorHandDrawnGlass() {
        for path in Self.touchedViews {
            let source = Self.source(path)
            XCTAssertFalse(source.isEmpty, "\(path) introuvable")
            XCTAssertFalse(source.contains(".easeInOut("), "\(path) déclare encore une courbe locale")
            XCTAssertFalse(source.contains(".easeOut("), "\(path) déclare encore une courbe locale")
            XCTAssertFalse(source.contains(".spring("), "\(path) déclare encore un ressort local")
            XCTAssertFalse(source.contains("withAnimation(.default)"), "\(path) anime hors des jetons")
            XCTAssertFalse(source.contains(".ultraThinMaterial"), "\(path) redessine encore un verre")
            XCTAssertFalse(source.contains(".borderedProminent"), "\(path) garde un bouton système")
            XCTAssertFalse(source.contains(".buttonStyle(.bordered)"), "\(path) garde un bouton système")
            XCTAssertFalse(source.contains(".pickerStyle(.segmented)"), "\(path) garde un segmenté système")
        }
    }

    // MARK: - La conséquence se LIT (règle des NOTES : écrite en entier)

    func test_shareRows_whenRead_writeTheirFootnoteAsSubtitle_notOnlyToVoiceOver() {
        for (path, wording) in [("FallDetection/ProfileFallRow.swift", "FallDetectionWording"),
                                ("InactivityCheck/ProfileInactivityRow.swift", "InactivityCheckWording")] {
            let source = Self.source(path)
            XCTAssertTrue(source.contains("subtitle: \(wording).shareFootnote"), "\(path) tait sa condition")
            XCTAssertFalse(source.contains(".accessibilityHint(\(wording).shareFootnote)"),
                           "\(path) redit sa footnote à VoiceOver seulement")
        }
    }

    func test_settingsSections_whenRead_neverRepeatTheRowGlyphInTheHeader() {
        let pairs: [(String, String)] = [
            ("FallDetection/FallConsentSettingsSection.swift", "icon: FallDetectionWording.stateIconName, color"),
            ("InactivityCheck/InactivityCheckSettingsSection.swift", "icon: \"hand.wave.fill\", color"),
            ("Sleep/SleepSettingsSections.swift", "icon: SleepWording.settingsIconName, color"),
            ("Motion/MotionSettingsSections.swift", "icon: MotionWording.settingsIconName, color"),
            ("Kernel/KernelSettingsEntry.swift", "Image(systemName: \"lock.square.stack\")"),
        ]
        for (path, repeated) in pairs {
            XCTAssertFalse(Self.source(path).contains(repeated), "\(path) redit le glyphe de son en-tête")
        }
    }

    func test_consentToggles_whenRead_doNotRepeatTheNoteListToVoiceOver() {
        XCTAssertFalse(Self.source("Sleep/SleepSettingsSections.swift").contains(".accessibilityHint(SleepWording.consentWhat)"))
        XCTAssertFalse(Self.source("Motion/MotionSettingsSections.swift").contains(".accessibilityHint(MotionWording.settingsWhat)"))
    }

    func test_batteryConsent_confirm_saysWhatItDoes() {
        let share = BatteryProfileWording.consentConfirm(isChecked: true, name: "Zoé")
        let skip = BatteryProfileWording.consentConfirm(isChecked: false, name: "Zoé")
        XCTAssertTrue(share.contains("Zoé"), "cochée, le bouton nomme à qui part la batterie")
        XCTAssertFalse(skip.contains("Zoé"))
        XCTAssertNotEqual(share, skip, "la case change ce que fait le bouton, donc ce qu'il dit")
    }

    /// #26042 — « Arrêter » est le disque vert de `BringStopControl`, l'invite à répondre est au kit, et l'urgence bat sur
    /// la boucle courte du kit (#25880).
    func test_bringRing_stopsWithTheGreenDisc_andBeatsOnTheShortLoop() {
        let source = Self.source("Bring/BringRingView.swift")
        XCTAssertEqual(source.components(separatedBy: "BringStopControl(").count, 2, "un seul bouton arrête")
        XCTAssertEqual(source.components(separatedBy: "MeeshyButton(").count, 2, "un bouton du kit : répondre")
        let stop = Self.source("Bring/BringStopControl.swift")
        XCTAssertTrue(stop.contains("Circle().fill(MeeshyColors.successInk)"), "le vert de « Je vais bien », où le blanc tient 4,5:1")
        XCTAssertTrue(stop.contains("if !reduceMotion { progress("), "l'anneau disparaît sous « Réduire les animations »")
        XCTAssertFalse(source.contains("Button(action:"))
        XCTAssertTrue(source.contains("MeeshyMotion.loopAnimation(.pulse"))
        XCTAssertFalse(source.contains("MeeshyMotion.loopAnimation(.float"), "neuf secondes par demi-cycle ne disent aucune urgence")
        XCTAssertLessThanOrEqual(BringWaves.beat, 0.8, "une onde part au moins toutes les 0,8 s")
    }

    /// #26042 — une seule confirmation pour toutes les entrées du Bring, jamais une boîte de dialogue à côté.
    func test_everyBringEntry_opensTheSameConfirmation() {
        for path in ["Bring/ProfileBringRow.swift", "Main/Views/ConversationLayers/ConversationHeaderBringButton.swift"] {
            let source = Self.source(path)
            XCTAssertTrue(source.contains("BringSendConfirmation("), path)
            XCTAssertFalse(source.contains(".confirmationDialog("), path)
        }
    }

    func test_kernelDestroy_andDelete_sayTheyAreFinal() {
        XCTAssertTrue(Self.source("Kernel/KernelSettingsView.swift").contains("\"kernel.settings.destroyAll\""))
        let browse = Self.source("Kernel/KernelBrowseViews.swift")
        XCTAssertTrue(browse.contains("\"kernel.selection.deleteForever\""))
        XCTAssertTrue(browse.contains(".swipeActions(allowsFullSwipe: false)"),
                      "un balayage complet supprimait sans même toucher le bouton")
        XCTAssertFalse(browse.contains("Button(role: .destructive) { Task { await model.delete(entry) } }"),
                       "le balayage passe par la même confirmation que la suppression en lot")
    }

    // MARK: - L'échec se dit À CÔTÉ du geste (règle 4)

    func test_batteryAsk_inlineFailure_onlyWhileTheSheetStaysOpen() {
        XCTAssertNotNil(BatteryAskWording.inlineFailure(for: .failed))
        XCTAssertNotNil(BatteryAskWording.inlineFailure(for: .rateLimited))
        XCTAssertNil(BatteryAskWording.inlineFailure(for: .gone), "la feuille se ferme : le toast reste le seul lieu")
        XCTAssertNil(BatteryAskWording.inlineFailure(for: .invalid))
        XCTAssertNil(BatteryAskWording.inlineFailure(for: .answered(at: Date(timeIntervalSince1970: 0))))
    }

    func test_failures_whenRead_areWrittenNearTheirButton() {
        XCTAssertFalse(Self.source("FallDetection/FallViews.swift").contains("FeedbackToastManager"),
                       "l'échec de « Je vais bien » s'écrit dans la bannière")
        XCTAssertFalse(Self.source("Battery/BatteryPullRequestsCard.swift").contains("FeedbackToastManager"),
                       "l'échec d'envoi s'écrit sur la ligne de la demande")
        XCTAssertTrue(Self.source("Battery/BatteryPullRequestsCard.swift").contains("isPending: pending.contains(request.id)"),
                      "un second appui n'envoie pas deux fois")
        XCTAssertFalse(Self.source("Kernel/SourcesSheet.swift").contains("FeedbackToastManager"),
                       "l'échec d'une jonction s'écrit sur sa tuile")
    }

    func test_failureAndOkInks_holdTheirContrast_onTheLightGlass() {
        let fall = Self.source("FallDetection/FallViews.swift")
        XCTAssertTrue(fall.contains("tint: MeeshyColors.successInk"),
                      "« Je vais bien » porte un libellé blanc : seul emerald-700 y tient 4,5:1 (#25800)")
        XCTAssertFalse(fall.contains("tint: MeeshyColors.successDeep"))
        XCTAssertTrue(fall.contains("colorScheme == .dark ? MeeshyColors.error : MeeshyColors.errorInk"))
        XCTAssertTrue(Self.source("Battery/BatteryAskSheet.swift")
            .contains("colorScheme == .dark ? MeeshyColors.error : MeeshyColors.errorInk"),
                      "l'échec sous Oui/Non s'écrit à l'encre sur le fond clair")
    }

    // MARK: - Règle 9 : l'état d'un fichier se lit sur UN contrôle du kit

    func test_sourcesJoin_transferState_mountsOneFaceForTheTileThatJoins() {
        XCTAssertEqual(SourcesJoin.downloading(id: "a", fraction: 0.4).transferState(of: "a"), .downloading(progress: 0.4))
        XCTAssertNil(SourcesJoin.downloading(id: "a", fraction: 0.4).transferState(of: "b"))
        XCTAssertEqual(SourcesJoin.failed(id: "a").transferState(of: "a"), .failed)
        XCTAssertNil(SourcesJoin.done(id: "a").transferState(of: "a"), "une pièce remise n'a plus de contrôle")
        XCTAssertNil(SourcesJoin.idle.transferState(of: "a"))
    }

    func test_kernelViewer_andSources_useTheKitTransferControl() {
        let viewer = Self.source("Kernel/KernelViewerView.swift")
        XCTAssertTrue(viewer.contains("MeeshyMediaTransferControl("))
        XCTAssertFalse(viewer.contains("ProgressView()"), "la lecture se dit par l'anneau du kit")
        XCTAssertEqual(viewer.components(separatedBy: "defaultValue: \"Fermer\")) { dismiss() }").count - 1, 1,
                       "un seul « Fermer » quitte la visionneuse : celui de la barre")
        XCTAssertEqual(viewer.components(separatedBy: "\"kernel.close\"").count - 1, 1,
                       "l'alerte porte son propre « Fermer », dans KernelRefusalAlert")
        XCTAssertTrue(viewer.contains(".modifier(KernelRefusalAlert(message: $refusal))"),
                      "un refus se dit encore dans la visionneuse")
        XCTAssertTrue(Self.source("Kernel/KernelBrowseViews.swift")
            .contains("Button(String(localized: \"kernel.close\", defaultValue: \"Fermer\"), role: .cancel) {}"),
                      "ce « Fermer » ne ferme que l'alerte")
        XCTAssertTrue(viewer.contains("KernelPrivacyShield()"))
        XCTAssertFalse(Self.source("Kernel/SourcesSheet.swift").contains("MeeshyProgressRing("))
    }

    // MARK: - Une seule sortie par écran (règle 3)

    func test_kernelHosts_withTheirOwnClose_cutTheContentExit() {
        XCTAssertTrue(Self.source("Kernel/KernelSettingsEntry.swift").contains("hostOwnsExit: true"))
        XCTAssertTrue(Self.source("Kernel/KernelKeepSheet.swift").contains("hostOwnsExit: true"))
        let root = Self.source("Kernel/KernelRootView.swift")
        XCTAssertTrue(root.contains("var hostOwnsExit = false"), "par défaut le contenu montre sa sortie (panneau)")
    }

    // MARK: - Mouvement

    func test_ownFallBanner_risesWithTheKitToken() {
        let source = Self.source("FallDetection/FallViews.swift")
        XCTAssertTrue(source.contains(".transition(.move(edge: .top).combined(with: .opacity))"))
        XCTAssertTrue(source.contains("meeshyWithMotion(.rise, reduceMotion: reduceMotion)"))
        XCTAssertTrue(source.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
    }

    func test_pinPadShake_isSkippedUnderReduceMotion() {
        let source = Self.source("Kernel/KernelPinPad.swift")
        XCTAssertTrue(source.contains("guard !reduceMotion else { return }\n            meeshyWithMotion(.morph, reduceMotion: false) { shake += 1 }"))
        XCTAssertTrue(source.contains("KernelCodeFieldSurface()"))
        XCTAssertTrue(Self.source("Kernel/KernelSetupScreens.swift").contains("KernelCodeFieldSurface()"),
                      "les deux champs de code partagent un seul fond")
    }

    func test_riverTimeHandle_staysReachableAndAdjustable() {
        let source = Self.source("River/View/RiverTimeHandle.swift")
        XCTAssertTrue(source.contains(".accessibilityAdjustableAction"))
        XCTAssertFalse(source.contains(".shadow("), "le verre du kit porte sa propre profondeur")
        XCTAssertTrue(source.contains(".meeshyGlass(in: Capsule(), tone: .theme)"))
    }

    func test_liveGlyphsAndHeaderLines_animateTheirChange_notTheirFirstAppearance() {
        for path in ["FallDetection/FallViews.swift", "InactivityCheck/InactivityAlertViews.swift",
                     "Battery/BatteryGlyph.swift", "Sleep/SleepViews.swift", "Motion/MotionViews.swift",
                     "BloodDistance/BloodDistanceViews.swift"] {
            let source = Self.source(path)
            XCTAssertTrue(source.contains("guard !isFirst else { state = next; isFirst = false; continue }"),
                          "\(path) : le cache paraît sans animer toute la liste au défilement")
            XCTAssertTrue(source.contains("meeshyWithMotion("), "\(path) : le changement d'état bouge par K26")
        }
    }
}
