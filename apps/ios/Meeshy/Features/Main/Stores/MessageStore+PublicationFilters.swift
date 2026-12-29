import Foundation
import Combine
import os
import MeeshySDK

extension MessageStore {
    /// **Retire les éphémères morts DEPUIS la dernière publication** (#8382).
    ///
    /// `publishUnchecked` ne pose la question qu'à une écriture : un éphémère
    /// qui échoit à l'écran n'en provoque aucune. L'hôte appelle ce point à la
    /// fin de la combustion ; sans mort, rien n'est publié.
    func dropGoneEphemerals() {
        let kept = Self.keepingBurning(
            { ExpiredEphemeralRow.living($0) }, of: messages, burning: burning, shown: [],
            freshlyDead: { _ in false }
        ).kept
        guard kept.count != messages.count else { return }
        publishUnchecked(records: kept, mergeInMemory: false)
    }

    /// Les lignes vivantes, plus celles qui brûlent ou viennent de mourir à
    /// l'écran ; ces dernières sont rendues à l'hôte HORS de la publication —
    /// il mute son propre état, et une mutation réentrante pendant une
    /// publication est le défaut que `EphemeralExpiryCoordinator` documente.
    func keptThroughBurning(_ records: [MessageRecord]) -> [MessageRecord] {
        let outcome = Self.keepingBurning(
            { ExpiredEphemeralRow.living($0) }, of: records, burning: burning, shown: messages,
            freshlyDead: { ExpiredEphemeralRow.deathInstant($0).map { EphemeralBurn.isFreshDeath(at: $0, now: Date()) } ?? false }
        )
        if !outcome.ignite.isEmpty {
            let ignite = outcome.ignite
            Task { @MainActor [weak self] in self?.onFreshlyDead?(ignite) }
        }
        return outcome.kept
    }

    struct BurnOutcome: Equatable {
        let kept: [MessageRecord]
        /// Les lignes gardées parce qu'elles viennent de mourir sous les yeux
        /// du lecteur, et que l'hôte doit allumer.
        let ignite: [String]
    }

    /// Les lignes vivantes, PLUS celles qui brûlent, PLUS celles qui étaient
    /// affichées (`shown`) et viennent de mourir — dans l'ordre d'origine. Une
    /// ligne qui vient de mourir est rendue dans sa forme AFFICHÉE (celle de
    /// `shown`), pas dans sa forme relue : la base porte déjà `deletedAt` et
    /// un contenu vidé, et c'est le texte qu'on voit brûler, pas une pierre
    /// tombale.
    static func keepingBurning(_ living: ([MessageRecord]) -> [MessageRecord],
                               of records: [MessageRecord], burning: Set<String>,
                               shown: [MessageRecord], freshlyDead: (MessageRecord) -> Bool) -> BurnOutcome {
        let alive = Set(living(records).map(\.localId))
        guard alive.count != records.count || !burning.isEmpty else { return BurnOutcome(kept: records, ignite: []) }
        let shownById = Dictionary(shown.map { ($0.localId, $0) }, uniquingKeysWith: { a, _ in a })
        var ignite: [String] = []
        let kept = records.compactMap { record -> MessageRecord? in
            if alive.contains(record.localId) { return record }
            let id = record.serverId ?? record.localId
            if burning.contains(record.localId) || burning.contains(id) { return shownById[record.localId] ?? record }
            guard let previous = shownById[record.localId], freshlyDead(record) else { return nil }
            ignite.append(id)
            return previous
        }
        return BurnOutcome(kept: kept, ignite: ignite)
    }

    /// `true` quand publier `records` rendrait EXACTEMENT le tableau déjà
    /// affiché — auquel cas la publication n'a rien à dire et tout à coûter.
    ///
    /// Deux formes, et la seconde n'est pas une commodité :
    /// 1. lecture ÉGALE au tableau affiché — le cas de l'ouverture, où deux
    ///    chemins lisaient la même fenêtre ;
    /// 2. lecture PLAFONNÉE (temps réel ancré) égale à la QUEUE du tableau
    ///    affiché. La fusion protectrice y préserve le préfixe manquant, donc
    ///    le résultat serait `messages` à l'identique. Sans cette forme, une
    ///    fenêtre profonde republierait à chaque événement — le plafond aurait
    ///    économisé l'E/S SQLite pour redonner le O(n) au rendu.
    ///
    /// Sous-ensemble strict SANS fusion (remplacement sec) : la troncature est
    /// réelle et DOIT être publiée — d'où la garde `mergeInMemory` + `.latest`.
    func publishWouldBeNoOp(records: [MessageRecord], mergeInMemory: Bool) -> Bool {
        if records == messages { return true }
        guard mergeInMemory, windowMode == .latest, records.count < messages.count
        else { return false }
        // `elementsEqual` sur la TRANCHE, jamais `Array(...)` : matérialiser la
        // queue allouait — et détruisait — un tableau de jusqu'à 500 structs à
        // chaque appel, sur le MainActor, au moment précis du défilement. La
        // forme 2 étant le chemin NOMINAL d'une fenêtre ancrée profonde, ce
        // coût se payait à chaque accusé de lecture, chaque réaction, chaque
        // tick d'outbox. La comparaison est paresseuse et s'arrête au premier
        // écart.
        return records.elementsEqual(messages.suffix(records.count))
    }

    /// Collapses physical rows that share a server id down to a single survivor.
    /// Under a write-ordering race the persistence reconcile can leave two GRDB
    /// rows for one logical message — the optimistic row (localId = client cid,
    /// serverId backfilled by `serverAck`) plus a second server-mirror row
    /// (localId == serverId) inserted because the 4-way match missed. The
    /// diffable list keys on localId, so both render: the "message en double".
    ///
    /// Keeps the optimistic/tracked row (localId != serverId) so the diffable
    /// identity and the send flow's cid tracking survive — matching the
    /// successful-reconcile outcome. Rows without a serverId (un-acked) are
    /// distinct messages and never merged; survivor order is preserved.
    static func collapsingDuplicateServerIds(_ records: [MessageRecord]) -> [MessageRecord] {
        // Fast path: bail out unless a serverId actually repeats.
        var seen = Set<String>()
        var hasCollision = false
        for record in records {
            guard let serverId = record.serverId else { continue }
            if !seen.insert(serverId).inserted { hasCollision = true; break }
        }
        guard hasCollision else { return records }

        // Per serverId, elect the survivor: prefer the row whose localId differs
        // from the serverId (the optimistic/tracked row), else keep the first.
        var survivorLocalId: [String: String] = [:]
        for record in records {
            guard let serverId = record.serverId else { continue }
            if let current = survivorLocalId[serverId] {
                if current == serverId, record.localId != serverId {
                    survivorLocalId[serverId] = record.localId
                }
            } else {
                survivorLocalId[serverId] = record.localId
            }
        }

        return records.filter { record in
            guard let serverId = record.serverId else { return true }
            return survivorLocalId[serverId] == record.localId
        }
    }
}
