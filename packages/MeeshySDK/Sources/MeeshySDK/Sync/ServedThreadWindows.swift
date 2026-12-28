import Foundation

/// La fenêtre récente d'un fil changé, jointe à `/sync` : le corps de `GET /conversations/:id/messages`.
public struct SyncServedWindow: Decodable, Sendable {
    public let messages: [APIMessage]

    private enum CodingKeys: String, CodingKey { case messages = "data" }
}

/// **Les fenêtres que `/sync` a jointes à la liste, en attente du préchargement (#26651).**
///
/// Le retour après une absence lisait la liste, puis une fenêtre par fil changé. `/sync` les joint désormais ; le
/// préchargement les prend ici au lieu de les demander, et grave comme avant. Une fenêtre ne sert qu'une fois, à son
/// compte et dans ses langues, et seulement si elle porte le message que la liste annonce.
///
/// Elles ne se demandent qu'après une vraie absence de la socket : connectée, celle-ci a déjà apporté les messages, et
/// `/sync` les renverrait pour rien.
public final class ServedThreadWindows: Sendable {
    public static let shared = ServedThreadWindows()

    /// Ce que le préchargement lit d'un fil.
    public static let windowSize = 30
    static let lifetime: TimeInterval = 60
    /// En deçà, la coupure n'a pas laissé dix fils changer.
    static let shortAbsence: TimeInterval = 60

    /// Dit si quelqu'un lira ces fenêtres. L'app répond non en arrière-plan, et dès qu'une conversation est verrouillée :
    /// ses messages ne se demandent pas (#11387), et `/sync` ne sait pas l'exclure. Sans réponse, rien n'est demandé.
    public typealias Welcome = @MainActor @Sendable () -> Bool

    private struct Presence: Sendable {
        var welcome: Welcome?
        var isLive = false
        /// Le début de l'absence qu'aucune liste n'a encore rattrapée ; le lancement en est une.
        var awaySince: Date? = .distantPast
    }

    private struct Batch: Sendable {
        var ownerId = ""
        var languages: [String]?
        var at = Date.distantPast
        var windows: [String: [APIMessage]] = [:]
    }

    private let batch = Locked(Batch())
    private let presence = Locked(Presence())
    private let now: @Sendable () -> Date

    public init(now: @escaping @Sendable () -> Date = { Date() }) {
        self.now = now
    }

    public func welcome(_ answer: @escaping Welcome) { presence.mutate { $0.welcome = answer } }

    /// Une coupure courte s'arrête là : gardée ouverte, elle vieillirait socket connectée et passerait pour une longue
    /// absence à la première liste relue plus tard. Une longue attend la liste qui la rattrape.
    func connected() {
        let instant = now()
        presence.mutate {
            if let since = $0.awaySince, instant.timeIntervalSince(since) < Self.shortAbsence { $0.awaySince = nil }
            $0.isLive = true
        }
    }

    func disconnected() {
        let instant = now()
        presence.mutate {
            if $0.isLive, $0.awaySince == nil { $0.awaySince = instant }
            $0.isLive = false
        }
    }

    /// L'absence à rattraper, ou `nil` : trop courte, déjà rattrapée, ou personne pour lire les fenêtres.
    func absence() async -> Date? {
        let held = presence.read { $0 }
        guard let since = held.awaySince, now().timeIntervalSince(since) >= Self.shortAbsence,
              let welcome = held.welcome, await welcome() else { return nil }
        return since
    }

    /// La liste a rattrapé l'absence commencée à `since` ; une coupure survenue depuis reste à rattraper.
    func caughtUp(_ since: Date) {
        presence.mutate { if $0.awaySince == since { $0.awaySince = nil } }
    }

    public func note(_ windows: [String: [APIMessage]], ownerId: String, languages: [String]?) {
        let fresh = Batch(ownerId: ownerId, languages: languages, at: now(), windows: windows)
        batch.mutate { $0 = fresh }
    }

    /// Le compte change : ses fenêtres partent, et le suivant arrive comme après un lancement.
    func reset() {
        batch.mutate { $0 = Batch() }
        presence.mutate { $0.awaySince = .distantPast }
    }

    public func take(
        conversationId: String, ownerId: String, languages: [String]?, latestMessageId: String?, latestMessageAt: Date
    ) -> [APIMessage]? {
        let instant = now()
        return batch.mutate { batch in
            guard batch.ownerId == ownerId, batch.languages == languages,
                  instant.timeIntervalSince(batch.at) < Self.lifetime,
                  let window = batch.windows.removeValue(forKey: conversationId) else { return nil }
            let holdsLatest = window.contains { $0.id == latestMessageId || $0.createdAt >= latestMessageAt }
            return holdsLatest ? window : nil
        }
    }
}
