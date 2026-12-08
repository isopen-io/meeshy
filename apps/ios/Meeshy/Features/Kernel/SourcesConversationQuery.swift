import Foundation

/// **Ce que demande la recherche des médias de mes conversations** (#22448).
/// Une puce de famille (Médias, Audios, Documents) passe sa famille à la
/// passerelle : filtrer en mémoire une page déjà bornée à 50 rendait
/// Documents vide dès que cinquante images portaient le mot tapé. Sans
/// frappe, une famille liste ses plus récents ; la puce Conversations, elle,
/// attend un nom.
nonisolated enum ConversationSourceQuery {
    static let limit = 50

    static func items(query: String, family: MeeshySpaceFilter) -> [URLQueryItem] {
        let name = query.trimmingCharacters(in: .whitespaces)
        return [name.isEmpty ? nil : URLQueryItem(name: "q", value: name),
                family.searchFamily.map { URLQueryItem(name: "family", value: $0) },
                URLQueryItem(name: "limit", value: String(limit))].compactMap { $0 }
    }

    static func searches(query: String, family: MeeshySpaceFilter) -> Bool {
        family.searchFamily != nil || !query.trimmingCharacters(in: .whitespaces).isEmpty
    }
}

/// **La ligne qui distingue deux fichiers du même nom** (#22448, P3/P4 « Reçu
/// de Léa · 3 déc. ») : le sens et le moment de l'onglet Fichiers
/// (`ComposerFileMeta`, une seule loi), plus la conversation. Un tête-à-tête n'a
/// pas de titre ; ce qui manque ne laisse pas de « · » orphelin.
nonisolated enum ConversationSourceMeta {
    static func line(senderName: String?, conversationTitle: String?, mine: Bool, date: Date?,
                     now: Date = Date(), calendar: Calendar = .current) -> String {
        let who = ComposerFileMeta.direction(mine ? .sent : .received(from: senderName.flatMap { $0.isEmpty ? nil : $0 }))
        let title = conversationTitle.flatMap { $0.isEmpty ? nil : $0 }
        let day = date.map { ComposerFileMeta.when($0, now: now, calendar: calendar) }
        return [who, title, day].compactMap { $0 }.joined(separator: " · ")
    }

    /// La date servie (ISO 8601, fractions de seconde ou non) ; `nil` si elle ne se lit pas.
    static func date(_ iso: String?) -> Date? {
        guard let iso else { return nil }
        return (try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(iso, strategy: Date.ISO8601FormatStyle()))
    }
}
