import XCTest
@testable import Meeshy

/// Sortie de bêta (directive porteur du 2026-09-14, #6482) — « Activer la liste
/// Lentille », « Activer le mode de lecture » et « Activer le mode Rivière »
/// vivent dans les Réglages, en annexe « Fonctions de l'interface » depuis les
/// deux strates (#18589). La section « Bêta » et sa préférence ont disparu.
///
/// Preuves par lecture de source : `SettingsView` ne se construit pas hors
/// d'un environnement complet (Router, AuthManager). Le comportement des
/// drapeaux eux-mêmes est prouvé par `LentilleFlagGateTests` et
/// `ReadingModesFlagIntegrationTests`.
final class SettingsInterfaceFeatureTogglesSourceGuardTests: XCTestCase {

    private static var appRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Unit/Views
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
            .appendingPathComponent("Meeshy")
    }

    private func code(_ relativePath: String) throws -> String {
        let raw = try String(contentsOf: Self.appRoot.appendingPathComponent(relativePath), encoding: .utf8)
        return AppSourceGuard.stripComments(raw)
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
            .replacingOccurrences(of: "( ", with: "(")
            .replacingOccurrences(of: " )", with: ")")
    }

    private func settingsCode() throws -> String {
        try code("Features/Settings/Views/SettingsView.swift")
    }

    // MARK: - La bêta GLOBALE a disparu

    /// #6482 a retiré la préférence UNIQUE « Activer les bêta », qui allumait
    /// tout d'un coup. Le bloc « Bêta » revenu le 2026-12-20 (#25116, D5) n'en
    /// est pas le retour : chacune de ses rangées gouverne UNE fonction par son
    /// propre drapeau. Ce qui reste interdit, c'est l'interrupteur global.
    func test_settings_hasNoGlobalBetaPreferenceLeft() throws {
        let settings = try settingsCode()
        for leftover in ["betaSection", "betaFeaturesList", "BetaFeaturesPreference", "beta_features_enabled"] {
            XCTAssertFalse(settings.contains(leftover), "SettingsView contient encore « \(leftover) » — la préférence bêta globale doit avoir disparu (#6482).")
        }
    }

    func test_betaMessageGestures_mirrorsItsFlag_andWritesThroughSetEnabled() throws {
        let settings = try settingsCode()
        XCTAssertTrue(settings.contains("case .messageGestures: messageGesturesRow"), "La rangée bêta des gestes n'est pas rendue.")
        XCTAssertTrue(settings.contains("@State private var messageGesturesEnabled: Bool = MessageGestureBetaFlag.isOn"),
                      "Le miroir doit naître du drapeau — sinon l'interrupteur affiche un état qu'il n'applique pas.")
        XCTAssertTrue(settings.contains("MessageGestureBetaFlag.setEnabled(value)"), "La bascule persiste par le drapeau.")
        XCTAssertTrue(settings.contains("String(localized: \"settings.beta.message_gestures\""), "Clé « settings.beta.message_gestures » absente.")
    }

    func test_retiredBetaPreferenceType_isReferencedNowhereInTheApp() throws {
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: Self.appRoot, includingPropertiesForKeys: nil))
        var scanned = 0
        var offenders: [String] = []
        while let url = enumerator.nextObject() as? URL {
            guard url.pathExtension == "swift" else { continue }
            scanned += 1
            let stripped = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
            if stripped.contains("BetaFeaturesPreference") {
                offenders.append(url.lastPathComponent)
            }
        }
        XCTAssertGreaterThan(scanned, 100, "Le balayage n'a presque rien lu — chemin de scan à vérifier.")
        XCTAssertEqual(offenders, [], "`BetaFeaturesPreference` a été retiré (#6482) : aucun code ne doit plus le citer.")
    }

    func test_launch_removesTheRetiredBetaKey() throws {
        XCTAssertTrue(
            try code("MeeshyApp.swift").contains("LentilleFeatureFlag.removeRetiredBetaPreference()"),
            "Le lancement doit retirer la clé morte `meeshy.pref.beta_features_enabled` (#6482)."
        )
    }

    // MARK: - Les trois interrupteurs, en annexe « Fonctions de l'interface » (#18589)

    /// Les réglages en deux strates (#18589) les rangent sous le pli « Annexes » :
    /// on les règle une fois. La loi dit leur bloc et leur ordre ; l'écran rend
    /// chacune par sa propre rangée, sans compilation conditionnelle.
    @MainActor
    func test_featureToggles_liveInTheInterfaceFeaturesAnnex_inTheirOrder() throws {
        let block = try XCTUnwrap(SettingsLayout.block(containing: .lentilleList))
        XCTAssertEqual(block.id, .interfaceFeatures)
        XCTAssertEqual(block.stratum, .annex)
        XCTAssertEqual(block.destinations, [.lentilleList, .readingModes, .riviereMode])
        let settings = try settingsCode()
        for row in ["case .lentilleList: lentilleListRow", "case .readingModes: readingModesRow", "case .riviereMode: riviereModeRow"] {
            XCTAssertTrue(settings.contains(row), "La rangée « \(row) » n'est plus rendue par l'écran.")
        }
        XCTAssertFalse(settings.contains("#if"), "Aucune compilation conditionnelle : les réglages sont publics.")
    }

    func test_eachToggleMirrorsItsFlag_andWritesThroughSetEnabled() throws {
        let settings = try settingsCode()
        for (state, accessor) in [
            ("lentilleListEnabled", "isLentilleListEnabled"),
            ("readingModesEnabled", "isReadingModesEnabled"),
            ("riviereModeEnabled", "isRiviereModeEnabled"),
        ] {
            XCTAssertTrue(
                settings.contains("@State private var \(state): Bool = LentilleFeatureFlag.\(accessor)"),
                "Le miroir `\(state)` doit naître de `LentilleFeatureFlag.\(accessor)` — sinon l'interrupteur affiche un état qu'il n'applique pas."
            )
        }
        for (flag, state) in [("lentilleList", "lentilleListEnabled"), ("readingModes", "readingModesEnabled"), ("riviereMode", "riviereModeEnabled")] {
            XCTAssertTrue(
                settings.contains("featureToggle(.\(flag), title: \(flag)Title, isOn: $\(state))"),
                "L'interrupteur de `.\(flag)` doit être lié à `$\(state)`."
            )
        }
        XCTAssertTrue(settings.contains("LentilleFeatureFlag.setEnabled(flag, enabled: value)"), "Chaque bascule persiste par `LentilleFeatureFlag.setEnabled`.")
        XCTAssertFalse(settings.contains("setForDebug"), "Les Réglages n'écrivent jamais par `setForDebug`, réservé aux outils.")
    }

    func test_riverToggle_isDisabledWhileReadingModesAreOff_andSaysWhy() throws {
        let settings = try settingsCode()
        let river = try XCTUnwrap(settings.range(of: "featureToggle(.riviereMode,"), "Interrupteur Rivière introuvable.")
        let helper = try XCTUnwrap(settings.range(of: "private func featureToggle("), "Fabrique d'interrupteur introuvable.")
        let riverRow = settings[river.upperBound..<helper.lowerBound]
        XCTAssertTrue(riverRow.contains(".disabled(!readingModesEnabled)"), "La Rivière est un mode de lecture : sa rangée se désactive quand ils sont coupés.")
        XCTAssertTrue(riverRow.contains("SettingsOrientation.riviereUnavailable"), "La rangée désactivée dit POURQUOI, en phrase visible (#17652).")
        XCTAssertTrue(
            try code("Features/Settings/Views/SettingsSectionCard.swift").contains("String(localized: \"settings.interface.riviere_mode.hint\""),
            "La phrase d'indisponibilité garde sa clé localisée."
        )
    }

    func test_toggles_useTheirLocalizedKeys() throws {
        let settings = try settingsCode()
        for key in [
            "settings.interface.lentille_list",
            "settings.interface.reading_modes",
            "settings.interface.riviere_mode",
        ] {
            XCTAssertTrue(settings.contains("String(localized: \"\(key)\""), "Clé « \(key) » absente de SettingsView.")
        }
    }

    // MARK: - La liste n'offre pas de modes qui s'ouvriraient ignorés

    func test_listReadingModeSubmenu_isOfferedOnlyWhenReadingModesAreOn() throws {
        XCTAssertTrue(
            try code("Features/Main/Views/ConversationListView+Overlays.swift")
                .contains("offersReadingModes: LentilleFeatureFlag.isLentilleListEnabled && LentilleFeatureFlag.isReadingModesEnabled"),
            "Modes de lecture coupés ⇒ le menu contextuel de la liste ne propose pas un mode que l'ouverture ignorerait."
        )
    }

    func test_lentilleModePill_isMountedOnlyWhenReadingModesAreOn() throws {
        XCTAssertTrue(
            try code("Features/Lens/Row/LentilleConversationRow.swift")
                .contains("if LentilleFeatureFlag.isReadingModesEnabled { LentilleModePill("),
            "Modes de lecture coupés ⇒ la rangée magnifiée ne porte pas d'encoche de mode."
        )
    }
}
