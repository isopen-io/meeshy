import SwiftUI
import MeeshySDK
import MeeshyUI

/// Rendu d'un attachment a l'interieur d'une bulle. Dispatch sur le type :
/// image, video, audio, file (code/document), location.
///
/// Was: ThemedMessageBubble.attachmentView(_:) (lignes 982-1060).
///
/// La sheet de partage de fichier et le fullscreen de localisation restent
/// possedes par la god view ; on remonte les actions via callbacks pour
/// ne pas dupliquer l'etat.
///
/// Pas d'Equatable : `MeeshyMessageAttachment` n'est pas Equatable cote SDK
/// et cette vue n'est pas une cellule de liste critique.
struct BubbleAttachmentView: View {
    let attachment: MessageAttachment
    let isMe: Bool
    let isDark: Bool
    let accentHex: String
    var transcription: MessageTranscription? = nil
    var translatedAudios: [MessageTranslatedAudio] = []
    var onShareFile: ((URL) -> Void)? = nil
    var onTapLocation: ((MessageAttachment) -> Void)? = nil
    /// Phase 5: forwarded to the audio router so taps route through
    /// `ConversationViewModel.playAudio(attachmentId:)`. Nil-default keeps
    /// non-audio attachment renders unchanged.
    var onPlayAudio: ((String) -> Void)? = nil
    /// Ouvre la vidéo en plein écran — la seule lecture qu'une vidéo du fil
    /// connaisse (#8231). Nil : le poster reste inerte.
    var onOpenVideo: ((MessageAttachment) -> Void)? = nil
    /// #13622 — ce que la conversation permet à une carte de visite de résoudre.
    var contactCardScope: ContactCardResolutionScope = .unknown
    /// L'accusé du message qui porte la pièce : un document encore local dit
    /// sur sa carte qu'il monte ou qu'il a échoué (#25138).
    var messageDeliveryStatus: Message.DeliveryStatus = .sent
    /// De qui et de quand, pour la feuille du Kernel d'un document (#22602).
    var provenance: KernelProvenance? = nil

    var body: some View {
        switch attachment.type {
        case .image:
            ImageViewerView(
                attachment: attachment,
                context: .messageBubble,
                accentColor: accentHex
            )

        case .video:
            // Chemin mort en pratique — une vidéo passe par `visualMediaGrid`
            // (`BubbleStandardLayout`). S'il était atteint, il suivrait la même
            // règle que le fil (#8231) : trois contrôles, et le toucher de la
            // vidéo hors contrôles remis à l'hôte qui ouvre le plein écran.
            VideoAvailabilityResolver(attachment: attachment) { availability, onDownload in
                MeeshyVideoPlayer(
                    attachment: attachment,
                    style: .inline,
                    controls: .inlineMinimal,
                    accentColor: accentHex,
                    frame: .bubble,
                    availability: availability,
                    surfaceTapExpands: true,
                    onDownload: onDownload,
                    onExpand: { onOpenVideo?(attachment) }
                )
            }

        case .audio:
            // Cohérence avec case .video : on wrap dans un resolver qui
            // résout cache → policy → downloader. AudioMediaView (utilisé
            // par BubbleStandardLayout.mediaStandaloneView) garde sa propre
            // orchestration multi-langue ; ce chemin de fallback ne supporte
            // que le cas mono-langue (attachment.fileUrl), suffisant pour
            // les attachments audio mixés à un autre contenu de la bulle.
            // Phase 5: wrapped in `AudioBubbleRouter` so playback survives
            // scroll-off and routes through the shared coordinator engine
            // when this attachment is the active one.
            AudioAvailabilityResolver(attachment: attachment) { availability, onDownload in
                AudioBubbleRouter(
                    attachmentId: attachment.id,
                    attachment: attachment,
                    accentColorHex: accentHex,
                    transcription: transcription,
                    translatedAudios: translatedAudios.filter { $0.attachmentId == attachment.id },
                    autoRevealTranscription: isMe || UserPreferencesManager.shared.audio.autoTranscribeIncoming,
                    onRequestTranscription: {
                        Task {
                            try? await AttachmentService.shared.requestTranscription(
                                attachmentId: attachment.id, force: false
                            )
                        }
                    },
                    availability: availability,
                    onDownload: onDownload,
                    onPlayRequest: { onPlayAudio?(attachment.id) }
                )
            }

        case .file:
            // Une vCard n'est pas un document : c'est une carte de visite
            // (#8101). Testée AVANT la détection de code, qui lirait le
            // `text/vcard` comme du texte brut.
            filePiece

        case .location:
            // Rendu unique (Task 14): `SharedPlace` reste le
            // véhicule même ici, alors que `MessageAttachment` ne porte que
            // lat/lon + originalName (pas d'adresse — même limite que
            // CommentMediaView/FeedView, cf. leurs commentaires `SharedPlace`).
            // Le fallback textuel sans coordonnées a été retiré : une fois la
            // position validée et hissée par le gateway (Task 7/8), un message
            // de type `.location` porte toujours lat/lon, ce cas devenait
            // inatteignable.
            if let lat = attachment.latitude, let lon = attachment.longitude {
                LocationMessageView(
                    place: SharedPlace(
                        latitude: lat,
                        longitude: lon,
                        name: attachment.originalName.isEmpty ? nil : attachment.originalName
                    ),
                    accentColor: accentHex,
                    onTapFullscreen: { onTapLocation?(attachment) }
                )
                .modifier(MediaZoomSource(id: MediaZoomLaw.placeID(latitude: lat, longitude: lon), cornerRadius: LocationCardMetrics.cornerRadius))
            }
        }
    }

    /// La carte, l'avancée de son transfert, et l'appui long qui la vise quand le message porte d'autres pièces.
    private var filePiece: some View {
        fileCard.modifier(PieceUploadOverlay(attachment: attachment, accentColor: accentHex, deliveryStatus: messageDeliveryStatus))
            .modifier(PieceDownloadOverlay(attachment: attachment, accentColor: accentHex, enabled: isDocumentCard))
            .modifier(MessagePieceLongPress(attachmentId: attachment.id, enabled: !ComposableAttachment.isProtected(attachment), alone: true))
    }

    private var isDocumentCard: Bool {
        !attachment.isContactCard
            && CodeLanguage.detect(fileName: attachment.originalName, mimeType: attachment.mimeType) == nil
    }

    @ViewBuilder
    private var fileCard: some View {
        if attachment.isContactCard {
            ContactCardView(attachment: attachment, isMe: isMe, accentHex: accentHex, scope: contactCardScope)
                .equatable()
        } else if let lang = CodeLanguage.detect(fileName: attachment.originalName, mimeType: attachment.mimeType) {
            CardButtonGateReader { openGate in
                CodeViewerView(
                    attachment: attachment,
                    language: lang,
                    context: .messageBubble,
                    accentColor: accentHex,
                    openGate: openGate
                )
            }
            .modifier(ElasticPress())
        } else {
            CardButtonGateReader { openGate in
                DocumentViewerView(
                    attachment: attachment,
                    context: .messageBubble,
                    accentColor: accentHex,
                    isMe: isMe,
                    openGate: openGate,
                    fullSheet: { KernelKeepableDocument(sheet: $0, provenance: provenance) }
                )
            }
            .modifier(ElasticPress())
        }
    }
}
