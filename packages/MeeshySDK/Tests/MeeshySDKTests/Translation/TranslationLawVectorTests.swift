import Foundation
import Testing
@testable import MeeshySDK

/// Rejeu iOS des lois de la traduction (#26311, #26313) sur les vecteurs communs,
/// lus DANS LE DÉPÔT. Sur divergence, c'est le TypeScript qui a raison : le miroir
/// bouge, jamais le vecteur.
struct TranslationLawVectorTests {
    private typealias JSON = [String: Any]

    private struct Vector {
        let label: String
        let input: Any
        let expected: Any
    }

    private static func vectors(_ name: String) throws -> [Vector] {
        let packages = (0..<5).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: packages.appendingPathComponent("shared/fixtures/reading-modes/\(name).vectors.json"))
        let root = try #require(try JSONSerialization.jsonObject(with: data) as? JSON)
        return try #require(root["vectors"] as? [JSON]).map { vector in
            Vector(label: vector["_label"] as? String ?? "?", input: vector["input"] ?? NSNull(), expected: vector["expected"] ?? NSNull())
        }
    }

    private static func replay(_ name: String, atLeast count: Int, _ law: (Any) throws -> Any?) throws {
        let vectors = try vectors(name)
        #expect(vectors.count >= count, "jamais de vert silencieux")
        for vector in vectors {
            let actual = try law(vector.input) ?? NSNull()
            #expect(try canonical(actual) == canonical(vector.expected), "\(vector.label)")
        }
    }

    /// L'égalité se juge sur le texte JSON trié : jamais sur un pont `NSObject` qui pourrait rendre `nil` des deux côtés.
    private static func canonical(_ value: Any) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed]), as: UTF8.self)
    }

    // MARK: Lois

    @Test func display() throws {
        try Self.replay("translation-display", atLeast: 75) { raw in
            let input = try #require(raw as? JSON)
            let parsed = Self.displayInput(input)
            let display = TranslationDisplay.resolve(parsed)
            let requests = try (input["requests"] as? [JSON] ?? []).map(Self.entry)
            let action = TranslationAction.resolve(
                parsed, canRequest: input["canRequest"] as? Bool ?? false,
                requests: requests, isOnline: input["isOnline"] as? Bool ?? true
            )
            return [
                "display": Self.json(display),
                "action": Self.json(action),
                "track": Self.orNull(display.trackLanguage(among: input["trackLanguages"] as? [String] ?? [])),
            ]
        }
    }

    @Test func displayGate() throws {
        try Self.replay("translation-display-gate", atLeast: 25) { raw in
            let input = try #require(raw as? JSON)
            let kind = try #require(TranslationDisplay.ContentKind(rawValue: input["kind"] as? String ?? ""))
            let ranks = ReaderPrism.displayed(
                readerLanguages: input["readerLanguages"] as? [String] ?? [], kind: kind, settings: Self.settings(input),
                interfaceLanguage: input["interfaceLanguage"] as? String
            )
            return PrismRank.admissible(ranks, from: input["originalLanguage"] as? String)
        }
    }

    @Test func offer() throws {
        try Self.replay("translation-offer", atLeast: 27) { raw in
            let input = try #require(raw as? JSON)
            let content = try #require(input["content"] as? JSON)
            let settings = try #require(input["settings"] as? JSON)
            let kind = try #require(TranslationDisplay.ContentKind(rawValue: content["kind"] as? String ?? ""))
            let original = content["originalLanguage"] as? String
            let languages = content["languages"] as? [String] ?? []
            let chosen = input["chosen"] as? String
            let offer = TranslationOffer(
                settings: Self.settings(settings), interfaceLanguage: settings["interfaceLanguage"] as? String ?? "",
                readerLanguages: settings["readerLanguages"] as? [String] ?? [], canRequest: input["canRequest"] as? Bool ?? false,
                requests: try (input["requests"] as? [JSON] ?? []).map(Self.entry), isOnline: input["isOnline"] as? Bool ?? true
            )
            return [
                "standing": Self.orNull(offer.standingChoice(chosen, originalLanguage: original, languages: languages)),
                "action": Self.json(offer.action(kind: kind, originalLanguage: original, languages: languages, chosen: chosen)),
            ] as JSON
        }
    }

    @Test func engine() throws {
        try Self.replay("translation-engine", atLeast: 15) { raw in
            let input = try #require(raw as? JSON)
            let decision = TranslationEngineDecision.resolve(.init(
                available: input["available"] as? Bool ?? false,
                automatic: input["automatic"] as? Bool ?? false,
                encryptionMode: input["encryptionMode"] as? String,
                isProtected: input["isProtected"] as? Bool ?? false,
                isDeleted: input["isDeleted"] as? Bool ?? false,
                device: try #require(.init(rawValue: input["device"] as? String ?? "")),
                isOnline: input["isOnline"] as? Bool ?? false
            ))
            switch decision {
            case .available: return ["use": "available"]
            case .device(let asksDownload, let keepsResult): return ["use": "device", "asksDownload": asksDownload, "keepsResult": keepsResult] as JSON
            case .meeshy: return ["use": "meeshy"]
            case .none(let reason): return ["use": "none", "reason": reason.rawValue]
            }
        }
    }

    @Test func requestState() throws {
        try Self.replay("translation-request-state", atLeast: 8) { raw in
            TranslationRequest.State(stages: try #require(raw as? [JSON]).compactMap(Self.stage)).rawValue
        }
    }

    @Test func announcement() throws {
        try Self.replay("translation-announcement", atLeast: 8) { raw in
            let input = try #require(raw as? JSON)
            let flag: (String) -> Bool = { input[$0] as? Bool ?? false }
            return TranslationAnnouncement(
                state: try #require(.init(rawValue: input["state"] as? String ?? "")), failure: Self.failure(input["failure"]),
                isAutomatic: flag("isAutomatic"), isVisible: flag("isVisible"), isProtected: flag("isProtected"), wasAnnounced: flag("wasAnnounced")
            ).map { ["tone": $0.tone.rawValue, "opens": $0.opens.rawValue, "failure": Self.orNull($0.failure?.rawValue)] as JSON }
        }
    }

    @Test func composeQuestion() throws {
        try Self.replay("compose-language-question", atLeast: 15) { raw in
            let input = try #require(raw as? JSON)
            let detected = (input["detected"] as? JSON).map { (language: $0["language"] as? String ?? "", confidence: ($0["confidence"] as? NSNumber)?.doubleValue ?? 0) }
            return ComposeLanguageQuestion.resolve(
                text: input["text"] as? String ?? "", declared: input["declared"] as? String ?? "",
                isDeclaredByHand: input["isDeclaredByHand"] as? Bool ?? false, wasAnswered: input["wasAnswered"] as? Bool ?? false, detected: detected
            )
        }
    }

    @Test func sheet() throws {
        try Self.replay("translation-sheet", atLeast: 48) { raw in
            let input = try #require(raw as? JSON)
            let sheet = TranslationSheetLaw(.init(
                originalLanguage: input["originalLanguage"] as? String,
                displayedLanguage: input["displayedLanguage"] as? String,
                availableLanguages: input["availableLanguages"] as? [String] ?? [],
                requests: (input["requests"] as? [JSON] ?? []).map { request in
                    .init(
                        targetLanguage: request["targetLanguage"] as? String ?? "",
                        state: .init(rawValue: request["state"] as? String ?? "") ?? .pending,
                        stages: (request["stages"] as? [JSON] ?? []).compactMap(Self.stage),
                        failure: Self.failure(request["failure"])
                    )
                },
                interfaceLanguage: input["interfaceLanguage"] as? String ?? "",
                profileLanguages: input["profileLanguages"] as? [String] ?? [],
                supportedLanguages: input["supportedLanguages"] as? [String] ?? [],
                engine: Self.engine(input["engine"] as? JSON ?? [:]),
                transcript: .init(rawValue: input["transcript"] as? String ?? "") ?? .none,
                setting: (input["setting"] as? JSON).map(Self.settingContext)
            ))
            return [
                "setting": sheet.setting.map(Self.settingRow) ?? NSNull(),
                "original": sheet.original.map(Self.json) ?? NSNull(),
                "available": sheet.available.map(Self.json),
                "running": sheet.running.map(Self.json),
                "suggested": sheet.suggested.map(Self.json),
                "others": sheet.others.map(Self.json),
                "privacy": Self.orNull(sheet.privacy?.rawValue),
                "refusal": Self.orNull(sheet.refusal?.rawValue),
                "canTranscribe": sheet.canTranscribe,
                "canReport": sheet.canReport,
            ] as JSON
        }
    }

    // MARK: Lecture et écriture

    private static func orNull(_ value: String?) -> Any { value ?? NSNull() }

    private static func failure(_ raw: Any?) -> TranslationRequest.Failure? { (raw as? String).flatMap(TranslationRequest.Failure.init(rawValue:)) }

    private static func setting(_ raw: Any?) -> TranslationDisplay.Setting {
        guard let raw, !(raw is NSNull) else { return .unset }
        return (raw as? String).map { TranslationDisplay.Setting(rawValue: $0) } ?? .unreadable
    }

    private static func stage(_ raw: JSON) -> TranslationRequest.Stage? {
        guard let kind = TranslationRequest.Stage.Kind(rawValue: raw["kind"] as? String ?? ""),
              let state = TranslationRequest.Stage.State(rawValue: raw["state"] as? String ?? "") else { return nil }
        return .init(kind: kind, state: state, progress: (raw["progress"] as? NSNumber)?.doubleValue, failure: failure(raw["failure"]))
    }

    /// Une entrée du registre telle que la marque la lit ; la cible, la version et les dates sont de remplissage.
    private static func entry(_ raw: JSON) throws -> TranslationRequestLedger.Entry {
        let read = try #require(raw["request"] as? JSON)
        let language = try #require(read["targetLanguage"] as? String)
        let state = try #require(TranslationRequest.State(rawValue: read["state"] as? String ?? ""))
        let engine = try #require(TranslationEngine(rawValue: read["engine"] as? String ?? ""))
        let isUnsent = try #require(raw["isUnsent"] as? Bool)
        let request = TranslationRequest(
            target: TranslationRequest.Target(kind: .message, id: "m1"), sourceLanguage: nil, targetLanguage: language,
            contentVersion: TranslationRequestLedger.localVersion, engine: engine,
            stages: (read["stages"] as? [JSON] ?? []).compactMap(Self.stage), state: state, failure: failure(read["failure"]),
            requestedAt: .distantPast, updatedAt: .distantPast
        )
        return TranslationRequestLedger.Entry(request: request, place: nil, isAnnounced: false, isUnsent: isUnsent)
    }

    private static func engine(_ raw: JSON) -> TranslationEngineDecision {
        switch raw["use"] as? String {
        case "available": .available
        case "device": .device(asksDownload: raw["asksDownload"] as? Bool ?? false, keepsResult: raw["keepsResult"] as? Bool ?? false)
        case "none": .none(.init(rawValue: raw["reason"] as? String ?? "") ?? .deleted)
        default: .meeshy
        }
    }

    private static func settings(_ raw: JSON) -> TranslationDisplayStore.Settings {
        TranslationDisplayStore.Settings(
            account: setting(raw["accountDisplay"]), conversation: setting(raw["conversationDisplay"]), rules: rules(raw["defaultRules"])
        )
    }

    private static func rules(_ raw: Any?) -> [TranslationDisplay.DefaultRule] {
        (raw as? [JSON] ?? []).map { rule in
            TranslationDisplay.DefaultRule(
                source: rule["source"] as? String ?? "", target: rule["target"] as? String ?? "",
                kind: TranslationDisplay.ContentKind(rawValue: rule["kind"] as? String ?? ""),
                engine: TranslationEngine(rawValue: rule["engine"] as? String ?? "")
            )
        }
    }

    private static func displayInput(_ input: JSON) -> TranslationDisplay.Input {
        let choice: TranslationDisplay.Choice? = (input["choice"] as? JSON).map { raw in
            raw["kind"] as? String == "original" ? .original : .language(raw["language"] as? String ?? "")
        }
        return .init(
            choice: choice,
            conversationDisplay: setting(input["conversationDisplay"]),
            accountDisplay: setting(input["accountDisplay"]),
            defaultRules: rules(input["defaultRules"]),
            kind: TranslationDisplay.ContentKind(rawValue: input["kind"] as? String ?? "") ?? .message,
            originalLanguage: input["originalLanguage"] as? String,
            contentVersion: input["contentVersion"] as? String,
            translations: (input["translations"] as? [String: JSON] ?? [:]).mapValues { raw in
                .init(text: raw["text"] as? String ?? "", engine: (raw["engine"] as? String).flatMap(TranslationEngine.init(rawValue:)), sourceVersion: raw["sourceVersion"] as? String)
            },
            interfaceLanguage: input["interfaceLanguage"] as? String,
            readerLanguages: input["readerLanguages"] as? [String] ?? []
        )
    }

    private static func json(_ display: TranslationDisplay) -> JSON {
        switch display {
        case .original(let reason, let awaiting): ["version": "original", "reason": reason.rawValue, "awaiting": orNull(awaiting)]
        case .translation(let reason, let language, let text): ["version": "translation", "reason": reason.rawValue, "language": language, "text": text]
        }
    }

    private static func json(_ action: TranslationAction) -> JSON {
        switch action {
        case .none:
            return ["action": "none"]
        case .showOriginal:
            return ["action": "show-original"]
        case .translate(let language, let state, let stage, let progress):
            var fields: JSON = ["action": "translate", "language": language, "state": state.rawValue]
            if let stage { fields["stage"] = stage.rawValue }
            if let progress { fields["progress"] = progress }
            return fields
        }
    }

    private static func json(_ row: TranslationSheetLaw.Row) -> JSON {
        [
            "language": row.language, "state": row.state.rawValue, "isDisplayed": row.isDisplayed,
            "progress": row.progress.map { $0 as Any } ?? NSNull(), "stage": orNull(row.stage?.rawValue),
            "failure": orNull(row.failure?.rawValue), "canRetry": row.canRetry,
        ]
    }

    /// Ce que l'hôte remet pour la rangée de réglage ; un réglage absent ou nul n'a pas été posé.
    private static func settingContext(_ raw: JSON) -> TranslationSheetLaw.SettingContext {
        let accountDisplay = setting(raw["accountDisplay"])
        let hasAccount = raw["hasAccount"] as? Bool ?? false
        guard raw["scope"] as? String == "conversation" else { return .account(accountDisplay: accountDisplay, hasAccount: hasAccount) }
        return .conversation(conversationDisplay: setting(raw["conversationDisplay"]), accountDisplay: accountDisplay, hasAccount: hasAccount)
    }

    private static func settingRow(_ row: TranslationSheetLaw.Setting) -> JSON {
        switch row {
        case .conversation(let isOn, let writes):
            return ["scope": "conversation", "isOn": isOn, "writes": writes]
        case .account(let isOn, let language, let writes):
            return ["scope": "account", "isOn": isOn, "language": language, "writes": writes]
        }
    }
}
