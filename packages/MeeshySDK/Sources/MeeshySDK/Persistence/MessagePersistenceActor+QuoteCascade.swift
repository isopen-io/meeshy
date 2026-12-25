import Foundation
import GRDB

// MARK: - Une réponse quitte la BASE avec ce qu'elle cite (#10433)

extension MessagePersistenceActor {

    /// **Purge les réponses que la mort de `deadIds` emporte** — la moitié
    /// persistante de `QuoteCascade` : sans elle, la réponse d'un éphémère mort
    /// restait sur le disque et revenait au fil dès que le message cité sortait
    /// de la fenêtre chargée (plus rien ne disait qu'elle devait mourir).
    ///
    /// Part :
    /// - toute ligne qui CITE un message de `deadIds`, transitivement sur
    ///   `QuoteCascade.maxDepth` maillons, comme la remontée de la passerelle :
    ///   la mort de ce qu'elle cite est ATTEINTE, la sienne aussi ;
    /// - toute ligne de `deadIds` dont la chaîne citée est déjà morte chez ce
    ///   lecteur — une réponse à VUE UNIQUE, non éphémère, à une flamme-œil
    ///   consommée part, au lieu de rester « Message supprimé » sous le
    ///   `message:expired` de la cascade serveur.
    ///
    /// `deadIds` doivent être MORTS pour ce lecteur (combustion menée à son
    /// terme, `message:expired`) : c'est ce qui rend la purge définitive sans
    /// mentir. Les tables filles suivent (`purgeMessages`).
    ///
    /// **Les morts perdent aussi leurs traductions** (`MessageContentErasure`) : c'est le SEUL site qui voit la mort
    /// d'un éphémère constatée par ce lecteur (combustion menée à son terme, `message:expired`) — un éphémère après
    /// lecture n'a pas d'`expiresAt` servi tant que son décompte n'a pas démarré, donc le balayage par échéance
    /// (`deleteExpiredEphemeral`) ne le voit jamais, et la loi (`MessageEnrichmentLaw`) gardait sa traduction.
    ///
    /// **Un message au bout de sa durée de vie n'emporte personne** (#26334) : ses réponses restent, sans citation
    /// (`QuoteCascadeRows`).
    ///
    /// - Returns: les identifiants locaux purgés.
    @discardableResult
    public func purgeQuoteCascade(
        fromDead deadIds: [String],
        ledger: EphemeralReceiptRecording = EphemeralReceiptLedger.shared,
        now: Date = Date()
    ) async throws -> [String] {
        guard !deadIds.isEmpty else { return [] }
        let outcome = try await dbWriter.write { [departures] db in
            for id in deadIds { try MessageContentErasure.eraseTranslations(id, in: db) }
            let outcome = try QuoteCascadeRows.settle(deadIds: deadIds, in: db, ledger: ledger, now: now)
            departures.note(outcome.departed)
            return outcome
        }
        if !outcome.releasedIn.isEmpty { postMessageStoreRefresh(conversationIds: outcome.releasedIn) }
        guard !outcome.doomed.isEmpty else { return [] }
        try await purgeMessages(ids: outcome.doomed)
        return outcome.doomed
    }
}
