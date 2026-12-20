// MARK: - Extracted from ConversationView.swift
import SwiftUI
import UIKit
import PhotosUI
import AVFoundation
import ImageIO
import Combine
import MeeshySDK
import MeeshyUI
import os

// MARK: - Recording, Sending & Attachment Handlers
extension ConversationView {

    /// Transcription locale des vocaux (#4948) — singleton app, comme
    /// `presenceManager` : l'extension ne peut pas déclarer de stockage.
    var voiceNoteTranscriber: any VoiceNoteLocalTranscribing { VoiceNoteLocalTranscriber.shared }

    /// Pose les transcriptions locales sur la bulle `tempId` — par pièce ET
    /// par message (le chemin mono-audio lit `messageTranscriptions[msg.id]`).
    /// Idempotent : appelé dans le slice de l'insert optimiste pour ce qui est
    /// déjà connu, puis à l'envoi pour ce qui est arrivé entre-temps.
    func attachLocalTranscriptions(_ transcriptions: [MessageTranscription], tempId: String) {
        LocalTranscriptionPlacement.place(transcriptions, tempId: tempId, on: viewModel)
    }

    /// Rollback de la tuile de lieu (`SendPlaceTileLaw`) : retirée AU TAP
    /// avec le texte, elle ne revient que si l'envoi qui la porte a échoué.
    func restorePlaceTile(_ snapshot: SharedPlace?, sent: Bool) {
        guard let restored = SendPlaceTileLaw.restoration(of: snapshot, sent: sent, current: composerState.pendingPlace) else { return }
        withAnimation { composerState.pendingPlace = restored }
    }

    // MARK: - Recording Functions
    func startRecording() {
        let recorder = audioRecorder
        recorder.configure(settings: .voiceMessage, onMaxDurationReached: { _ = stopRecordingToAttachment() })
        recorder.startRecording()
        HapticFeedback.medium()
        // #9784 — la prise se suit dans l'îlot quand on quitte l'app, et s'y arrête par les MÊMES gestes que le composeur.
        VoiceRecordingLiveActivityCoordinator.shared.track(
            recorder: recorder,
            conversationId: viewModel.conversationId,
            title: viewModel.currentConversationName,
            onStop: { _ = stopRecordingToAttachment() },
            onCancel: { recorder.cancelRecording() }
        )
    }

    /// Stop the recorder and drop the audio into the composer's attachment
    /// tray — editable before sending (tap the tray chip to trim/preview).
    /// Nothing is sent. A recording shorter than 0.5 s is discarded instead.
    /// Returns `true` when an attachment was placed.
    @discardableResult
    func stopRecordingToAttachment() -> Bool {
        guard audioRecorder.duration > 0.5 else {
            audioRecorder.cancelRecording()
            return false
        }
        let durationMs = Int(audioRecorder.duration * 1000)
        let url = audioRecorder.stopRecording()
        let audioAttachment = MessageAttachment.audio(durationMs: durationMs, color: accentColor, origin: .captured,
                                                      audioKind: .voice)
        composerState.pendingMediaFiles[audioAttachment.id] = url
        composerState.pendingAttachments.append(audioAttachment)
        // Transcription SUR L'APPAREIL dès l'arrêt (#4948, D-AUDIO-01) : elle
        // tourne pendant que l'utilisateur relit ou tape, pour que la bulle
        // parte avec son texte et que le serveur n'ait plus qu'à confirmer.
        if let url {
            voiceNoteTranscriber.beginTranscription(
                attachmentId: audioAttachment.id, audioURL: url,
                durationMs: durationMs, languageCode: composerState.selectedLanguage
            )
        }
        return true
    }

    /// Stop the recorder and send the voice message immediately (raw).
    func stopAndSendRecording() {
        guard stopRecordingToAttachment() else { return }
        sendMessageWithAttachments()
    }

    func sendMessageWithAttachments() {
        let text = composerText.text.trimmingCharacters(in: .whitespacesAndNewlines)
        Logger.messages.info("SendTap composer tap convId=\(viewModel.conversationId, privacy: .public) isUploading=\(composerState.isUploading, privacy: .public) textLen=\(text.count, privacy: .private) pendingAttachments=\(composerState.pendingAttachments.count, privacy: .public) vmInFlightSends=\(viewModel.sendActivity.inFlight, privacy: .public)")
        let place = composerState.pendingPlace
        let carriesMessage = SendEligibility.canSend(text: text, attachmentIds: composerState.pendingAttachments.map(\.id), location: place)
        guard carriesMessage || !composerState.pendingStickers.isEmpty else {
            Logger.messages.error("SendTap BLOCKED guard=emptyContent convId=\(viewModel.conversationId, privacy: .public)")
            return
        }
        if carriesMessage {
            guard dispatchComposedMessage(text: text, place: place) else { return }
        }
        // Les stickers de la zone partent APRÈS le message : chacun reste un
        // message-sticker, et la réponse en cours suit le texte qu'elle cite.
        composerState.takePendingStickers().forEach(sendPendingSticker)
    }

    /// Le texte, les pièces et le lieu de la zone. `false` quand le
    /// consentement vocal interrompt l'envoi : rien n'a bougé.
    private func dispatchComposedMessage(text: String, place: SharedPlace?) -> Bool {
        let route = outgoingReplyRoute
        let attachments = composerState.pendingAttachments
        let plan = MultiAttachmentSendPlanner.plan(attachments: attachments, text: text, hasReply: route.hasReply)
        guard !promptsVoiceConsent(for: plan) else { return false }
        guard !KernelPieceCopy.refusesOffline(composerState) else { return false }

        let intent = AttachmentSendIntent(
            plan: plan,
            route: route,
            relation: ComposerSendRelation.of(route, citing: outgoingAttachmentAnchor),
            protection: viewModel.captureArmedProtection(replyingTo: route.replyToId),
            language: composerState.selectedLanguage,
            place: place,
            mediaFiles: composerState.pendingMediaFiles, textOrigin: composerText.origin
        )
        if attachments.isEmpty {
            dispatchTextOnly(text: text, intent: intent)
        } else {
            launchAttachmentSend(stageAttachmentBubbles(intent))
        }
        return true
    }

    /// Un envoi contenant de l'audio sans consentement vocal validé propose UNE fois par
    /// session la traduction automatique. L'interruption précède toute mutation du composer :
    /// la décision du popup relance ce même tap sur un état intact.
    private func promptsVoiceConsent(for plan: [MultiAttachmentSendPlanner.PlannedMessage]) -> Bool {
        guard OutgoingAttachmentRules.shouldPromptVoiceConsent(
            hasAudio: plan.contains { $0.kind == .audio },
            consentMissing: viewModel.voiceConsentMissing,
            alreadyPrompted: composerState.voiceConsentPromptedThisSession
        ) else { return false }
        composerState.voiceConsentPromptedThisSession = true
        composerState.showVoiceAutoTranslateConsent = true
        return true
    }

    private func dispatchTextOnly(text: String, intent: AttachmentSendIntent) {
        composerState.pendingAttachments.removeAll()
        composerState.pendingMediaFiles.removeAll()
        composerState.pendingThumbnails.removeAll()
        purgeDraftAttachmentMedia()
        clearComposerForSend()
        Logger.messages.info("SendTap text-only dispatch convId=\(viewModel.conversationId, privacy: .public) textLen=\(text.count, privacy: .private) — field cleared, launching sendMessage Task")
        let outgoing = OutgoingMessage(
            conversationId: ConversationID(viewModel.conversationId), content: text, relation: intent.relation,
            attachments: .none, protection: intent.protection, originalLanguage: intent.language, location: intent.place, origin: intent.textOrigin
        )
        Task {
            let ok = await viewModel.send(outgoing).isAccepted
            restorePlaceTile(intent.place, sent: ok)
        }
    }

    private func clearComposerForSend() {
        composerText.text = ""
        // Un vocal qui part ne continue pas de jouer depuis le plateau (#7171).
        pendingAudioPlayer.stop()
        withAnimation { composerState.pendingPlace = nil }
        ReplyContextCleaner(conversationId: viewModel.conversationId)
            .clear(pendingReplyReference: &composerState.pendingReplyReference)
        viewModel.stopTypingEmission()
    }

    /// Chaque bulle est posée dans le MÊME tour MainActor que sa transcription locale, sans
    /// `await` entre les deux. Le plateau se vide dans ce tour : on compose la suite pendant
    /// que ce lot se téléverse (#14696).
    private func stageAttachmentBubbles(_ intent: AttachmentSendIntent) -> AttachmentSendBatch {
        clearComposerForSend()
        let currentUser = AuthManager.shared.currentUser
        let thumbnails = composerState.pendingThumbnails
        let mediaGroupSends = OutgoingMediaGroup.sendable(
            plan: intent.plan, mediaFiles: intent.mediaFiles, thumbnails: thumbnails,
            currentUserId: currentUser?.id ?? "",
            senderColor: DynamicColorGenerator.colorForName(currentUser?.displayName ?? "?"),
            kernelPieceIds: composerState.kernelPieceIds
        )
        viewModel.collaborators.uploadProgress.begin(mediaGroupSends.map(\.tempId))
        insertOptimisticMediaBubbles(mediaGroupSends, intent: intent)
        let textGroup = intent.plan.first(where: { $0.kind == .text })
        let textTempId = AttachmentSendBatch.textTempId(textGroup: textGroup, place: intent.place, generate: ClientMessageId.generate)
        insertOptimisticTextBubble(textGroup: textGroup, tempId: textTempId, intent: intent)
        composerState.pendingAttachments.removeAll()
        composerState.pendingThumbnails.removeAll()
        return AttachmentSendBatch(
            plan: intent.plan, mediaGroupSends: mediaGroupSends, mediaFiles: intent.mediaFiles,
            thumbnails: thumbnails, textGroup: textGroup, textTempId: textTempId, place: intent.place,
            relation: intent.relation, replyToId: intent.route.replyToId, protection: intent.protection,
            language: intent.language, currentUserId: currentUser?.id ?? "",
            guestAllowedKinds: anonymousSession?.allowedAttachmentKinds, textOrigin: intent.textOrigin
        )
    }

    private func insertOptimisticMediaBubbles(_ sends: [OutgoingMediaGroup], intent: AttachmentSendIntent) {
        for send in sends {
            viewModel.insertOptimisticMediaMessage(
                tempId: send.tempId,
                content: send.group.messageContent,
                attachments: send.locals,
                messageType: OutgoingAttachmentRules.optimisticMessageType(
                    isAudioGroup: send.group.kind == .audio,
                    mimeTypes: send.locals.map(\.mimeType)
                ),
                replyToId: send.group.carriesReply ? intent.route.replyToId : nil,
                storyReplyToId: send.group.carriesReply ? intent.route.storyReplyToId : nil,
                replyReference: send.group.carriesReply ? intent.route.storyReference : nil,
                originalLanguage: intent.language,
                protection: intent.protection
            )
            guard send.group.kind == .audio else { continue }
            attachLocalTranscriptions(
                voiceNoteTranscriber.knownTranscriptions(for: send.locals.map(\.id)),
                tempId: send.tempId
            )
        }
    }

    /// La bulle texte d'un lot vocal (ou d'un lieu seul) est posée dès le tap, après les bulles
    /// média, pour que l'ordre d'affichage soit celui de l'envoi : le texte part en dernier.
    private func insertOptimisticTextBubble(
        textGroup: MultiAttachmentSendPlanner.PlannedMessage?, tempId: String?, intent: AttachmentSendIntent
    ) {
        guard let tempId else { return }
        let carriesReply = textGroup?.carriesReply == true
        viewModel.insertOptimisticMediaMessage(
            tempId: tempId,
            content: textGroup?.text ?? "",
            attachments: [],
            messageType: .text,
            replyToId: carriesReply ? intent.route.replyToId : nil,
            storyReplyToId: carriesReply ? intent.route.storyReplyToId : nil,
            replyReference: carriesReply ? intent.route.storyReference : nil,
            originalLanguage: intent.language,
            location: intent.place,
            protection: intent.protection
        )
    }

    /// Plusieurs lots se téléversent ensemble (#14696) ; chaque bulle reçoit la progression de
    /// SA session (#14702).
    private func launchAttachmentSend(_ batch: AttachmentSendBatch) {
        let upload = UUID()
        let bubbles = batch.mediaGroupSends.map(\.tempId)
        let progress = viewModel.collaborators.uploadProgress
        let libraryAssetLinks = composerState.libraryAssetLinks
        composerState.uploads.begin(upload, mediaIds: Set(batch.mediaFiles.keys))
        let runner = AttachmentSendRunner(host: viewModel, callbacks: AttachmentSendCallbacks(
            restorePlace: { place, sent in restorePlaceTile(place, sent: sent) },
            setProgress: { tempId, sent, total in progress.report(sent: sent, total: total, for: tempId) },
            abortUpload: { settleUpload(upload, bubbles: bubbles) },
            setPieceProgress: { tempId, piece, sent, total in
                progress.report(piece: piece, sent: sent, total: total, for: tempId)
            },
            offerCancel: { tempId, cancel in progress.offerCancel(for: tempId, cancel) },
            linkOrigins: { serverIds in
                SentMediaOriginLedger.shared.link(
                    GallerySaveLaw.originLinks(serverIdsByLocalId: serverIds, libraryAssetLinks: libraryAssetLinks)
                )
            }
        ))
        Task {
            defer { Task { @MainActor in settleUpload(upload, bubbles: bubbles) } }
            await runner.run(batch)
        }
    }

    private func settleUpload(_ upload: UUID, bubbles: [String]) {
        viewModel.collaborators.uploadProgress.end(bubbles)
        if composerState.settleUpload(upload) { purgeDraftAttachmentMedia() }
    }

    // `formatRecordingTime(_:)` a vécu ici sans site d'appel. Le compteur de
    // l'enregistrement vivant est `UniversalComposerBar+Recording`, et son
    // formatage `ComposerModels.swift`.

    // MARK: - Attachment Handlers
    func handlePhotoSelection(_ items: [PhotosPickerItem]) {
        // Une sélection VIDE n'est une confirmation que si le sélecteur a été
        // ouvert avec des pièces jointes cochées (#9697) : tout décocher puis
        // valider les retire. Sinon c'est l'écho d'une remise à zéro.
        guard !items.isEmpty || !composerState.pickerPreselectedAttached.isEmpty else { return }
        // Priming echo (strip multi-selection injected before presenting the
        // picker) — not a user confirmation, nothing to ingest yet.
        if composerState.photoPickerPriming, !items.isEmpty {
            composerState.photoPickerPriming = false
            return
        }
        // #9697 — décocher dans le sélecteur une image déjà jointe la retire
        // de la zone. Lu AVANT la remise à zéro, dont l'écho ne retire rien.
        detachPendingPieces(composerState.consumePickerDeselection(returned: items.map(\.itemIdentifier)))
        composerState.selectedPhotoItems.removeAll()
        // #9683 — ce qui est déjà dans la zone (présélectionné à l'ouverture)
        // n'est pas une sélection nouvelle : écarté, comme les doublons.
        let fresh = RecentMediaAttachmentLink.ingestibleIndices(
            of: items.map(\.itemIdentifier),
            excluding: Set(composerState.attachedLibraryAssetIds)
        )
        guard !fresh.isEmpty else { return }
        for item in fresh.map({ items[$0] }) {
            let prep = AttachmentPreparationService.shared.preparePhotosPickerItem(
                item,
                context: .message,
                accentColor: accentColor
            )
            trackPreparation(prep)
            if let assetId = item.itemIdentifier { composerState.linkLibraryAsset(assetId, to: prep.id) }
        }
    }

    func handleFileImport(_ result: Result<[URL], Error>) {
        switch result {
        case .success(let urls):
            composerState.pendingFileImports.append(FileImportRequest(urls: urls))
        case .failure:
            composerState.fileImportIssue = .unreadable(fileName: nil)
        }
    }

    func getFileSize(_ url: URL) -> Int {
        ComposerFileImporter.fileSize(of: url)
    }

    // MARK: - Ingestion par dépôt & collage (UniversalComposerBar.onIngest)

    /// Ajoute au tiroir une pièce jointe « fichier » dont la copie temporaire
    /// existe DÉJÀ dans notre conteneur. Cœur commun entre l'importateur de
    /// documents (`handleFileImport`) et l'ingestion par dépôt / collage
    /// (`handleComposerIngest`) : une seule voie vers `pendingAttachments` /
    /// `pendingMediaFiles`, pas de variante qui divergerait.
    /// Le rapport d'un import terminé, remis par `ConversationFileImportPipeline`.
    func admitFileImportReport(_ report: FileImportReport) {
        report.copies.forEach { composerState.appendFilePiece($0) }
        if let issue = report.issues.first { composerState.fileImportIssue = issue }
    }

    func appendPendingFileAttachment(tempURL: URL, fileName: String, mimeType: String, fileSize: Int, origin: ContentOrigin = .imported) {
        composerState.appendFilePiece(ImportedFileCopy(tempURL: tempURL, fileName: fileName, mimeType: mimeType, fileSize: fileSize), origin: origin)
    }

    /// Contenu déposé ou collé dans la bande du composer (rappel `onIngest`
    /// de `UniversalComposerBar`). Chaque `.file` pointe un fichier DÉJÀ
    /// copié dans notre conteneur : cette surface en devient propriétaire
    /// (les pipelines réutilisés le consomment, ou on le supprime).
    ///
    /// Réutiliser exactement les pipelines existants est délibéré : toute
    /// nouvelle voie d'ingestion contournerait l'amorçage du cache de
    /// vignettes, la bulle optimiste et le magasin de brouillons durable —
    /// trois choses qui ne se voient pas casser.
    func handleComposerIngest(_ items: [ComposerIngest], origin: ContentOrigin = .imported) {
        var textParts: [String] = []
        var ingestedAny = false

        for item in items {
            switch item {
            case .text(let snippet):
                textParts.append(snippet)
            case .file(let url, let name, let mime):
                ingestedAny = true
                switch ComposerIngestRouter.route(mime: mime) {
                case .image:
                    ingestImageFile(at: url, name: name, origin: origin)
                case .video:
                    let prep = AttachmentPreparationService.shared.prepareVideo(
                        sourceURL: url,
                        deleteSourceAfterCompression: true,
                        context: .message,
                        accentColor: accentColor
                    )
                    trackPreparation(prep, origin: origin)
                case .audio, .file:
                    appendPendingFileAttachment(
                        tempURL: url,
                        fileName: name,
                        mimeType: mime,
                        fileSize: getFileSize(url), origin: origin
                    )
                }
            }
        }

        // Plusieurs `.text` d'un même dépôt : concaténés par un saut de
        // ligne, dans l'ordre, en UNE SEULE insertion — pas N insertions
        // successives, qui feraient N fois le tour de l'analyseur de langue
        // et de la détection de collage.
        if !textParts.isEmpty {
            composerText.notePaste()
            insertComposerText(textParts.joined(separator: "\n"))
            ingestedAny = true
        }

        if ingestedAny { HapticFeedback.light() }
    }

    /// Image déposée / collée : octets lus hors du main, puis remise au
    /// pipeline de préparation standard (tuile éditable + compression +
    /// suivi), exactement comme une capture caméra.
    private func ingestImageFile(at url: URL, name: String, origin: ContentOrigin) {
        Task { @MainActor in
            let data = await OutgoingAttachmentRules.readAttachmentFileBytes(url)
            // Le fichier nous appartient ; une fois les octets en mémoire
            // (ou le décodage refusé), la copie disque ne sert plus.
            try? FileManager.default.removeItem(at: url)
            guard let data, let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0 else {
                // Pas de tuile fantôme : on refuse et on le dit.
                Logger.messages.error("Ingestion image impossible (lecture ou décodage) pour \(name, privacy: .public)")
                ComposerIngestFeedback.showFailure(names: [name])
                return
            }
            let prep = AttachmentPreparationService.shared.prepareImageData(
                data,
                context: .message,
                accentColor: accentColor
            )
            trackPreparation(prep, origin: origin)
        }
    }

    /// Insère du texte déposé / collé dans le champ de saisie : à la position
    /// du curseur quand le champ a le focus (le premier répondant est alors
    /// le champ du composer — `insertText` insère au curseur ou remplace la
    /// sélection, et la synchro de binding de la barre répercute la valeur),
    /// sinon à la fin du texte courant.
    private func insertComposerText(_ snippet: String) {
        guard isTyping, let field = KeyInputResponderLocator.current() else { composerText.text += snippet; return }
        field.insertText(snippet)
    }

    // `addCurrentLocation()` a vécu ici sans site d'appel : elle ne faisait que
    // poser `composerState.showLocationPicker = true`, ce que le composeur fait
    // lui-même via `onLocationRequest` (`ConversationView+Composer.swift`).

    /// Le picker émet désormais un `SharedPlace` complet (nom + adresse +
    /// catégorie) — `MessageAttachment.location` ne portait ni l'un ni
    /// l'autre et n'est plus le véhicule (Task 11/12). Le lieu
    /// reste en attente jusqu'au prochain envoi : `sendMessageWithAttachments`
    /// le capture et le passe aux trois transports (lot 2).
    func handleLocationSelection(_ place: SharedPlace) {
        withAnimation {
            composerState.pendingPlace = place
        }
    }

    /// L'onglet Position du panneau EN LIGNE : la position part aussitôt (retour porteur 27), avec ce que la zone porte.
    func sendLocationNow(_ place: SharedPlace) {
        composerState.pendingPlace = place
        sendMessageWithAttachments()
    }

    @discardableResult
    func handleCameraVideo(_ url: URL, capturedInApp: Bool = false) -> PreparingAttachment {
        let prep = AttachmentPreparationService.shared.prepareVideo(
            sourceURL: url,
            deleteSourceAfterCompression: true,
            context: .message,
            accentColor: MeeshyColors.errorHex
        )
        trackPreparation(prep, origin: capturedInApp ? .captured : .imported)
        return prep
    }

    /// Les OCTETS de la prise, quand l'objectif les a rendus, partent sans seconde génération d'encodage (#9885).
    func handleCameraCapture(_ image: UIImage, data: Data? = nil, capturedInApp: Bool = false) {
        let prep = AttachmentPreparationService.shared.prepareCapture(image, data: data, context: .message, accentColor: accentColor)
        trackPreparation(prep, origin: capturedInApp ? .captured : .imported)
    }

    /// Wire a `PreparingAttachment` into the composer:
    /// 1. Append the in-flight handle so the tray shows a loading tile.
    /// 2. Observe the handle and, when it reaches `.ready`, promote the
    ///    result into the legacy pending dicts the send pipeline already
    ///    knows how to consume. `.failed` simply drops the tile + toasts.
    func trackPreparation(_ prep: PreparingAttachment, origin: ContentOrigin = .imported) {
        PreparationTracking.track(prep, preparing: $composerState.preparingAttachments, attachments: $composerState.pendingAttachments,
                                  mediaFiles: $composerState.pendingMediaFiles, thumbnails: $composerState.pendingThumbnails,
                                  capturedInApp: origin == .captured, origin: origin)
    }

    func sendMessage() {
        guard !composerText.text.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        let (text, lang, origin) = (composerText.text, composerState.selectedLanguage, composerText.origin)
        composerText.text = ""
        viewModel.stopTypingEmission()
        HapticFeedback.light()
        Task {
            _ = await viewModel.send(OutgoingMessage(conversationId: ConversationID(viewModel.conversationId), content: text, relation: .none, attachments: .none, originalLanguage: lang, origin: origin))
        }
    }

    /// Purge les copies durables des pièces jointes du brouillon — à l'envoi
    /// réussi (le brouillon n'existe plus) et au clear explicite. Idempotent.
    func purgeDraftAttachmentMedia() {
        guard let userId = AuthManager.shared.currentUser?.id else { return }
        MessageDraftMediaStore.purge(userId: userId, conversationId: viewModel.conversationId)
    }
}
