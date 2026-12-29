import Foundation
import MeeshyE2EE
import MeeshySDK
import os

/// Le texte d'un envoi, scellé ou laissé en clair selon le RÉGIME de la
/// conversation (#11379, directives #9224 et #9229).
///
/// Dans une conversation chiffrée de bout en bout, le texte part sous
/// libsignal (#3707, spec E2EE libsignal iOS/macOS § 4) : une enveloppe par appareil du
/// correspondant et de mes autres appareils approuvés, un 409 Sesame qui
/// rechiffre. Rien ne quitte l'appareil en clair : sans appareil chiffrant chez
/// le correspondant, pour un contenu que l'appareil ne sait pas encore chiffrer,
/// hors ligne (la file durable ne garde que du clair) ou pour une édition,
/// l'envoi est REFUSÉ avant tout transport. La bulle optimiste reste au fil, en
/// échec et renvoyable, et l'interface dit pourquoi. Le refus serveur (#11216)
/// n'est qu'un second verrou.
///
/// Hors E2EE, le texte part en clair, même vers un pair qui a une session : le
/// chiffrement suit le régime, jamais l'opportunité — la passerelle refuse un
/// chiffré dans une conversation en clair (#12562), et ses fonctions serveur
/// (traduction, transcription) y ont besoin du texte.
struct EndToEndSendSealer {
    let conversationId: String
    let encryptionModes: [String?]
    let isDirect: Bool
    let peerUserId: String?
    let senderUserId: String
    let endToEnd: any EndToEndMessagingProviding
    /// L'époque du régime appris (#12522), déclarée par l'envoi scellé.
    var regimeEpoch: Int?
    /// Le dernier statut servi ne dit pas le bout en bout d'une conversation
    /// que cet appareil a vue chiffrée (#12987) : rien ne part.
    var servedWithoutEndToEnd = false
    /// Un tête-à-tête HYBRIDE (#14369) : le clair part, et la couche appareil
    /// libsignal l'accompagne (`HybridDeviceLayerSender`).
    var hybridDeviceLayer = false
    /// Le régime a changé côté serveur : le fil le relit, et dit si le serveur
    /// sert désormais sans bout en bout une conversation vue chiffrée.
    var onRegimeStale: @MainActor () async -> Bool = { false }
    var toast: any FeedbackToastSurfacing = FeedbackToastManager.shared
    /// Un pair sans appareil chiffré : le texte part dans le tête-à-tête
    /// lisible de la paire, jamais en clair ici (#20074). `nil` hors direct.
    var readableRedirect: EndToEndReadableRedirect?
    /// Ce que l'app sait des pairs sans appareil chiffré : le refus le confirme.
    var peerDeviceReach: EndToEndPeerDeviceReach?
    /// La ligne de liste annonçait déjà l'envoi (« Vous : … ») : elle revient au
    /// dernier message réel quand la bulle part ailleurs (#20074).
    var withdrawListPreview: @MainActor (_ localId: String) async -> Void = { _ in }

    var requiresSeal: Bool {
        EndToEndSendGate.requiresSeal(conversationEncryptionModes: encryptionModes)
    }

    /// L'édition d'un message chiffré n'a pas encore d'enveloppe (#12541).
    var editRefusal: EndToEndSendRefusal? { requiresSeal ? .editUnsealable : nil }

    /// Un message envoyé chiffré reste chiffré à jamais (#12881, spec § 5.2) :
    /// son clair déchiffré sur l'appareil ne part pas en clair.
    func editRefusal(for message: Message?) -> EndToEndSendRefusal? {
        if let message, message.isEncrypted || message.isContentDecryptedOnDevice { return .sealedMessageUneditable }
        return editRefusal
    }

    /// Une pièce EN CLAIR se téléverse avant même que le message parte : en
    /// E2EE, elle ne se téléverse pas — seule la voie chiffrée sur l'appareil
    /// (`AttachmentSendRunner.runSealed`, #10789) y fait partir des pièces.
    var pieceRefusal: EndToEndSendRefusal? { requiresSeal ? .contentUnsealable : nil }

    /// Hors ligne, rien de chiffré ne peut attendre dans l'outbox.
    func offlineRefusal(for outgoing: OutgoingMessage) -> EndToEndSendRefusal? {
        guard requiresSeal else { return nil }
        return sealRefusal(for: outgoing) ?? .outboxUnsealable
    }

    /// Ce qui interdit de sceller QUOI QUE CE SOIT ici (groupe, pair inconnu), jugé avant de chiffrer une pièce.
    var recipientRefusal: EndToEndSendRefusal? {
        sealRefusal(for: OutgoingMessage(
            conversationId: ConversationID(conversationId), content: "·", relation: .none, attachments: .none
        ))
    }

    /// Ce qui interdit de sceller cet envoi avant toute tentative.
    func sealRefusal(for outgoing: OutgoingMessage) -> EndToEndSendRefusal? {
        if servedWithoutEndToEnd { return .servedWithoutEndToEnd }
        if let refusal = EndToEndSendGate.refusal(for: outgoing, isDirect: isDirect, peerUserId: peerUserId) { return refusal }
        if let ref = outgoing.sticker?.ref, !E2EEContent.isSealable(ref, revision: outgoing.stickerRevision) {
            return .contentUnsealable
        }
        if let place = outgoing.location, E2EESealedPlace(place) == nil { return .contentUnsealable }
        return senderUserId.isEmpty ? .recipientUnsealable : nil
    }

    /// Le clair d'une conversation qui n'est pas chiffrée. Ne touche aucun transport.
    func plaintext(_ outgoing: OutgoingMessage, context: SendAttemptContext, wireEffectFlags: UInt32?) -> SealedOutgoingPayload {
        let content: String? = outgoing.text.isEmpty ? nil : outgoing.text
        let request = outgoing.wireRequest(
            content: content, isEncrypted: false, encryptionMode: nil,
            context: context, wireEffectFlags: wireEffectFlags
        )
        return SealedOutgoingPayload(request: request, content: content, isEncrypted: false)
    }

    /// Ce que libsignal chiffre : le texte, sa langue, le message cité, les
    /// pointeurs des pièces chiffrées sur l'appareil (#10789), et la
    /// conversation et l'identifiant client qui lient le chiffré à sa place.
    /// Un sticker scellé (#23431) y met sa référence et, pour un pack,
    /// l'empreinte du manifeste cité ; le texte est alors son repli. Des pièces
    /// ou un lieu y mettent aussi ce qu'un lecteur antérieur affiche à leur place.
    /// Chaque pièce y dit sa protection, « rien » compris (#26446) : ce site est le
    /// seul par où un pointeur part, envoi, renvoi et pointeur gardé confondus.
    /// L'origine déclarée du texte y voyage aussi (D8, #22890) : c'est le seul
    /// endroit où `suggested` part d'une conversation chiffrée.
    func content(of outgoing: OutgoingMessage, context: SendAttemptContext) -> E2EEContent {
        let place = outgoing.location.flatMap(E2EESealedPlace.init)
        let written = outgoing.text.isEmpty ? nil : outgoing.text
        let protection = E2EEAttachmentProtection(context.intent)
        let notice = (outgoing.attachments.sealed ?? []).isEmpty ? nil : String(
            localized: "conversation.e2ee.attachmentFallback",
            defaultValue: "Pièce jointe chiffrée : ouvrez-la dans l’application Meeshy à jour.", bundle: .main
        )
        return E2EEContent(
            text: written, language: context.language, replyTo: outgoing.relation.replyToId,
            conversationId: conversationId, clientMessageId: context.clientMessageId.rawValue, sentAt: context.startedAt,
            sticker: outgoing.sticker?.ref, stickerRevision: outgoing.stickerRevision,
            storyReplyTo: outgoing.relation.storyReplyToId, origin: outgoing.declaredOrigin,
            attachments: outgoing.attachments.sealed?.map { $0.carrying(protection) }, location: place,
            fallbackText: [written, notice, place?.fallbackText].compactMap { $0 }.joined(separator: "\n")
        )
    }

    /// Range le clair de MON envoi dans le coffre AVANT que sa ligne optimiste
    /// ne naisse (#12999) : la ligne, le cache du fil et l'aperçu de liste ne
    /// portent que le littéral, et la bulle, la ligne de liste et le renvoi
    /// d'un échec relisent le clair ici, sous l'identifiant client. `false` :
    /// le coffre ne l'a pas pris (session fermée, autre compte) et rien ne part,
    /// faute de quoi le message partirait sans clair que cet appareil relise.
    func keep(_ outgoing: OutgoingMessage, context: SendAttemptContext) async -> Bool {
        await endToEnd.remember(content(of: outgoing, context: context), from: senderUserId, as: [context.clientMessageId.rawValue])
    }

    private static func relation(of draft: OptimisticMediaDraft) -> MessageRelation {
        if let story = draft.storyReplyToId { return .storyReply(to: StoryID(story), reference: nil) }
        return draft.replyToId.map { .reply(to: MessageID($0), citing: nil) } ?? .none
    }

    /// La légende (ou le texte, ou le lieu) d'une bulle POSÉE avant que ses
    /// pièces ne soient scellées : l'envoi réécrira ce clair avec ses pointeurs.
    func keep(_ draft: OptimisticMediaDraft) async -> Bool {
        let outgoing = OutgoingMessage(
            conversationId: ConversationID(conversationId), content: draft.content,
            relation: Self.relation(of: draft),
            attachments: .none, protection: draft.protection, originalLanguage: draft.originalLanguage, location: draft.location
        )
        return await keep(outgoing, context: SendAttemptContext(
            clientMessageId: MessageID(draft.tempId), startedAt: Date(), intent: draft.protection,
            language: draft.originalLanguage, reusesExistingRow: false
        ))
    }

    /// Les pointeurs que le coffre garde pour cet envoi ; `[]` s'il n'a pas scellé ses pièces.
    func keptPointers(of messageId: String) async -> [E2EEAttachmentPointer] {
        guard case .readable(let kept, _)? = await endToEnd.plaintexts(for: [messageId], as: senderUserId)[messageId] else { return [] }
        return kept.attachments ?? []
    }

    /// Avant la ligne optimiste d'une conversation chiffrée : le clair au coffre,
    /// ou l'échec lisible s'il n'a pas pu y être rangé (rien ne part, aucune bulle).
    func keepBeforeStaging(
        _ outgoing: OutgoingMessage, context: SendAttemptContext, coordinator: any ConversationSendCoordinatorProviding
    ) async -> SendFailure? {
        guard requiresSeal, !(await keep(outgoing, context: context)) else { return nil }
        return await refuse(.sessionUnavailable, localId: context.clientMessageId.rawValue, coordinator: coordinator)
    }

    /// Un envoi chiffré se renvoie depuis le clair du coffre (#12999), jamais
    /// depuis le littéral d'une ligne dont le clair manque : `true` s'il est refusé.
    func refusesReplay(of failed: Message, coordinator: any ConversationSendCoordinatorProviding) async -> Bool {
        guard requiresSeal, !failed.isContentDecryptedOnDevice else { return false }
        _ = await refuse(.sessionUnavailable, localId: failed.id, coordinator: coordinator)
        return true
    }

    /// Ce que « Réessayer » renvoie : dans une conversation chiffrée, le clair du
    /// COFFRE rangé sous l'identifiant client (texte, sticker scellé et empreinte
    /// de son manifeste, #23431) ; sinon, ou sans clair rangé, la ligne.
    func replay(of failed: Message) async -> OutgoingMessage {
        guard requiresSeal,
              case .readable(let sealed, _)? = await endToEnd.plaintexts(for: [failed.id], as: senderUserId)[failed.id]
        else { return FailedMessageReplay.outgoing(of: failed, conversationId: conversationId) }
        return FailedMessageReplay.outgoing(of: failed, conversationId: conversationId, sealed: sealed)
    }

    /// Scelle pour chaque appareil, remet par `emit`, et range le clair de MON
    /// message sur cet appareil — sous son identifiant client d'abord (l'écho
    /// du serveur peut précéder la réponse), sous son identifiant serveur ensuite.
    /// L'envoi chiffré entier : refus préalable, départ, scellement et remise,
    /// puis l'acquittement, le refus lisible ou la reprise (sans repli ni file).
    func send(
        _ outgoing: OutgoingMessage,
        context: SendAttemptContext,
        wireEffectFlags: UInt32?,
        coordinator: any ConversationSendCoordinatorProviding,
        hooks: EndToEndSendHooks
    ) async -> Result<SentMessageReceipt, SendFailure> {
        let localId = context.clientMessageId.rawValue
        if let refusal = sealRefusal(for: outgoing) {
            return .failure(await refuse(refusal, localId: localId, coordinator: coordinator))
        }
        hooks.departed()
        switch await deliver(outgoing, context: context, wireEffectFlags: wireEffectFlags, emit: hooks.emit) {
        case .delivered(let receipt):
            if let peerUserId { peerDeviceReach?.confirmReachable(peerUserId) }
            await hooks.acknowledged(receipt)
            return .success(receipt)
        case .refused(let refusal):
            if let receipt = await redirected(refusal, outgoing, context: context, wireEffectFlags: wireEffectFlags, coordinator: coordinator) {
                return .success(receipt)
            }
            return .failure(await refuse(refusal, localId: localId, coordinator: coordinator))
        case .transportFailed(let error):
            return await hooks.recover(error)
        }
    }

    /// #20074 — un pair sans appareil chiffré : le texte part dans le
    /// tête-à-tête lisible, qui s'ouvre ; la bulle et son clair quittent le
    /// fil chiffré. `nil` : tout autre refus, ou une redirection qui échoue,
    /// et l'appelant garde la bulle en échec. Un pair qui a DÉJÀ chiffré
    /// (`recipientDevicesUnreachable`, #20181) ne redirige jamais de lui-même :
    /// le bandeau paraît, et son geste « Écrire sans chiffrement » décide.
    func redirected(
        _ refusal: EndToEndSendRefusal,
        _ outgoing: OutgoingMessage,
        context: SendAttemptContext,
        wireEffectFlags: UInt32?,
        coordinator: any ConversationSendCoordinatorProviding
    ) async -> SentMessageReceipt? {
        if refusal == .recipientDevicesUnreachable, let peerUserId { peerDeviceReach?.confirmUnreachable(peerUserId) }
        guard refusal == .recipientWithoutEncryptedDevice else { return nil }
        if let peerUserId { peerDeviceReach?.confirmWithoutDevice(peerUserId) }
        guard let readableRedirect,
              let receipt = await readableRedirect.deliver(outgoing, context: context, wireEffectFlags: wireEffectFlags)
        else { return nil }
        let localId = context.clientMessageId.rawValue
        await coordinator.withdraw(localId: localId)
        await withdrawListPreview(localId)
        _ = await endToEnd.erase([localId], as: senderUserId)
        return receipt
    }

    func deliver(
        _ outgoing: OutgoingMessage,
        context: SendAttemptContext,
        wireEffectFlags: UInt32?,
        emit: @escaping @MainActor @Sendable (SealedOutgoingPayload) async throws -> SentMessageReceipt
    ) async -> EndToEndDelivery {
        guard let peerUserId else { return .refused(.recipientUnsealable) }
        let content = content(of: outgoing, context: context)
        guard await endToEnd.remember(content, from: senderUserId, as: [context.clientMessageId.rawValue]) else {
            return .refused(.sessionUnavailable)
        }
        do {
            let receipt = try await endToEnd.deliver(content, from: senderUserId, to: peerUserId) { sealed in
                let request = outgoing.libsignalWireRequest(
                    context: context, wireEffectFlags: wireEffectFlags, senderDeviceId: sealed.senderDeviceId,
                    envelopes: sealed.envelopes, unapprovedOwnDevices: sealed.unapprovedOwnDevices,
                    regimeEpoch: regimeEpoch
                )
                do {
                    return try await emit(SealedOutgoingPayload(request: request, content: nil, isEncrypted: true))
                } catch let error as MeeshyError {
                    if case .rejected(let rejection) = error, let mismatch = rejection.e2eeMismatch { throw mismatch }
                    throw error
                }
            }
            if case .acknowledged(let serverId, _, _) = receipt.delivery {
                await endToEnd.remember(content, from: senderUserId, as: [serverId.rawValue])
            }
            return .delivered(receipt)
        } catch {
            return Self.classify(error)
        }
    }

    /// Un échec de l'envoi chiffré : un REFUS (rien ne le fera réussir tel
    /// quel) ou une panne de transport, que la reprise traite sans jamais
    /// rejouer en clair.
    static func classify(_ error: any Error) -> EndToEndDelivery {
        switch error {
        case E2EESealError.recipientHasNoDevice: return .refused(.recipientWithoutEncryptedDevice)
        case E2EESealError.recipientDevicesUnreachable: return .refused(.recipientDevicesUnreachable)
        case E2EESealError.peerIsSelf: return .refused(.recipientUnsealable)
        case E2EEEnrollmentError.deviceLimitReached: return .refused(.deviceLimitReached)
        case is URLError: return .transportFailed(error)
        case let meeshy as MeeshyError:
            switch meeshy.e2eeCode {
            case E2EEErrorCode.deviceNotBound: return .refused(.sessionUnavailable)
            case E2EEErrorCode.regimeChanged: return .refused(.regimeChanged)
            // La passerelle ne reconnaît pas un blob joint (jamais arrivé, balayé, d'un autre) :
            // le même envoi serait refusé à chaque fois.
            case E2EEErrorCode.attachmentInvalid: return .refused(.pieceUploadFailed)
            case E2EEErrorCode.clientOutdated, E2EEErrorCode.envelopesInvalid:
                return .refused(.envelopeRefusedByServer)
            default: return .transportFailed(meeshy)
            }
        default:
            Logger.messages.warning("E2EE seal failed, send refused (no plaintext fallback): \(String(describing: type(of: error)), privacy: .public)")
            return .refused(.sessionUnavailable)
        }
    }

    /// Ce que la reprise reçoit d'un envoi chiffré : il n'a ni repli socket ni file.
    static func sealedPlaceholderPayload(clientMessageId: MessageID) -> SealedOutgoingPayload {
        SealedOutgoingPayload(
            request: SendMessageRequest(content: nil, isEncrypted: true, encryptionMode: E2EEWire.mode, clientMessageId: clientMessageId.rawValue),
            content: nil, isEncrypted: true
        )
    }

    /// La bulle reste au fil, en échec et renvoyable ; l'interface dit pourquoi.
    func refuse(
        _ refusal: EndToEndSendRefusal,
        localId: String,
        coordinator: any ConversationSendCoordinatorProviding
    ) async -> SendFailure {
        let shown = await settled(refusal)
        Logger.messages.warning("E2EE send refused reason=\(shown.rawValue, privacy: .public) localId=\(localId, privacy: .public)")
        await coordinator.markFailed(localId: localId, reason: shown.userMessage)
        toast.showError(shown.userMessage)
        if shown == .deviceLimitReached {
            NotificationCenter.default.post(name: .endToEndDeviceLimitReached, object: nil)
        }
        return .endToEndUnsealed(shown)
    }

    /// **Un refus « régime changé » ne promet un renvoi que s'il peut réussir**
    /// (#12987, #12986). La passerelle refuse le chiffré d'une conversation
    /// qu'elle sert en clair ; l'appareil, qui l'a vue chiffrée, ne lui donne
    /// pas le clair. Le régime relu le dit : l'état final est l'écart, lisible,
    /// jamais une boucle de renvois.
    private func settled(_ refusal: EndToEndSendRefusal) async -> EndToEndSendRefusal {
        guard refusal == .regimeChanged else { return refusal }
        return await onRegimeStale() ? .servedWithoutEndToEnd : refusal
    }
}

/// Ce que l'envoi chiffré demande à son hôte : marquer le départ, émettre le
/// POST (REST seulement : le socket ne porte pas d'enveloppes), finaliser
/// l'acquittement, reprendre une panne de transport.
struct EndToEndSendHooks {
    let departed: @MainActor () -> Void
    let emit: @MainActor @Sendable (SealedOutgoingPayload) async throws -> SentMessageReceipt
    let acknowledged: @MainActor (SentMessageReceipt) async -> Void
    let recover: @MainActor (any Error) async -> Result<SentMessageReceipt, SendFailure>
}

/// L'issue d'un envoi chiffré.
enum EndToEndDelivery {
    case delivered(SentMessageReceipt)
    case refused(EndToEndSendRefusal)
    case transportFailed(any Error)
}

extension Notification.Name {
    /// L'enrôlement de cet appareil a buté sur la limite d'appareils du compte : l'écran de retrait s'ouvre.
    static let endToEndDeviceLimitReached = Notification.Name("me.meeshy.e2ee.deviceLimitReached")
}

extension EndToEndSendSealer {
    /// Le régime se lit à QUATRE sources — la ligne qui a ouvert le fil, la
    /// conversation relue du cache, la mémoire du compte que le registre tient
    /// (`EndToEndRegimeLedger`) et l'avis d'activation affiché dans le fil :
    /// une seule qui dit le bout en bout scelle, et aucune rétrogradation
    /// servie ne rouvre le clair (#12949).
    init(_ viewModel: ConversationViewModel) {
        let ledger = viewModel.collaborators.regimeLedger
        let seals = ledger.seals(
            for: viewModel.conversationId,
            opening: viewModel.encryptionModeAtOpening,
            cached: viewModel.currentConversation?.encryptionMode,
            trail: viewModel.derived.endToEndTrailSummary(of: viewModel.messages),
            isDirect: viewModel.isDirect
        )
        self.init(
            conversationId: viewModel.conversationId,
            encryptionModes: seals ? [E2EEWire.mode] : [],
            isDirect: viewModel.isDirect,
            peerUserId: viewModel.participantUserId,
            senderUserId: viewModel.currentUserId,
            endToEnd: viewModel.endToEnd,
            regimeEpoch: ledger.epoch(for: viewModel.conversationId),
            servedWithoutEndToEnd: seals && ledger.servedInClear(viewModel.conversationId),
            hybridDeviceLayer: !seals && HybridDeviceLayer.isHybrid(viewModel.currentConversation?.encryptionMode ?? viewModel.encryptionModeAtOpening),
            onRegimeStale: { [refresher = viewModel.collaborators.regimeRefresher, id = viewModel.conversationId] in
                refresher.refresh(conversationId: id)
                await refresher.settle()
                return ledger.servedInClear(id)
            },
            readableRedirect: Self.readableRedirect(for: viewModel, ledger: ledger),
            peerDeviceReach: .shared,
            withdrawListPreview: { [conversationId = viewModel.conversationId] localId in
                await ConversationSyncEngine.shared.withdrawLocalMessage(conversationId: conversationId, messageId: localId)
            }
        )
    }

    /// Le tête-à-tête lisible d'un direct dont le pair est connu (#20074).
    static func readableRedirect(for viewModel: ConversationViewModel, ledger: EndToEndRegimeLedger) -> EndToEndReadableRedirect? {
        guard viewModel.isDirect, let peerUserId = viewModel.participantUserId, !peerUserId.isEmpty else { return nil }
        return EndToEndReadableRedirect(
            fromConversationId: viewModel.conversationId,
            peerUserId: peerUserId,
            peerName: viewModel.currentConversation?.name ?? "",
            encryption: viewModel.collaborators.encryptionService,
            messages: viewModel.messageService,
            ledger: ledger,
            isOnline: { [monitor = viewModel.networkMonitor] in monitor.isOnline }
        )
    }
}

/// L'activation du bout en bout que le fil OUVERT affiche (#12846, #12949) :
/// la ligne système d'activation, rendue depuis sa métadonnée. Un avis de
/// désactivation déjà en base s'affiche comme un historique et ne rouvre rien.
/// Rend l'instant de la première activation affichée.
///
/// **Un message chiffré de bout en bout affiché scelle aussi** (décision du
/// porteur sur #12986, option 2) : un appareil qui n'a jamais vu la
/// conversation chiffrée mais en affiche un message scellé ne croit pas un
/// serveur qui la sert sans mode. Si le serveur la sert vraiment en clair, il
/// refuse le chiffré et l'envoi s'arrête dans l'état lisible de #12987.
enum EncryptionSwitchNoticeTrail {
    /// La première trace du bout en bout dans le fil : un avis d'activation ou
    /// un message chiffré de bout en bout.
    static func endToEndShownAt(in messages: [Message]) -> Date? {
        EndToEndTrailSummary(trail: messages).endToEndShownAt
    }

    static func ambiguousEncryptedMessageShown(in messages: [Message]) -> Bool {
        EndToEndTrailSummary(trail: messages).ambiguousEncryptedMessageShown
    }

    static func endToEndMessageShownAt(in messages: [Message]) -> Date? {
        EndToEndTrailSummary(trail: messages).endToEndMessageShownAt
    }

    static func acknowledgedEndToEndMessageShownAt(in messages: [Message]) -> Date? {
        EndToEndTrailSummary(trail: messages).acknowledgedEndToEndMessageShownAt
    }

    static func activationShownAt(in messages: [Message]) -> Date? {
        EndToEndTrailSummary(trail: messages).activationShownAt
    }
}

/// Ce que le FIL affiche du bout en bout, lu en UNE passe (#22105). Le
/// composeur relit le refus de pièce une quinzaine de fois par rendu : quatre
/// parcours du fil par lecture gelaient la frappe sur un long fil. Le résumé
/// ne dépend que des messages ; `ConversationDerivedCache` le garde jusqu'à
/// la révision suivante de `messages`, et la mémoire du compte se relit à
/// chaque lecture (fail-closed, #12949).
struct EndToEndTrailSummary: Equatable {
    /// Le premier avis d'activation du bout en bout affiché.
    var activationShownAt: Date?
    /// Le premier message chiffré DE BOUT EN BOUT affiché : déchiffré sur cet
    /// appareil, ou annoncé `e2ee`. Ni un message chiffré au repos par le
    /// serveur (`server`, `hybrid`), ni un message chiffré sans mode : la
    /// mémoire ne recule pas, et une trace ambiguë verrouillerait la
    /// conversation pour toujours (audit #12985, B2).
    var endToEndMessageShownAt: Date?
    /// Le même, parmi ceux que le SERVEUR a servis ou acquittés. Ma ligne
    /// scellée en cours ou en échec porte le régime que cet envoi a choisi,
    /// pas une preuve : elle scelle, elle ne s'apprend pas (#12999).
    var acknowledgedEndToEndMessageShownAt: Date?
    /// Un message chiffré dont le mode ne PROUVE rien — chiffré sans mode, ou
    /// d'un mode inconnu — est affiché. Fail-closed : il scelle l'envoi en
    /// cours sans s'écrire dans la mémoire du compte (revue #12985). Seuls
    /// `server` et `hybrid`, lisibles par le serveur, en sortent.
    var ambiguousEncryptedMessageShown: Bool

    static let empty = EndToEndTrailSummary(
        activationShownAt: nil, endToEndMessageShownAt: nil,
        acknowledgedEndToEndMessageShownAt: nil, ambiguousEncryptedMessageShown: false
    )

    var endToEndShownAt: Date? {
        [activationShownAt, endToEndMessageShownAt].compactMap { $0 }.min()
    }
}

extension EndToEndTrailSummary {
    init(trail: [Message]) {
        self = trail.reduce(into: .empty) { $0.note($1) }
    }

    private mutating func note(_ message: Message) {
        guard message.messageSource != .system else {
            if message.encryptionSwitchNotice?.enablesEndToEnd == true {
                activationShownAt = Self.earliest(activationShownAt, message.createdAt)
            }
            return
        }
        let decrypted = message.isContentDecryptedOnDevice
        let announcedEndToEnd = EndToEndWireMode.isEndToEnd(message.encryptionMode)
        guard decrypted || announcedEndToEnd else {
            ambiguousEncryptedMessageShown = ambiguousEncryptedMessageShown
                || !DeviceTranslationEligibility.serverReadsMessage(
                    conversationEncryptionMode: nil, isEncrypted: message.isEncrypted, encryptionMode: message.encryptionMode
                )
            return
        }
        endToEndMessageShownAt = Self.earliest(endToEndMessageShownAt, message.createdAt)
        guard message.deliveryStatus.isAcknowledgedByServer else { return }
        acknowledgedEndToEndMessageShownAt = Self.earliest(acknowledgedEndToEndMessageShownAt, message.createdAt)
    }

    private static func earliest(_ known: Date?, _ candidate: Date) -> Date {
        known.map { min($0, candidate) } ?? candidate
    }
}

private extension Message.DeliveryStatus {
    /// Le serveur a pris le message : acquitté, remis ou lu.
    var isAcknowledgedByServer: Bool {
        switch self {
        case .sent, .delivered, .read: true
        case .sending, .invisible, .clock, .slow, .failed: false
        }
    }
}

/// Le mode `e2ee` annoncé, sans blancs ni casse. Un mode inconnu n'est pas
/// une PREUVE du bout en bout : il ne fait rien apprendre à la mémoire.
enum EndToEndWireMode {
    static func isEndToEnd(_ mode: String?) -> Bool {
        (mode ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == E2EEWire.mode
    }
}

extension EndToEndRegimeLedger {
    /// Le régime vu par le FIL : ses sources servies, et ce qu'il affiche.
    /// Un avis d'activation s'apprend partout ; un message chiffré affiché
    /// s'apprend dans un tête-à-tête, et dans un groupe il scelle sans entrer
    /// dans la mémoire, qui ne recule jamais (audit #12985, B2) : un groupe
    /// ne se verrouille pas pour toujours sur une trace.
    func seals(for conversationId: String, opening: String?, cached: String?, trail: [Message], isDirect: Bool) -> Bool {
        seals(for: conversationId, opening: opening, cached: cached, trail: EndToEndTrailSummary(trail: trail), isDirect: isDirect)
    }

    func seals(for conversationId: String, opening: String?, cached: String?, trail: EndToEndTrailSummary, isDirect: Bool) -> Bool {
        let learned = isDirect
            ? [trail.activationShownAt, trail.acknowledgedEndToEndMessageShownAt].compactMap { $0 }.min()
            : trail.activationShownAt
        let seals = self.seals(for: conversationId, opening: opening, cached: cached, activationShownAt: learned)
        return seals || trail.endToEndMessageShownAt != nil || trail.ambiguousEncryptedMessageShown
    }
}

/// Les pièces d'une conversation chiffrée ne se téléversent pas : chaque bulle
/// passe en échec, un seul message le dit. Rend `true` quand il a refusé.
enum EndToEndPieceGuard {
    static func refuses(
        _ tempIds: [String],
        on host: any AttachmentSendHosting,
        toast: (String) -> Void
    ) async -> Bool {
        guard !tempIds.isEmpty, let refusal = host.endToEndPieceRefusal else { return false }
        Logger.messages.warning("E2EE pieces refused before upload count=\(tempIds.count, privacy: .public)")
        for tempId in tempIds {
            await host.markOptimisticMediaFailed(tempId: tempId, reason: refusal.userMessage)
        }
        toast(refusal.userMessage)
        return true
    }
}

nonisolated extension EndToEndSendRefusal {
    /// Ce que la bulle en échec et le message d'erreur disent, dans la langue de l'app.
    var userMessage: String {
        switch self {
        case .sessionUnavailable:
            String(localized: "conversation.send.e2ee.sessionUnavailable",
                   defaultValue: "Chiffrement indisponible : le message n’est pas parti. Touchez pour réessayer.", bundle: .main)
        case .recipientUnsealable:
            String(localized: "conversation.send.e2ee.recipientUnsealable",
                   defaultValue: "Cette conversation chiffrée n’accepte pas encore d’envoi depuis cet appareil.", bundle: .main)
        case .contentUnsealable:
            String(localized: "conversation.send.e2ee.contentUnsealable",
                   defaultValue: "Chiffrée : pas encore de contacts ni de stickers.", bundle: .main)
        case .outboxUnsealable:
            String(localized: "conversation.send.e2ee.outboxUnsealable",
                   defaultValue: "Message chiffré non envoyé : réessayez une fois connecté.", bundle: .main)
        case .editUnsealable:
            String(localized: "conversation.send.e2ee.editUnsealable",
                   defaultValue: "Conversation chiffrée : un message ne peut pas encore être modifié.", bundle: .main)
        case .sealedMessageUneditable:
            String(localized: "conversation.send.e2ee.sealedMessageUneditable",
                   defaultValue: "Ce message a été envoyé chiffré : il ne peut pas être modifié.", bundle: .main)
        case .plaintextRefusedByServer:
            String(localized: "conversation.send.e2ee.plaintextRefusedByServer",
                   defaultValue: "Cette conversation est désormais chiffrée : le message n’est pas parti.", bundle: .main)
        case .envelopeRefusedByServer:
            String(localized: "conversation.send.e2ee.envelopeRefusedByServer",
                   defaultValue: "L’envoi chiffré n’est pas encore pris en charge : le message n’est pas parti.", bundle: .main)
        case .recipientWithoutEncryptedDevice:
            String(localized: "conversation.send.e2ee.recipientWithoutEncryptedDevice",
                   defaultValue: "Votre correspondant doit mettre Meeshy à jour : message non parti.", bundle: .main)
        case .recipientDevicesUnreachable:
            String(localized: "conversation.send.e2ee.recipientDevicesUnreachable",
                   defaultValue: "Ses appareils chiffrés sont injoignables : message non parti.", bundle: .main)
        case .regimeChanged:
            String(localized: "conversation.send.e2ee.regimeChanged",
                   defaultValue: "Le chiffrement a changé : message non parti. Touchez pour le renvoyer.", bundle: .main)
        case .pieceUploadFailed:
            String(localized: "conversation.send.e2ee.pieceUploadFailed",
                   defaultValue: "Pièce chiffrée non partie, rien en clair : joignez-la de nouveau.", bundle: .main)
        case .deviceLimitReached:
            String(localized: "conversation.send.e2ee.deviceLimitReached",
                   defaultValue: "Trop d’appareils chiffrés : retirez-en un pour écrire d’ici.", bundle: .main)
        case .servedWithoutEndToEnd:
            String(localized: "conversation.send.e2ee.servedWithoutEndToEnd",
                   defaultValue: "Le serveur la dit sans bout en bout : message non parti. Voir Chiffrement.", bundle: .main)
        case .sealedOnlyInConversation:
            String(localized: "conversation.send.e2ee.sealedOnlyInConversation",
                   defaultValue: "Message chiffré non parti : ouvrez la conversation et touchez-le pour l’envoyer.", bundle: .main)
        case .unkeptOutsideConversation:
            String(localized: "conversation.send.e2ee.unkeptOutsideConversation",
                   defaultValue: "Message chiffré non gardé : ouvrez la conversation pour le réécrire.", bundle: .main)
        }
    }
}

/// Un refus E2EE porté par la file ou un chemin hors du fil se lit dans la
/// bulle en échec avec sa phrase, jamais avec le libellé générique d'une erreur.
nonisolated extension EndToEndSendRefusal: @retroactive LocalizedError {
    public var errorDescription: String? { userMessage }
}
