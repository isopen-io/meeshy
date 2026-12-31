import Foundation
import Combine
import UIKit
import MeeshySDK
import MeeshyUI
import os

// MARK: - Mark as Read / Received

extension ConversationViewModel {
    /// - Parameter messageIds: identifiants SERVEUR des messages RÉELLEMENT
    ///   affichés, remontés par l'observateur de visibilité. `nil` signifie
    ///   « appelant non informé » et laisse le gateway sur son repli
    ///   historique par fenêtre temporelle, qui sur-déclare.
    ///   Rapporter dix messages sur deux cents ne veut pas dire que la
    ///   conversation est lue — le badge ne tombe donc PAS sur un lot
    ///   quelconque. Il tombe quand le lot contient le message le PLUS RÉCENT :
    ///   à cet instant l'utilisateur n'a plus de retard, et c'est exactement ce
    ///   que compte le badge.
    ///   Voir `docs/superpowers/specs/2026-07-24-read-exactness-design.md`.
    /// - Parameter visibleIds: ce que la surface MONTRE, distinct de ce qu'elle
    ///   a vu assez longtemps (#3902). Vide ⇒ règle d'avant, à l'identique.
    func markAsRead(messageIds: [String]? = nil, visibleIds: [String] = []) {
        afterReadVisit.note(displayed: (messageIds ?? []) + visibleIds, among: messages) // vu, même en REGARD (#18556)
        consumeAfterReadOnExit(late: true)
        guard startupDependencies.readGate.marksReading else { return }
        #if DEBUG
        VitrineRendu.shared.conversationAffichee(self, visibles: visibleIds)
        #endif
        let caughtUpId = caughtUpMessageId(seen: messageIds, visible: visibleIds)
        if caughtUpId == nil, let messageIds { notePartialRead(seen: messageIds) }
        sendReadReceipt(messageIds: messageIds, caughtUpId: caughtUpId)
    }

    /// Rattrapage HORS mode Bulles — Résumé Vivant, Rivière (#3901). Ces deux
    /// modes ne rendent JAMAIS chaque bulle individuellement
    /// (`MessageListViewController.rendersThread` est faux pour eux), donc
    /// n'alimentent aucun `seenIds` : `markAsRead(messageIds:)` seul ne peut
    /// structurellement jamais y faire avancer le curseur serveur, quel que
    /// soit le nombre de fois où l'utilisateur rouvre la conversation — d'où
    /// un badge bloqué à vie au-delà du seuil de 25 non-lus.
    /// La preuve de consultation y est DIFFÉRENTE (Résumé affiché jusqu'au
    /// bout, Rivière stabilisée au présent) et vient de l'appelant plutôt que
    /// d'un lot `seen` — ce rattrapage avance donc directement le curseur
    /// jusqu'au dernier message CONNU DU SERVEUR, sans jamais passer par
    /// `seen.contains(newest)`. Comme en mode Bulles, seul le CURSEUR bouge :
    /// aucun `MessageStatusEntry.readAt` individuel n'est gelé pour un
    /// message que le lecteur n'a pas vu bulle par bulle.
    func markCaughtUpFromSummaryOrRiver() {
        afterReadVisit.noteAll(among: messages)
        consumeAfterReadOnExit(late: true) // la sortie du Résumé rattrape APRÈS la porte (#18556)
        guard startupDependencies.readGate.marksReading else { return }
        // Marquée non lue à l'instant (iPad, depuis la liste) : la sortie ne rattrape pas — elle effacerait la pastille.
        guard !ExplicitUnreadMarks.consume(conversationId) else { return }
        guard !hasNewerMessages, let newest = newestServerMessageId() else { return }
        lastCaughtUpMessageId = newest
        sendReadReceipt(messageIds: nil, caughtUpId: newest)
    }

    private func sendReadReceipt(messageIds: [String]?, caughtUpId: String?) {
        // Résolu ICI, pas au moment de l'envoi : la file d'attente peut partir
        // longtemps après, et une traduction arrivée entre-temps ne change pas
        // ce que le lecteur avait sous les yeux. En bout en bout, elle ne se dit pas (#26121).
        let languages = endToEndSealer.requiresSeal ? nil : messageIds.map { splitConsumedLanguages(for: $0) }
        collaborators.readReceipts.send(
            conversationId: conversationId, messageIds: messageIds, caughtUpId: caughtUpId, languages: languages
        )
    }

    /// La LOI vit dans `ConversationCatchUpLaw`, pure et interrogeable sans ce
    /// modèle ; ce site lui fournit l'état et retient ce qu'elle rend.
    func caughtUpMessageId(seen: [String]?, visible: [String]) -> String? {
        let id = ConversationCatchUpLaw.caughtUpId(
            newestServerId: newestServerMessageId(),
            windowIsAtTip: !hasNewerMessages,
            seen: seen,
            visible: visible,
            memoized: lastCaughtUpMessageId
        )
        if let id { lastCaughtUpMessageId = id }
        return id
    }

    /// Le message le plus récent que le SERVEUR connaît : une bulle
    /// optimiste qu'on vient d'envoyer ne porte pas encore d'ObjectId, et
    /// l'annoncer comme borne de curseur ferait rejeter le corps entier.
    /// Partagé par `caughtUpMessageId(seen:)` et
    /// `markCaughtUpFromSummaryOrRiver()`.
    private func newestServerMessageId() -> String? {
        messages.reversed().lazy
            .map({ self.serverId(for: $0.id) })
            .first(where: { Self.isServerMessageId($0) })
    }

    /// Un ObjectId MongoDB : 24 caractères hexadécimaux. Le gateway valide le
    /// corps de `mark-read` avec ce format et rejette tout le lot sinon.
    nonisolated static func isServerMessageId(_ id: String) -> Bool {
        id.count == 24 && id.allSatisfy(\.isHexDigit)
    }

    /// L'accusé de remise d'une ouverture. Inutile quand la passerelle marque elle-même ce qu'elle livre
    /// (`marksDeliveredItself`, #26650) : la lecture de la fenêtre pose le curseur.
    func markAsReceived() {
        if !messageSocket.marksDeliveredItself { commands.markAsReceived() }
        receivedMediaAutoSaver.consider(messages)
    }
}
