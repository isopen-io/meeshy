import XCTest
import MeeshySDK

/// Gardes contre la RÉAPPARITION des trois ruptures qui rendaient l'extension
/// de partage inerte tout en paraissant fonctionnelle :
///
/// 1. un repli de contacts fabriqués, qui masquait toute lecture cassée ;
/// 2. la lecture d'une clé App Group que personne n'écrit ;
/// 3. l'écriture d'une clé App Group que personne ne lit.
///
/// Les motifs sont cherchés APRÈS retrait des commentaires : sans ça, ce
/// fichier-ci et les commentaires d'explication du code produiraient des faux
/// positifs — piège déjà rencontré sur ce dépôt.
final class ShareExtensionSourceGuardTests: XCTestCase {

    private var extensionDirectory: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()  // Share
            .deletingLastPathComponent()  // Unit
            .deletingLastPathComponent()  // MeeshyTests
            .deletingLastPathComponent()  // ios
            .appendingPathComponent("MeeshyShareExtension", isDirectory: true)
    }

    private func swiftSources() throws -> [(name: String, code: String)] {
        let files = try FileManager.default.contentsOfDirectory(
            at: extensionDirectory,
            includingPropertiesForKeys: nil
        )
        return try files
            .filter { $0.pathExtension == "swift" }
            .map { (name: $0.lastPathComponent, code: try String(contentsOf: $0, encoding: .utf8)) }
    }

    /// Extrait dans `ShareSourceCommentStripping` (round 3 de revue) —
    /// partagé avec `ShareCancelCommitGuardTests`, qui ne filtrait aucun
    /// commentaire avant ce round.
    private func strippingComments(_ source: String) -> String {
        ShareSourceCommentStripping.strippingComments(source)
    }

    private func assertAbsent(_ needle: String, because reason: String) throws {
        for file in try swiftSources() {
            XCTAssertFalse(
                strippingComments(file.code).contains(needle),
                "\(file.name) contient encore « \(needle) » — \(reason)"
            )
        }
    }

    // MARK: - Les trois ruptures

    /// LA cause racine. Tant qu'un repli fabriqué existe, une lecture cassée
    /// affiche une liste plausible au lieu d'un écran vide : la panne devient
    /// invisible, ce qui lui a permis de survivre à trois itérations d'audit.
    func test_extension_hasNoFabricatedContactFallback() throws {
        try assertAbsent(
            "sampleContacts",
            because: "un repli fabriqué rend toute lecture cassée invisible ; la liste doit rester VIDE"
        )
    }

    func test_extension_doesNotReadTheOrphanRecentContactsKey() throws {
        try assertAbsent(
            "recent_contacts",
            because: "personne n'écrit cette clé ; la liste vient de recent_conversations"
        )
    }

    func test_extension_doesNotWriteTheOrphanPendingSharedContentKey() throws {
        try assertAbsent(
            "pending_shared_content",
            because: "personne ne lisait cette clé ; le relais différé passe par share_pending_sends/"
        )
    }

    /// L'extension est autonome : elle n'ouvre plus l'app, donc plus aucun
    /// deep link `?contactId=` que le parser ne sait pas interpréter.
    func test_extension_doesNotOpenTheHostAppWithAnUnparsedDeepLink() throws {
        try assertAbsent(
            "contactId=",
            because: "DeepLinkParser ne comprend que text=/url= ; l'extension poste elle-même"
        )
    }

    // MARK: - Cohérence de la portée annoncée

    /// Ne jamais s'annoncer pour un type qu'on ne sait pas traiter : Meeshy
    /// apparaîtrait dans la feuille de partage de Photos et y échouerait.
    /// Contrat d'activation du lot B-1 : texte, URL, images, vidéos ET
    /// fichiers. L'ancienne version de ce garde ne vérifiait PAS
    /// `…SupportsFileWithMaxCount` — la troisième clé serait passée sans le
    /// faire rougir. Les trois valeurs sont vérifiées, pas seulement la
    /// présence des clés : chacune vaut `ShareLimits.maxFiles` (100 depuis le
    /// 2026-10-25, #12974) — iOS n'offre pas Meeshy au-delà, et en deçà l'écran
    /// annoncerait un plafond que la feuille système n'atteint jamais.
    func test_infoPlist_advertisesTextURLImageMovieAndFile() throws {
        let plist = try String(
            contentsOf: extensionDirectory.appendingPathComponent("Info.plist"),
            encoding: .utf8
        )

        XCTAssertTrue(plist.contains("NSExtensionActivationSupportsText"))
        XCTAssertTrue(plist.contains("NSExtensionActivationSupportsWebURLWithMaxCount"))

        for key in [
            "NSExtensionActivationSupportsImageWithMaxCount",
            "NSExtensionActivationSupportsMovieWithMaxCount",
            "NSExtensionActivationSupportsFileWithMaxCount"
        ] {
            XCTAssertEqual(
                Self.integerValue(of: key, in: plist), ShareLimits.maxFiles,
                "\(key) doit valoir ShareLimits.maxFiles — sans la clé Meeshy n'apparaît pas "
                + "dans la feuille de partage correspondante, et une autre valeur contredirait "
                + "le plafond que l'écran unique annonce"
            )
        }

        for unsupported in [
            "NSExtensionActivationSupportsAttachmentsWithMinCount",
            "NSExtensionActivationSupportsAttachmentsWithMaxCount"
        ] {
            XCTAssertFalse(
                plist.contains(unsupported),
                "\(unsupported) est REDONDANTE avec les règles par type, et moins précise qu'elles"
            )
        }
    }

    /// Lit `<key>K</key> … <integer>N</integer>` sans dépendre de l'indentation.
    private static func integerValue(of key: String, in plist: String) -> Int? {
        guard let keyRange = plist.range(of: "<key>\(key)</key>") else { return nil }
        let tail = plist[keyRange.upperBound...]
        guard let open = tail.range(of: "<integer>"),
              let close = tail.range(of: "</integer>"),
              open.upperBound <= close.lowerBound else { return nil }
        return Int(tail[open.upperBound..<close.lowerBound]
            .trimmingCharacters(in: .whitespacesAndNewlines))
    }

    private func assertPresent(_ needle: String, in fileName: String, because reason: String) throws {
        let file = try XCTUnwrap(
            try swiftSources().first { $0.name == fileName },
            "\(fileName) est absent de l'extension"
        )
        XCTAssertTrue(
            strippingComments(file.code).contains(needle),
            "\(fileName) ne contient pas « \(needle) » — \(reason)"
        )
    }

    /// Le process est plafonné à ~120 Mo : lire une vidéo de 400 Mo d'un seul
    /// tenant le fait tuer par le système AVANT la première ligne de la fiche.
    func test_extension_neverReadsAWholeFileIntoMemory() throws {
        try assertAbsent(
            "Data(contentsOf:",
            because: "le plafond mémoire de 120 Mo impose un streaming par FileHandle"
        )
    }

    /// Une URL issue de Fichiers/iCloud est security-scoped : sans la paire
    /// start/stop, la lecture échoue silencieusement et le partage livre un
    /// fichier vide.
    func test_extension_pairsTheSecurityScopedAccess() throws {
        try assertPresent(
            "startAccessingSecurityScopedResource",
            in: "ShareItemLoader.swift",
            because: "une URL de Fichiers/iCloud n'est lisible que sous portée sécurisée"
        )
        try assertPresent(
            "stopAccessingSecurityScopedResource",
            in: "ShareItemLoader.swift",
            because: "une portée ouverte et jamais refermée fuit une ressource du système"
        )
    }

    /// #11064 : `NSItemProvider` n'est pas `Sendable`, et Xcode 27 refuse de
    /// l'envoyer à une tâche concurrente. Les chargements partent de
    /// l'appelant, de façon synchrone ; seul ce qu'ils rendent traverse les
    /// fils. Un emballage `@unchecked Sendable` ne ferait que taire le
    /// compilateur.
    func test_providers_neverCrossToAConcurrentTask() throws {
        let files = try swiftSources().filter { ["ShareViewController.swift", "ShareItemLoader.swift", "ShareIntake.swift", "ShareItemPreview.swift"].contains($0.name) }
        XCTAssertEqual(files.count, 4)
        for file in files {
            for needle in ["withTaskGroup", "@concurrent", "@unchecked Sendable"] {
                XCTAssertFalse(strippingComments(file.code).contains(needle), "\(file.name) contient « \(needle) »")
            }
        }
    }

    /// Sans cet entitlement, la lecture du JWT renvoie `errSecItemNotFound`
    /// silencieusement et l'extension paraît « jamais connectée ».
    func test_entitlements_declareTheSharedKeychainGroup() throws {
        let entitlements = try String(
            contentsOf: extensionDirectory
                .appendingPathComponent("MeeshyShareExtension.entitlements"),
            encoding: .utf8
        )

        XCTAssertTrue(entitlements.contains("keychain-access-groups"))
        XCTAssertTrue(entitlements.contains("$(AppIdentifierPrefix)me.meeshy.app"))
        XCTAssertTrue(entitlements.contains("group.me.meeshy.apps"))
    }
}
