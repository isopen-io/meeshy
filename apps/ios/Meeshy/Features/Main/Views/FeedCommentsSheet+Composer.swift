import SwiftUI
import Combine
import PhotosUI
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

extension CommentsSheetView {
    // MARK: - Comment Reply Banner

    func commentReplyBanner(_ reply: FeedComment) -> some View {
        CommentReplyBanner(reply: reply, accentColor: accentColor) {
            withAnimation(.spring(response: 0.25, dampingFraction: 0.8)) {
                replyingTo = nil
            }
        }
    }


    // MARK: - Comment Composer (UniversalComposerBar)

    var commentComposer: some View {
        commentAttachmentDoors(on: UniversalComposerBar(
            style: .light,
            mode: .comment,
            onIngest: { ingests in handleComposerIngest(ingests) },
            accentColor: accentColor,
            secondaryColor: composerSecondaryColor,
            // Opt comments into the attachment carousel + voice (parity with
            // message-with-attachments). Pickers are wired below.
            forceShowAttachment: true,
            voiceDoor: .open,
            selectedLanguage: composerLanguage,
            onLanguageChange: { composerLanguage = $0 },
            onFocusChange: { composerIsFocused = $0 },
            onSendMessage: { text, attachments, _ in
                submitComment(text: text, attachments: attachments)
            },
            onLocationRequest: { showCommentLocationPicker = true },
            textBinding: $composerText,
            replyBanner: replyingTo.map { AnyView(commentReplyBanner($0)) },
            customAttachmentsPreview: (commentAttachments.isEmpty && commentPendingPlace == nil)
                ? nil
                : AnyView(commentAttachmentsPreview),
            onTextChange: { text in
                mentionController.handleQuery(in: text, participants: MentionParticipants.of(post: post, comments: comments))
                // Persiste le brouillon par post (un envoi vide le texte → efface).
                CommentDraftStore.shared.save(postId: post.id, text: text)
            },
            // Capture voix réelle — mêmes composants que les conversations.
            onStartRecording: { startCommentRecording() },
            onStopRecordingToAttachment: { stopCommentRecordingToAttachment() },
            onSendRecording: { stopAndSendCommentRecording() },
            onCancelRecording: { audioRecorder.cancelRecording() },
            externalIsRecording: audioRecorder.isRecording,
            externalRecordingDuration: audioRecorder.duration,
            addPanelSeed: .comment,
            externalAudioLevels: audioRecorder.audioLevels,
            externalHasContent: !commentAttachments.isEmpty || audioRecorder.isRecording || commentPendingPlace != nil,
            onPhotoLibrary: { openCommentLibraryPreselecting([]) },
            onFilePicker: { showCommentFilePicker = true },
            onShowAttachments: { growSheetForComposer() },
            onRecentMediaSelected: { pick in ingestCommentRecentMedia(pick) },
            onRecentMediaEdit: { pick in editCommentRecentMedia(pick) },
            onRecentLibraryAssetSelected: { asset in ingestCommentLibraryAsset(asset) },
            recentAttachedAssetIds: attachedCommentAssetIds,
            onPhotoLibraryPreselecting: { ids in openCommentLibraryPreselecting(ids) },
            isBlurEnabled: $commentBlurEnabled,
            pendingEffects: $commentEffects,
            externalAttachments: commentAttachments,
            focusTrigger: $composerFocusTrigger,
            mentionSource: ComposerMentionHost.comments.source { .writing(into: $composerText, controller: mentionController) }
        ).modifier(ComposerBarHostDeclaration(host: .feedComments)))
    }

    /// Les portes de pièces jointes de la barre : sélecteurs (photothèque,
    /// fichiers, lieu), retouche dans la scène, caméra et sticker.
    func commentAttachmentDoors<Bar: View>(on bar: Bar) -> some View {
        bar
        // `photoLibrary: .shared()` est requis pour la présélection : les
        // PhotosPickerItem(itemIdentifier:) injectés depuis le strip ne
        // matchent les assets du picker que sur la photothèque partagée.
        .photosPicker(
            isPresented: $showCommentPhotoPicker,
            selection: $commentPhotoItems,
            maxSelectionCount: MAX_POST_MEDIA,
            matching: .any(of: [.images, .videos]), preferredItemEncoding: .current,
            photoLibrary: .shared()
        )
        .fileImporter(
            isPresented: $showCommentFilePicker,
            allowedContentTypes: CommentAttachmentIntake.pickableContentTypes,
            allowsMultipleSelection: true
        ) { result in
            handleCommentFileImport(result)
        }
        .sheet(isPresented: $showCommentLocationPicker) {
            LocationPickerView(accentColor: accentColor) { place in
                commentPendingPlace = place
                showCommentLocationPicker = false
            }
        }
        .adaptiveOnChange(of: commentPhotoItems) { _, items in
            handleCommentPhotoSelection(items)
        }
        // « Éditer » sur un média récent ou sur une pièce jointe : la SCÈNE du
        // composeur, plus les anciens éditeurs (#9127).
        .commentRecentMediaScene(image: $commentRecentImageToEdit, video: $commentRecentVideoToEdit,
                                 onDone: { pick in ingestCommentRecentMedia(pick) })
        .commentSceneRetouch(attachments: $commentAttachments)
        .commentMediaDoors(attachments: $commentAttachments, accentColor: accentColor)
        .adaptiveOnChange(of: commentAttachments.isEmpty) { _, isEmpty in if !isEmpty { growSheetForComposer() } }
    }

    /// Dépôt / collage arrivé par la bande du composer (`onIngest`) : textes
    /// fusionnés en UNE insertion (au curseur si le champ a le focus, sinon à
    /// la fin), fichiers routés vers le staging commentaire existant
    /// (lot 1).
    func handleComposerIngest(_ ingests: [ComposerIngest]) {
        if let block = CommentComposerIngestion.mergedText(from: ingests) {
            if !(composerIsFocused && CommentComposerIngestion.insertAtCursor(block)) {
                composerText += block
            }
        }
        CommentComposerIngestion.stageFiles(
            CommentComposerIngestion.files(from: ingests),
            accentColor: accentColor
        ) { staged in stageCommentAttachments(staged) }
    }

    // MARK: - Comment Voice Recording (real capture — parity with conversations)

    func startCommentRecording() {
        audioRecorder.startRecording()
        HapticFeedback.medium()
    }

    /// Stoppe l'enregistrement et dépose l'audio (vrai fichier `.m4a`) dans la tray
    /// des attachements du commentaire — éditable avant envoi. < 0,5 s = ignoré.
    /// Renvoie `true` si un attachement a été déposé.
    @discardableResult
    func stopCommentRecordingToAttachment() -> Bool {
        guard audioRecorder.duration > 0.5 else {
            audioRecorder.cancelRecording()
            return false
        }
        let duration = audioRecorder.duration
        guard let url = audioRecorder.stopRecording() else { return false }
        return !stageCommentAttachments([CommentComposerStaging.voiceAttachment(duration: duration, url: url)]).isEmpty
    }

    /// Stoppe et envoie le commentaire vocal immédiatement (raw).
    func stopAndSendCommentRecording() {
        guard stopCommentRecordingToAttachment() else { return }
        submitComment(text: composerText, attachments: commentAttachments)
        composerText = ""
    }

    // MARK: - Reply targeting

    /// Amorce une réponse vers `target`. Une réponse à un commentaire RACINE se
    /// rattache à lui. Une réponse à une RÉPONSE (niveau 2) reste plate au niveau
    /// 2 (cf. `submitComment` : parentId = racine) ; pour que l'auteur ciblé soit
    /// notifié malgré ce reparentage, on préremplit une @mention — le backend
    /// déclenche `user_mentioned` sur le contenu du commentaire.
    func beginReply(to target: FeedComment) {
        replyingTo = target
        composerFocusTrigger = true
        // Retire d'abord la @mention auto-injectée pour une cible précédente (si on
        // change de cible sans envoyer) — sinon les mentions s'accumulent ou un
        // mauvais auteur est notifié. La mention auto est toujours préfixée.
        if let old = prefilledMention, composerText.hasPrefix(old) {
            composerText = String(composerText.dropFirst(old.count))
        }
        prefilledMention = nil
        guard target.parentId != nil,
              let username = target.authorUsername, !username.isEmpty else { return }
        let mention = "@\(username) "
        // Match exact en préfixe (pas un `contains` qui confondrait @bob et @bobby).
        if !composerText.hasPrefix(mention) {
            composerText = mention + composerText
        }
        prefilledMention = mention
    }
}
