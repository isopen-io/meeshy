import Foundation

/// Découpage pur d'une liste de dates en groupes consécutifs partageant la
/// même date locale. Alimente la datasource diffable du collectionView de
/// messages : on insère un séparateur de jour entre chaque groupe.
///
/// La fonction ne réordonne pas l'entrée : elle suppose que l'appelant lui
/// passe les dates dans l'ordre qu'il souhaite voir dans le résultat (en
/// pratique, ordre chronologique croissant ou décroissant selon le besoin).
/// La frontière entre groupes est strictement minuit du calendrier fourni.
enum MessageDayGrouping {

    struct DayGroup: Equatable, Sendable {
        let dayStart: Date
        let indices: [Int]
    }

    static func groupByDay(dates: [Date], calendar: Calendar) -> [DayGroup] {
        guard !dates.isEmpty else { return [] }

        var groups: [DayGroup] = []
        var currentStart: Date = calendar.startOfDay(for: dates[0])
        var currentIndices: [Int] = [0]

        for idx in 1..<dates.count {
            let dayStart = calendar.startOfDay(for: dates[idx])
            if dayStart == currentStart {
                currentIndices.append(idx)
            } else {
                groups.append(DayGroup(dayStart: currentStart, indices: currentIndices))
                currentStart = dayStart
                currentIndices = [idx]
            }
        }
        groups.append(DayGroup(dayStart: currentStart, indices: currentIndices))
        return groups
    }

    // MARK: - Tête de groupe

    /// Le strict nécessaire pour décider qu'une rangée ouvre un groupe.
    struct GroupCandidate: Equatable, Sendable {
        let senderId: String
        /// Un message SYSTÈME porte l'identifiant de la personne qu'il
        /// concerne — l'avis d'arrivée est écrit avec l'arrivant pour auteur
        /// (`packages/shared/utils/join-notice.ts`).
        let isSystem: Bool
        let createdAt: Date
    }

    /// La rangée ouvre-t-elle un groupe ? Elle porte alors son identité
    /// complète : avatar, nom et heure.
    ///
    /// Décider sur le seul `senderId` faisait suivre la première vraie bulle
    /// d'un nouveau venu dans le groupe de sa propre annonce d'arrivée, avec
    /// le même identifiant — et la rangée perdait ses trois marqueurs d'un
    /// coup. Un message système n'est pas une prise de parole : il forme
    /// toujours son propre groupe et ne continue jamais celui d'un voisin.
    ///
    /// **Un silence de trois minutes rompt la suite** (#25144, décision du
    /// porteur) : un même auteur, le même jour, ne forme plus une suite quand
    /// `silenceWindow` sépare deux messages voisins. La fenêtre se mesure du
    /// message PRÉCÉDENT au suivant, jamais depuis la tête de la suite.
    ///
    /// Miroirs de cette règle, dont la loi écrite est
    /// `packages/shared/utils/message-grouping.ts` — toute évolution touche les
    /// trois : `MessageGroupingLaw` côté Android et `apps/web/src/lib/grouping.ts`
    /// côté web. Ses vecteurs communs sont rejoués par
    /// `MessageGroupingVectorTests`.
    static func isGroupHead(
        previous: GroupCandidate?,
        current: GroupCandidate,
        calendar: Calendar = .current
    ) -> Bool {
        guard let previous else { return true }
        return !continues(previous, current, calendar: calendar)
    }

    /// La rangée ferme-t-elle un groupe ?
    ///
    /// En mode Bulles, c'est le DERNIER message d'une suite qui porte
    /// l'identité — `BubbleStandardLayout.showIdentityBar` s'accroche à
    /// `isLastInGroup`, et l'espacement bas s'y accroche aussi. Tête et queue
    /// partagent volontairement la même continuité : deux prédicats séparés
    /// dériveraient l'un de l'autre à la première évolution.
    static func isGroupTail(
        current: GroupCandidate,
        next: GroupCandidate?,
        calendar: Calendar = .current
    ) -> Bool {
        guard let next else { return true }
        return !continues(current, next, calendar: calendar)
    }

    // MARK: - Le silence qui rompt une suite

    /// Le silence qui rompt une suite : trois minutes (#25144, décision du
    /// porteur). Miroir de `GROUP_SILENCE_WINDOW_MS`
    /// (`packages/shared/utils/message-grouping.ts`).
    ///
    /// `nonisolated` : la Rivière (`RiverLaneResolver`, loi pure hors de
    /// l'acteur principal) lit LA MÊME fenêtre. Une seconde constante chez elle
    /// ferait deux silences dont le premier à bouger rendrait la rangée plate et
    /// la Rivière en désaccord sur la tête d'une suite.
    nonisolated static let silenceWindow: TimeInterval = 3 * 60

    /// L'écart entre deux messages voisins tient-il dans la fenêtre ?
    ///
    /// L'écart se compare en millisecondes ENTIÈRES — `Date` porte des
    /// fractions de seconde, et deux messages écartés de 180 000 ms pile
    /// peuvent s'y lire 179,99999988 s : comparé en secondes flottantes, le
    /// silence n'aurait pas rompu la suite que la loi rompt. La borne est
    /// EXCLUE : à `silenceWindow` pile, la suite se rompt. Un écart NÉGATIF
    /// (l'horloge du téléphone devance celle du serveur : un envoi en attente,
    /// daté localement, suit un message daté par le serveur) ne rompt pas —
    /// c'est un décalage d'horloge, pas un silence.
    nonisolated static func isWithinSilenceWindow(gapMilliseconds: Double) -> Bool {
        gapMilliseconds.rounded() < silenceWindow * 1000
    }

    /// Deux rangées voisines appartiennent-elles à la même suite ?
    ///
    /// Un message système n'est pas une prise de parole : il n'entre dans
    /// aucune suite, ni comme prédécesseur ni comme successeur. Deux
    /// expéditeurs sans identifiant ne sont pas la même personne. Une suite ne
    /// traverse jamais minuit du calendrier du lecteur, et ne survit pas à un
    /// silence de `silenceWindow`.
    private static func continues(
        _ earlier: GroupCandidate,
        _ later: GroupCandidate,
        calendar: Calendar
    ) -> Bool {
        if earlier.isSystem || later.isSystem { return false }
        guard !earlier.senderId.isEmpty, earlier.senderId == later.senderId else { return false }
        guard calendar.isDate(earlier.createdAt, inSameDayAs: later.createdAt) else { return false }
        return isWithinSilenceWindow(gapMilliseconds: later.createdAt.timeIntervalSince(earlier.createdAt) * 1000)
    }
}
