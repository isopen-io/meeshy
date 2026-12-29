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

    @Test func requestLedger() throws {
        try Self.replay("translation-request-ledger", atLeast: 37) { raw in
            let input = try #require(raw as? JSON)
            var ledger = TranslationRequestLedger(entries: try (input["entries"] as? [JSON] ?? []).map(Self.storedEntry))
            if let event = input["event"] as? JSON { try Self.apply(event, to: &ledger) }
            let content = try #require(input["content"] as? JSON)
            let id = try #require(content["id"] as? String)
            let editedAt = ActionPolicyVectorFixtures.date(content["editedAt"] as? String)
            let kept = ledger.entries.values.sorted { $0.key < $1.key }
            return [
                "entries": kept.map { Self.entryJSON($0) },
                "toSend": ledger.unsent.map(\.key).sorted(),
                "toAnnounce": ledger.toAnnounce.map(\.key).sorted(),
                "forContent": kept.filter { $0.contentId == id && $0.speaksOfText(editedAt: editedAt) }.map(\.key),
            ] as JSON
        }
    }

    @Test func translatableContent() throws {
        try Self.replay("translatable-content", atLeast: 20) { raw in
            let input = try #require(raw as? JSON)
            let flags = try #require(input["effectFlags"] as? Int)
            let asked = try #require(input["asked"] as? String)
            let content = TranslatableContent(
                target: .init(kind: .post, id: "p1"), place: .post(postId: "p1", commentId: nil), kind: .post, text: "texte",
                originalLanguage: input["originalLanguage"] as? String, translations: input["translations"] as? [String: String] ?? [:],
                isProtected: MessageEffectFlags(rawValue: UInt32(flags)).hasLifecycleEffect
            )
            let offer = TranslationOffer(
                settings: .init(), interfaceLanguage: "fr", readerLanguages: [],
                requests: try (input["requests"] as? [JSON] ?? []).map(Self.entry)
            )
            let displayed = content.displayedLanguage(
                chosen: input["chosen"] as? String, offer: offer, automatic: input["automatic"] as? [String] ?? []
            )
            return [
                "languages": content.translations.keys.sorted(), "displayed": Self.orNull(displayed), "missing": content.isMissing(asked),
            ] as JSON
        }
    }

    @Test func suite() throws {
        try Self.replay("translation-suite", atLeast: 30) { raw in
            let input = try #require(raw as? JSON)
            let members = try (input["members"] as? [JSON] ?? []).map(Self.suiteMember)
            guard let mark = TranslationSuite.mark(of: members.map(\.member)) else {
                return ["mark": NSNull(), "follow": [String]()] as JSON
            }
            var asked: String?
            if case .translate(let language, _, _, _) = mark.action { asked = language }
            let reached = mark.about == mark.bearer ? members : members.filter { $0.member.id == mark.about }
            let follow = reached
                .filter { TranslationSuite.follows($0.member.action, isChosen: $0.isChosen, tapped: asked) }
                .map(\.member.id)
            let shown: JSON = ["bearer": mark.bearer, "about": mark.about, "action": Self.json(mark.action)]
            return ["mark": shown, "follow": follow] as JSON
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

    @Test func composeMemory() throws {
        try Self.replay("compose-language-memory", atLeast: 17) { raw in
            let input = try #require(raw as? JSON)
            let resolved = ComposeLanguageMemory.resolve(
                chosen: input["chosen"] as? String, draft: input["draft"] as? String,
                remembered: input["remembered"] as? String, interfaceLanguage: input["interfaceLanguage"] as? String
            )
            let remembered = ComposeLanguageMemory.remember(
                text: input["text"] as? String ?? "", sent: resolved.language, remembered: input["remembered"] as? String
            )
            return ["language": resolved.language, "source": resolved.source.rawValue, "remembered": Self.orNull(remembered)] as JSON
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

    private static func suiteMember(_ raw: JSON) throws -> (member: TranslationSuite.Member, isChosen: Bool) {
        let id = try #require(raw["id"] as? String)
        let isChosen = try #require(raw["isChosen"] as? Bool)
        return (TranslationSuite.Member(id: id, action: try action(raw["action"])), isChosen)
    }

    private static func action(_ raw: Any?) throws -> TranslationAction {
        let read = try #require(raw as? JSON)
        switch read["action"] as? String {
        case "none":
            return TranslationAction.none
        case "show-original":
            return TranslationAction.showOriginal
        default:
            let language = try #require(read["language"] as? String)
            let state = try #require(TranslationAction.State(rawValue: read["state"] as? String ?? ""))
            let stage = (read["stage"] as? String).flatMap(TranslationRequest.Stage.Kind.init(rawValue:))
            return TranslationAction.translate(language: language, state: state, stage: stage, progress: (read["progress"] as? NSNumber)?.doubleValue)
        }
    }

    private static func target(_ raw: Any?) throws -> TranslationRequest.Target {
        let target = try #require(raw as? JSON)
        let kind = try #require(TranslationRequest.Target.Kind(rawValue: target["kind"] as? String ?? ""))
        return TranslationRequest.Target(kind: kind, id: try #require(target["id"] as? String), part: target["part"] as? String)
    }

    private static func date(_ raw: Any?) throws -> Date {
        try #require(ActionPolicyVectorFixtures.date(raw as? String))
    }

    private static func request(_ raw: Any?) throws -> TranslationRequest {
        let read = try #require(raw as? JSON)
        return TranslationRequest(
            target: try target(read["target"]), sourceLanguage: read["sourceLanguage"] as? String,
            targetLanguage: try #require(read["targetLanguage"] as? String), contentVersion: try #require(read["contentVersion"] as? String),
            engine: try #require(TranslationEngine(rawValue: read["engine"] as? String ?? "")),
            stages: (read["stages"] as? [JSON] ?? []).compactMap(stage),
            state: try #require(TranslationRequest.State(rawValue: read["state"] as? String ?? "")), failure: failure(read["failure"]),
            requestedAt: try date(read["requestedAt"]), updatedAt: try date(read["updatedAt"])
        )
    }

    private static func place(_ raw: Any?) throws -> TranslationRequestLedger.Place? {
        guard let place = raw as? JSON else { return nil }
        switch place["kind"] as? String {
        case "message":
            return .message(conversationId: try #require(place["conversationId"] as? String), messageId: try #require(place["messageId"] as? String))
        case "post":
            return .post(postId: try #require(place["postId"] as? String), commentId: place["commentId"] as? String)
        default:
            return .story(storyId: try #require(place["storyId"] as? String), commentId: place["commentId"] as? String)
        }
    }

    private static func storedEntry(_ raw: JSON) throws -> TranslationRequestLedger.Entry {
        let isAnnounced = try #require(raw["isAnnounced"] as? Bool)
        let isUnsent = try #require(raw["isUnsent"] as? Bool)
        return TranslationRequestLedger.Entry(
            request: try request(raw["request"]), place: try place(raw["place"]), isAnnounced: isAnnounced, isUnsent: isUnsent
        )
    }

    private static func apply(_ event: JSON, to ledger: inout TranslationRequestLedger) throws {
        let key = event["key"] as? String ?? ""
        switch event["kind"] as? String {
        case "begin":
            let mayReachServer = try #require(event["mayReachServer"] as? Bool)
            ledger.begin(
                try target(event["target"]), language: try #require(event["language"] as? String), place: try place(event["place"]),
                engine: try #require(TranslationEngine(rawValue: event["engine"] as? String ?? "")),
                mayReachServer: mayReachServer, now: try date(event["now"])
            )
        case "receive":
            ledger.receive(try request(event["request"]))
        case "settle":
            ledger.settle(key, failure: failure(event["failure"]), now: try date(event["now"]))
        case "refuse":
            ledger.settle(key, failure: TranslationRequest.Failure(serverCode: event["code"] as? String), now: try date(event["now"]))
        case "announce":
            ledger.markAnnounced(key)
        default:
            ledger.expire(now: try date(event["now"]))
        }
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

    private static func entryJSON(_ entry: TranslationRequestLedger.Entry) -> JSON {
        let request = entry.request
        let stages: [JSON] = request.stages.map { stageJSON($0) }
        var target: JSON = ["kind": request.target.kind.rawValue, "id": request.target.id]
        if let part = request.target.part { target["part"] = part }
        let fields: JSON = [
            "target": target, "sourceLanguage": orNull(request.sourceLanguage), "targetLanguage": request.targetLanguage,
            "contentVersion": request.contentVersion, "engine": request.engine.rawValue, "stages": stages,
            "state": request.state.rawValue, "failure": orNull(request.failure?.rawValue),
            "requestedAt": instantText(request.requestedAt), "updatedAt": instantText(request.updatedAt),
        ]
        let place: Any = entry.place.map { placeJSON($0) as Any } ?? NSNull()
        return ["request": fields, "place": place, "isAnnounced": entry.isAnnounced, "isUnsent": entry.isUnsent]
    }

    private static func stageJSON(_ stage: TranslationRequest.Stage) -> JSON {
        var fields: JSON = ["kind": stage.kind.rawValue, "state": stage.state.rawValue]
        if let progress = stage.progress { fields["progress"] = progress }
        if let failure = stage.failure { fields["failure"] = failure.rawValue }
        return fields
    }

    private static func placeJSON(_ place: TranslationRequestLedger.Place) -> JSON {
        switch place {
        case .message(let conversationId, let messageId):
            return ["kind": "message", "conversationId": conversationId, "messageId": messageId]
        case .post(let postId, let commentId):
            var fields: JSON = ["kind": "post", "postId": postId]
            if let commentId { fields["commentId"] = commentId }
            return fields
        case .story(let storyId, let commentId):
            var fields: JSON = ["kind": "story", "storyId": storyId]
            if let commentId { fields["commentId"] = commentId }
            return fields
        case .mood(let statusId):
            return ["kind": "mood", "statusId": statusId]
        }
    }

    /// Les instants des vecteurs tombent sur la seconde ; le fil les écrit avec trois décimales.
    private static func instantText(_ date: Date) -> String {
        let whole = Date(timeIntervalSince1970: date.timeIntervalSince1970.rounded())
        return String(ISO8601DateFormatter().string(from: whole).dropLast()) + ".000Z"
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
