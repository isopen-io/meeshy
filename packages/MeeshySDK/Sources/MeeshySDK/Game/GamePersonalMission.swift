import Foundation

// MARK: - La mission personnelle du jour (#9539)
//
// MIROIR de `gamePersonalMissionSchema` (`packages/shared/types/game.ts`) : une mission de plus, servie à CÔTÉ des
// trois du jour (`missions.personal`), avec sa plage horaire et son état. Jamais dans `items` : un ancien client lit
// exactement ce qu'il lisait. Tolérante — une mission personnelle illisible tombe seule, sans emporter le bloc.

public extension GameBlock {

    struct PersonalMission: Codable, Sendable, Equatable, Identifiable {

        public enum State: String, Codable, Sendable, Hashable {
            case upcoming
            case active
            case completed
            case missed
        }

        /// Les champs d'une mission (objectif, avancement, récompense) : la personnelle les porte tels quels.
        public let mission: Mission
        /// ISO 8601 : le début et la fin de la plage.
        public let startsAt: String
        public let endsAt: String
        public let state: State

        public var id: String { mission.id }
        public var startsAtDate: Date? { GameMissionClock.parse(startsAt) }
        public var endsAtDate: Date? { GameMissionClock.parse(endsAt) }

        public init(mission: Mission, startsAt: String, endsAt: String, state: State) {
            self.mission = mission
            self.startsAt = startsAt
            self.endsAt = endsAt
            self.state = state
        }

        private enum WindowKeys: String, CodingKey {
            case startsAt, endsAt, state
        }

        public init(from decoder: Decoder) throws {
            mission = try Mission(from: decoder)
            let container = try decoder.container(keyedBy: WindowKeys.self)
            startsAt = try container.decode(String.self, forKey: .startsAt)
            endsAt = try container.decode(String.self, forKey: .endsAt)
            state = try container.decode(State.self, forKey: .state)
        }

        public func encode(to encoder: Encoder) throws {
            try mission.encode(to: encoder)
            var container = encoder.container(keyedBy: WindowKeys.self)
            try container.encode(startsAt, forKey: .startsAt)
            try container.encode(endsAt, forKey: .endsAt)
            try container.encode(state, forKey: .state)
        }

        /// La phase du minuteur à `now`. Une plage illisible ne se devine pas : `nil`.
        public func phase(now: Date) -> GameMissionClock.Phase? {
            guard let start = startsAtDate, let end = endsAtDate else { return nil }
            return GameMissionClock.phase(start: start, end: end, completed: mission.isCompleted, now: now)
        }
    }
}

// MARK: - Le tirage de la mission personnelle (#9539, #21268)
//
// MIROIR de `drawPersonalMission` (`packages/shared/utils/game/personal-mission.ts`), rejoué sur
// `packages/shared/fixtures/reading-modes/personal-mission.vectors.json`. Sur divergence, le TS a raison.
//
// La plage dure trois heures et commence à une heure pleine du MATIN (6 h à 9 h), du MIDI (11 h à 14 h) ou du SOIR
// (17 h à 20 h), au hasard pondéré par les heures habituelles du compte. Elle se tire D'ABORD ; la mission ensuite,
// parmi les gabarits que l'habitude du compte, rapportée à la part de son activité qui tombe dans ces trois heures,
// TIENT : plancher atteignable, objectif plafonné par la plage. Sans gabarit tenable, le plus facile du tirage à son
// plancher. Sans profil, rien n'est mesuré.

/// L'entrée du tirage : tout ce que la loi lit, rien qu'elle devine.
public struct PersonalMissionInput: Sendable, Equatable {
    public let userId: String
    public let dayKey: String
    public let level: Int
    public let flameDays: Int
    /// La minute du jour LOCAL au moment du tirage, 0..1439.
    public let nowMinute: Int
    /// Vingt-quatre compteurs d'activité par heure locale ; `nil` sans historique lisible.
    public let activeHours: [Double]?
    /// Un compte par signal d'axe (`axis:…`), qui pèse sur le tirage.
    public let usage: [String: Double]
    public let multilingual: Bool
    /// Les signaux des trois missions du jour : la personnelle ne les double pas.
    public let excludedSignals: [MissionSignal]
    public let profile: MissionProfile?

    public init(userId: String, dayKey: String, level: Int, flameDays: Int, nowMinute: Int, activeHours: [Double]?,
                usage: [String: Double], multilingual: Bool, excludedSignals: [MissionSignal] = [],
                profile: MissionProfile? = nil) {
        self.userId = userId
        self.dayKey = dayKey
        self.level = level
        self.flameDays = flameDays
        self.nowMinute = nowMinute
        self.activeHours = activeHours
        self.usage = usage
        self.multilingual = multilingual
        self.excludedSignals = excludedSignals
        self.profile = profile
    }
}

/// La mission tirée et sa plage, en minutes locales [début, fin[.
public struct PersonalMissionDraw: Sendable, Equatable {
    public let mission: DrawnMission
    public let startMinute: Int
    public let endMinute: Int
}

public enum GamePersonalMissionLaw {

    public static let windowMinutes = 180
    /// Les douze heures de début permises, dans l'ordre du jour : 6–9 h, 11–14 h, 17–20 h, bornes comprises.
    public static let startHours: [Int] = Array(6...9) + Array(11...14) + Array(17...20)
    /// Sans histogramme lisible, la part d'une journée active (15 h éveillées) que couvre une plage de 3 h.
    public static let defaultWindowShare = 3.0 / 15.0
    private static let windowHours = windowMinutes / 60
    private static let minRemainingMinutes = 60
    private static let minHabitSamples = 8.0
    private static let tolerance = 1e-9

    private static let pool: [(key: String, tier: MissionDifficulty)] = [
        ("react-messages", .easy), ("send-voice", .easy), ("send-texts", .easy), ("use-stickers", .easy),
        ("send-attachments", .easy),
        ("reply-conversations", .medium), ("comment-text", .medium), ("publish-story", .medium),
        ("publish-post", .medium), ("prism-foreign-messages", .medium),
        ("prism-foreign-exchange", .hard), ("reply-conversations-wide", .hard), ("publish-posts", .hard),
        ("voice-comments", .hard), ("long-chat", .hard),
    ]

    private static func tierOf(_ level: Int) -> MissionDifficulty {
        level < 10 ? .easy : level < 30 ? .medium : .hard
    }

    private static func weightedIndex(_ rng: inout GameRandom, _ weights: [Double]) -> Int {
        let total = weights.reduce(0, +)
        guard total > 0 else { return rng.pickIndex(length: weights.count) }
        var ticket = rng.next() * total
        for (index, weight) in weights.enumerated() {
            ticket -= weight
            if ticket < 0 { return index }
        }
        return weights.count - 1
    }

    private static func knownHours(_ activeHours: [Double]?) -> [Double]? {
        guard let activeHours, activeHours.count == 24,
              activeHours.reduce(0, { $0 + GameMissions.finite($1) }) >= minHabitSamples else { return nil }
        return activeHours
    }

    private static func windowSum(_ hours: [Double], from startHour: Int) -> Double {
        (startHour..<startHour + windowHours).reduce(0) { sum, hour in
            sum + (hours.indices.contains(hour) ? GameMissions.finite(hours[hour]) : 0)
        }
    }

    private static func defaultHourWeight(_ hour: Int) -> Double {
        (18...21).contains(hour) ? 3 : (12...13).contains(hour) ? 2 : 1
    }

    private static func hourWeights(_ activeHours: [Double]?, _ hours: [Int]) -> [Double] {
        guard let known = knownHours(activeHours) else { return hours.map(defaultHourWeight) }
        return hours.map { 1 + windowSum(known, from: $0) }
    }

    /// La part de l'activité du compte qui tombe dans les trois heures d'une plage commençant à `startMinute`.
    public static func windowShare(activeHours: [Double]?, startMinute: Int) -> Double {
        guard let known = knownHours(activeHours) else { return defaultWindowShare }
        let total = known.reduce(0) { $0 + GameMissions.finite($1) }
        return windowSum(known, from: startMinute / 60) / total
    }

    private static func openStartHours(_ nowMinute: Int) -> [Int] {
        startHours.filter { $0 * 60 + windowMinutes - nowMinute >= minRemainingMinutes }
    }

    /// Une plage tient-elle encore aujourd'hui ?
    public static func windowStillFits(nowMinute: Int) -> Bool {
        !openStartHours(nowMinute).isEmpty
    }

    /// Ce que le compte fait d'habitude de ce geste pendant la plage ; `nil` quand aucune habitude ne le mesure.
    private static func capacity(_ template: MissionTemplate, _ profile: MissionProfile, share: Double) -> Double? {
        guard let habit = template.habit else { return nil }
        return profile.perDay(habit.operation) * (habit.ratio ?? 1) * share
    }

    private static func reachable(_ template: MissionTemplate, _ capacity: Double?) -> Bool {
        template.minTarget <= 1 || (capacity.map { $0 + tolerance >= Double(template.minTarget) } ?? false)
    }

    private static func windowCap(_ template: MissionTemplate, _ capacity: Double?) -> Int {
        guard let capacity else { return template.minTarget }
        return max(template.minTarget, Int((capacity + tolerance).rounded(.down)))
    }

    /// Le plus facile du tirage : le plus petit plancher, puis la plus petite base, puis l'ordre du pool.
    private static func easiest(_ pool: [MissionTemplate]) -> MissionTemplate? {
        pool.reduce(nil) { best, candidate in
            guard let best else { return candidate }
            let easier = candidate.minTarget < best.minTarget
                || (candidate.minTarget == best.minTarget && candidate.baseTarget < best.baseTarget)
            return easier ? candidate : best
        }
    }

    private static func seed(_ input: PersonalMissionInput, _ salt: String) -> GameSeedParts {
        GameSeedParts(userId: input.userId, dayKey: input.dayKey, salt: salt)
    }

    private static func usageWeight(_ template: MissionTemplate, _ input: PersonalMissionInput) -> Double {
        if template.prism { return input.multilingual ? 3 : 0 }
        let used = 1 + GameMissions.finite(input.usage[template.signal.rawValue])
        return 1 + Double(min(6, Int(log2(used).rounded(.down))))
    }

    public static func draw(_ input: PersonalMissionInput) -> PersonalMissionDraw? {
        let hours = openStartHours(input.nowMinute)
        guard !hours.isEmpty else { return nil }

        // La plage d'abord : la mission se choisit parmi celles qui y tiennent.
        var windowRng = GameRandom(parts: seed(input, "personal-window"))
        let startMinute = hours[weightedIndex(&windowRng, hourWeights(input.activeHours, hours))] * 60
        let share = windowShare(activeHours: input.activeHours, startMinute: startMinute)

        let tier = tierOf(input.level)
        let excluded = Set(input.excludedSignals)
        let candidates = pool.filter { $0.tier == tier }
            .compactMap { entry in GameMissions.templates.first { $0.key == entry.key } }
            .filter { GameMissions.available($0, for: input.profile) }
        let open = candidates.filter { !excluded.contains($0.signal) }
        let drawable = open.isEmpty ? candidates : open

        let profile = input.profile
        let capacityOf: (MissionTemplate) -> Double? = { template in
            profile.flatMap { capacity(template, $0, share: share) }
        }
        let tenable = profile == nil ? drawable : drawable.filter { reachable($0, capacityOf($0)) }

        var missionRng = GameRandom(parts: seed(input, "personal-mission"))
        let index = weightedIndex(&missionRng, tenable.map { usageWeight($0, input) })
        let drawn = tenable.indices.contains(index) ? tenable[index] : nil
        guard let template = drawn ?? easiest(drawable) else { return nil }

        let targetCap: Int? = profile == nil
            ? nil
            : drawn == nil ? template.minTarget : windowCap(template, capacityOf(template))
        let mission = GameMissions.drawnMission(template, difficulty: tier, level: input.level,
                                                flameDays: input.flameDays, profile: profile, targetCap: targetCap)
        return PersonalMissionDraw(
            mission: DrawnMission(difficulty: mission.difficulty, templateKey: mission.templateKey,
                                  signal: mission.signal, prism: mission.prism, target: mission.target,
                                  reward: mission.reward, glory: 0),
            startMinute: startMinute,
            endMinute: startMinute + windowMinutes
        )
    }
}
