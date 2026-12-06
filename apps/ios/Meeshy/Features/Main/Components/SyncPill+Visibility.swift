import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

extension SyncPill {
    // MARK: - Pilotage de la visibilité et de l'accent

    /// Une entrée PERSISTANTE (hors-ligne, reconnexion, échec) garde la
    /// pastille affichée : l'utilisateur doit la voir tant que l'état dure.
    /// Les entrées transitoires (synchro, frappe, envoi) s'effacent au repos.
    private var entriesHavePersistentState: Bool {
        entries.contains { $0.dotStyle == .warning || $0.dotStyle == .error }
    }

    func handleEntriesChange() {
        let currentIDs = Set(entries.map(\.id))
        let newIDs = currentIDs.subtracting(seenEntryIDs)
        seenEntryIDs = currentIDs

        if entries.isEmpty {
            hideSettle.cancel()
            isVisible = false
            return
        }

        // La pastille porte l'annonce de frappe, et elle enfle pour
        // le dire. L'île se tait pour la frappe : elle sert encore la qualité
        // d'appel dégradée, montée par `CallView`.
        if !newIDs.isEmpty { isVisible = true }
        emphasizeIfTypingStarted(among: entries.filter { newIDs.contains($0.id) })
        scheduleAutoHide()
    }

    /// **L'accent du début de frappe** : la pastille enfle, tient, puis
    /// revient à sa taille.
    ///
    /// Ne se joue que sur une entrée de frappe NEUVE — une frappe qui continue
    /// garde son identifiant `typing.<conv>` et ne repasse donc pas ici. C'est
    /// `TypingAnnouncementLaw` qui tranche laquelle, pour que « seule une
    /// frappe s'annonce » reste jouable sans écran.
    private func emphasizeIfTypingStarted(among newEntries: [SyncPillEntry]) {
        guard !reduceMotion else { return }
        guard TypingAnnouncementLaw.announcement(among: newEntries) != nil else { return }

        emphasisSettle.cancel()
        withAnimation(.spring(response: TypingAnnouncementLaw.emphasisRiseDuration,
                              dampingFraction: 0.6)) {
            isEmphasizing = true
        }

        emphasisSettle.arm(
            after: TypingAnnouncementLaw.emphasisRiseDuration
                + TypingAnnouncementLaw.emphasisHoldDuration
        ) {
            withAnimation(.spring(response: TypingAnnouncementLaw.emphasisFallDuration,
                                  dampingFraction: 0.8)) {
                isEmphasizing = false
            }
        }
    }

    /// Programme l'effacement au repos. Un état persistant l'annule et
    /// garde la pastille affichée. One-shot borné (jamais `repeatForever`).
    func scheduleAutoHide() {
        hideSettle.cancel()
        if entriesHavePersistentState {
            isVisible = true
            return
        }
        hideSettle.arm(after: Self.idleHideDelay) {
            isVisible = false
        }
    }
}
