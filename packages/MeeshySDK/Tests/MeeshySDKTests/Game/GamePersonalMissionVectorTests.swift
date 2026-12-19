import Foundation
import Testing
@testable import MeeshySDK

/// Rejeu iOS du fichier de vecteurs de la MISSION PERSONNELLE « Pour toi » (#9539, #21268) —
/// `packages/shared/fixtures/reading-modes/personal-mission.vectors.json`, produit par la loi TypeScript
/// (`drawPersonalMission`) et rejoué ici sur le miroir Swift (`GamePersonalMissionLaw`). Sur divergence, c'est le TS
/// qui a raison : le miroir bouge, jamais le vecteur sans lui.
@Suite("Jeu Meeshy — la mission personnelle rejouée sur les vecteurs partagés")
struct GamePersonalMissionVectorTests {

    private static var vectorsURL: URL {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("shared/fixtures/reading-modes/personal-mission.vectors.json")
    }

    private static func loadVectors() throws -> [GameJSON] {
        try GameJSON.parse(Data(contentsOf: vectorsURL)).arrayValue
    }

    private static func number(_ json: GameJSON) -> Double? {
        guard case .number(let value) = json else { return nil }
        return value
    }

    private static func numbers(_ json: GameJSON) -> [String: Double] {
        guard case .object(let fields) = json else { return [:] }
        return fields.compactMapValues(number)
    }

    private static func input(_ json: GameJSON) throws -> PersonalMissionInput {
        guard let userId = json["userId"].stringValue, let dayKey = json["dayKey"].stringValue,
              let level = json["level"].intValue, let flameDays = json["flameDays"].intValue,
              let nowMinute = json["nowMinute"].intValue, let multilingual = json["multilingual"].boolValue else {
            throw VectorError.malformed("entrée incomplète")
        }
        let profileJSON = json["profile"]
        let profile: MissionProfile? = profileJSON.isNull ? nil : MissionProfile(
            capabilities: try profileJSON["capabilities"].arrayValue.map { value in
                guard let raw = value.stringValue, let capability = MissionCapability(rawValue: raw) else {
                    throw VectorError.malformed("capacité inconnue : \(value)")
                }
                return capability
            },
            habits: numbers(profileJSON["habits"])
        )
        return PersonalMissionInput(
            userId: userId, dayKey: dayKey, level: level, flameDays: flameDays, nowMinute: nowMinute,
            activeHours: json["activeHours"].isNull ? nil : json["activeHours"].arrayValue.map { number($0) ?? 0 },
            usage: numbers(json["usage"]), multilingual: multilingual,
            excludedSignals: json["excludedSignals"].arrayValue.compactMap(\.stringValue).map(MissionSignal.init(rawValue:)),
            profile: profile
        )
    }

    private static func output(_ draw: PersonalMissionDraw?) -> GameJSON {
        guard let draw else { return .null }
        let mission = draw.mission
        return .object([
            "mission": .object([
                "difficulty": .string(mission.difficulty.rawValue),
                "templateKey": .string(mission.templateKey),
                "signal": .string(mission.signal.rawValue),
                "prism": .bool(mission.prism),
                "target": .int(mission.target),
                "reward": .int(mission.reward),
                "glory": .int(mission.glory),
            ]),
            "startMinute": .int(draw.startMinute),
            "endMinute": .int(draw.endMinute),
        ])
    }

    private enum VectorError: Error { case malformed(String) }

    @Test("le fichier porte ses quatorze cas, avec et sans profil, et ses deux nuls — jamais de vert silencieux")
    func fileCarriesEveryCase() throws {
        let vectors = try Self.loadVectors()
        #expect(vectors.count >= 14)
        #expect(vectors.contains { !$0["input"]["profile"].isNull })
        #expect(vectors.contains { $0["expected"].isNull })
    }

    @Test("chaque vecteur rend, sur la loi Swift, exactement la sortie de la loi TypeScript")
    func everyVectorMatches() throws {
        var failures: [String] = []
        for (index, vector) in try Self.loadVectors().enumerated() {
            let label = "#\(index) « \(vector["_label"].stringValue ?? "") »"
            do {
                let actual = Self.output(GamePersonalMissionLaw.draw(try Self.input(vector["input"])))
                if let difference = GameJSON.firstDifference(expected: vector["expected"], actual: actual, tolerance: 0) {
                    failures.append("\(label) — \(difference)")
                }
            } catch {
                failures.append("\(label) — \(error)")
            }
        }
        #expect(failures.isEmpty, "\(failures.count) vecteur(s) divergent :\n\(failures.joined(separator: "\n"))")
    }

    @Test("la plage dure trois heures et commence à une heure pleine du matin, du midi ou du soir")
    func windowIsThreeHoursInASlot() throws {
        for n in 1...80 {
            let draw = try #require(GamePersonalMissionLaw.draw(PersonalMissionInput(
                userId: "user-\(n)", dayKey: "2026-12-01", level: 20, flameDays: 0, nowMinute: 300,
                activeHours: nil, usage: [:], multilingual: false
            )))
            #expect(draw.endMinute - draw.startMinute == 180)
            #expect(draw.startMinute % 60 == 0)
            #expect(GamePersonalMissionLaw.startHours.contains(draw.startMinute / 60))
            #expect(draw.mission.glory == 0)
        }
    }

    @Test("la part de la plage : lue sur l'histogramme, 3 h sur 15 sans lui")
    func windowShare() {
        let hours = (0..<24).map { $0 == 18 ? 6.0 : $0 == 22 ? 2.0 : 0 }
        #expect(GamePersonalMissionLaw.windowShare(activeHours: hours, startMinute: 17 * 60) == 0.75)
        #expect(GamePersonalMissionLaw.windowShare(activeHours: nil, startMinute: 17 * 60) == 3.0 / 15.0)
        #expect(GamePersonalMissionLaw.windowShare(activeHours: [1, 2], startMinute: 17 * 60) == 3.0 / 15.0)
    }

    @Test("à 22 h pile la plage de 20 h tient encore une heure ; à 22 h 01, plus rien")
    func lastMinuteThatFits() {
        #expect(GamePersonalMissionLaw.windowStillFits(nowMinute: 22 * 60))
        #expect(!GamePersonalMissionLaw.windowStillFits(nowMinute: 22 * 60 + 1))
    }
}
