import Foundation

/// UNE LECTURE POUR TOUS CEUX QUI DEMANDENT ENSEMBLE (#26646) — les sections apparues dans la même image inscrivent chacune
/// leur part ; la lecture part une fois, avec toutes les parts, et chacune reçoit la même réponse.
///
/// - `Subject` sépare les lectures : deux personnes n'ont jamais la même réponse.
/// - La feuille se ferme AVANT le départ de la lecture : une demande arrivée ensuite en ouvre une autre, elle ne reçoit pas
///   une réponse partie avant elle.
/// - Rien n'est gardé une fois la réponse rendue.
actor GatheredRead<Subject: Hashable & Sendable, Part: Hashable & Sendable, Answer: Sendable> {

    private struct Sheet {
        var parts: [Part]
        let reading: Task<Answer, any Error>
    }

    private let pause: @Sendable @concurrent () async -> Void
    private let read: @Sendable @concurrent (Subject, Set<Part>) async throws -> Answer
    private var sheets: [Subject: Sheet] = [:]

    init(pause: @escaping @Sendable @concurrent () async -> Void, read: @escaping @Sendable @concurrent (Subject, Set<Part>) async throws -> Answer) {
        self.pause = pause
        self.read = read
    }

    /// Ce qui est inscrit à la lecture qui se prépare, une part par lecteur.
    func parts(askedOf subject: Subject) -> [Part] { sheets[subject]?.parts ?? [] }

    func answer(with part: Part, of subject: Subject) async throws -> Answer {
        try await join(part, of: subject).value
    }

    private func join(_ part: Part, of subject: Subject) -> Task<Answer, any Error> {
        if let sheet = sheets[subject] {
            sheets[subject]?.parts.append(part)
            return sheet.reading
        }
        let reading = Task { try await self.readTogether(subject) }
        sheets[subject] = Sheet(parts: [part], reading: reading)
        return reading
    }

    private func readTogether(_ subject: Subject) async throws -> Answer {
        await pause()
        let parts = sheets.removeValue(forKey: subject)?.parts ?? []
        return try await read(subject, Set(parts))
    }
}

/// Le temps que les sections apparues ensemble se joignent à la lecture. Il ne retient aucun affichage : ce que l'app sait
/// déjà se montre sans attendre.
enum GatherWindow {
    static let delay: Duration = .milliseconds(50)

    static let pause: @Sendable @concurrent () async -> Void = {
        do { try await Task.sleep(for: delay) } catch { return }
    }
}
