import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les blocs média de la rangée (aperçu de lien, renvoi, visuels, audio, fichiers, sticker)

extension FocalRow {
    /// La carte de conversation, la façade vidéo ou l'aperçu de lien du
    /// premier lien — le MÊME `BubbleLinkEmbed` que la bulle, dans Focal,
    /// Script et Rivière. Même garde que le texte
    /// (le widget audio qui héberge la légende n'a pas de carte en bulle non
    /// plus) ; un sticker ou un emoji seul ne porte aucun lien. La carte d'un
    /// sondage (#12640) se pose au même retrait, sous sa question.
    @ViewBuilder
    var linkEmbedBlock: some View {
        if content.sticker == nil, audioMode != .hostsCaption, let text = content.text, !text.isEmojiOnly {
            BubbleLinkEmbed(text: text, accentColor: input.accentHex, isDark: input.isDark)
                .padding(.leading, indent)
        }
        if let poll = content.poll {
            BubblePollCard(poll: poll, accentColor: input.accentHex, isDark: input.isDark, onSentBubble: false)
                .padding(.leading, indent)
        }
    }

    /// Matrice §5 « Envoi optimiste / échec » : « Bande orange de retry
    /// inchangée, exclue de la perspective ». Réutilise
    /// `BubbleFailedRetryBar` TELLE QUELLE (§1.3 — spinner, blink gaté
    /// Reduce Motion, a11y) ; seule sa POSE change : une bande compacte sous
    /// le contenu au retrait de colonne, à la place de l'onglet de bord de
    /// bulle. `onRetry` est câblé par l'hôte et consommé ici : un message
    /// échoué offre un moyen de le renvoyer.
    var isFailedOutgoing: Bool {
        content.isMe && content.meta.deliveryStatus == .failed
    }

    @ViewBuilder
    var failedRetrySection: some View {
        if isFailedOutgoing {
            BubbleFailedRetryBar(onRetry: { actions.onRetry?(input.localId) })
                .frame(width: 72, height: 28)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xs, style: .continuous))
                .padding(.leading, indent)
        }
    }

    var audioMode: FocalAudioMode { FocalAudioRouting.mode(for: content) }

    @ViewBuilder
    var visualBlock: some View {
        let items = FocalAudioRouting.visualAttachments(in: content)
        if carouselPresentation == .preview, items.count > 1, !items.contains(where: { $0.declaresViewOnce || $0.declaresBlur }) {
            previewCarousel(items)
        } else if !items.isEmpty {
            FocalAttachmentBlock(
                items: items,
                accentHex: input.accentHex,
                messageDeliveryStatus: content.meta.deliveryStatus ?? .sent,
                onMediaTap: actions.onMediaTap,
                onConsumeViewOnce: actions.onConsumeViewOnce,
                onReactToAttachment: actions.onReactToAttachment,
                maxWidth: FocalMediaGridLayout.gridWidth(rowWidth: input.availableWidth)
            )
        }
    }

    /// **L'aperçu d'appui long fait défiler les visuels** (#18824) : le
    /// carrousel de la bulle, en présentation d'aperçu, à la largeur de la grille.
    private func previewCarousel(_ items: [MessageAttachment]) -> some View {
        BubbleCarouselView(
            items: items,
            carouselIndex: .constant(0),
            showCarousel: .constant(true),
            fullscreenAttachment: .constant(nil),
            contactColor: input.accentHex,
            messageDeliveryStatus: content.meta.deliveryStatus ?? .sent,
            isDark: input.isDark,
            containerWidth: FocalMediaGridLayout.gridWidth(rowWidth: input.availableWidth)
        )
        .clipShape(RoundedRectangle(cornerRadius: FocalMetrics.Media.radius, style: .continuous))
        .padding(.leading, FocalMetrics.Row.contentIndent)
    }

    @ViewBuilder
    var audioBlock: some View {
        if audioMode != .none {
            FocalAudioBlock(
                content: content,
                accentHex: input.accentHex,
                isDark: input.isDark,
                allAudioItems: input.allAudioItems,
                hostMessage: input.audioHostMessage,
                translatedAudios: input.translatedAudios,
                mentionDisplayNames: input.mentionDisplayNames,
                conversationName: input.conversationName,
                // Le drapeau-toggle de la rangée pilote AUSSI la piste audio
                // et ses segments karaoké — même bascule
                // que le texte (`activeDisplayLangCode`), une seule loi.
                activeAudioLanguage: input.activeDisplayLangCode,
                voiceConsentMissing: input.voiceConsentMissing,
                onPlayAudio: actions.onPlayAudio,
                onChooseAudioLanguage: actions.onSetActiveDisplayLanguage.map { [id = content.messageId] choose in { choose(id, $0) } },
                onShowTranslationDetail: actions.onShowTranslationDetail,
                onReplyTap: actions.onReplyTap,
                onStoryReplyTap: actions.onStoryReplyTap,
                onQuotedAuthorTap: actions.onQuotedAuthorTap,
                onQuotedMediaTap: actions.onQuotedMediaTap,
                audioQueueTailProvider: actions.audioQueueTailProvider,
                onTapConsentNotice: actions.onTapConsentNotice,
                onMediaTap: actions.onMediaTap
            )
        }
    }

    /// Pièces jointes non-média (fichier) de `content.attachments`, panier
    /// `.nonMedia`/`.mixed` — même switch que `visualBlock`/`audioBlock`
    /// (`FocalAudioRouting`), un accesseur pur par consommateur, patron
    /// déjà établi trois fois dans ce chantier (`BubbleStandardLayout`,
    /// `MessageAccessibilityLabelComposer`, ici).
    private var nonMediaAttachments: [MessageAttachment] {
        switch content.attachments {
        case .nonMedia(let items): return items
        case .mixed(_, _, let items): return items
        case .none, .visualGrid, .audio: return []
        }
    }

    /// Lieu partagé (`content.location`) et fichiers (`nonMediaAttachments`)
    /// — corrige la rangée VIDE d'un message « lieu seul »/« fichier seul »
    /// (voir doc de tête de `FocalNonMediaBlock`). Même garde que
    /// `textOrEmojiBlock` : `audioMode == .hostsCaption` ⇒ la bulle
    /// n'atteint jamais `textBubbleContent` non plus (elle héberge la
    /// légende DANS le widget audio) — parité bulle assumée, pas une
    /// correction inventée pour ce cas résiduel.
    @ViewBuilder
    var nonMediaBlock: some View {
        if FocalNonMediaGate.shouldRender(
            hasSharedPlace: content.location != nil,
            nonMediaCount: nonMediaAttachments.count,
            audioMode: audioMode
        ) {
            // Cartes RÉELLES (LocationMessageView + BubbleAttachmentView, réutilisées
            // telles quelles) : un document est ouvrable en Focal.
            FocalNonMediaBlock(
                items: nonMediaAttachments,
                isDark: input.isDark,
                location: content.location,
                accentHex: input.accentHex,
                isMe: content.isMe,
                contactCardScope: content.contactCardScope,
                onTapLocation: actions.onTapLocation,
                locationSender: BubbleLocationSender(userId: input.senderId, name: input.senderDisplayName,
                                                     avatarURL: input.senderAvatarURL, accentColor: input.senderColorHex,
                                                     ring: input.senderRing),
                sentAt: input.sentAt,
                onShareFile: actions.onShareFile,
                messageDeliveryStatus: content.meta.deliveryStatus ?? .sent
            )
        }
    }

    /// **Le sticker se DESSINE en Focal, Script et Rivière comme en Bulles.**
    ///
    /// Ces trois modes partagent cette rangée, qui « reproduit en une seule
    /// décision » ce que `BubbleStandardLayout` fait — sticker compris. Sans
    /// ce cas, un message-sticker serait rendu par son texte de repli,
    /// c'est-à-dire par l'emoji du gabarit quand il en a un, et par rien
    /// quand il n'en a pas.
    ///
    /// Le dessin n'est pas recopié : `MessageStickerArtwork` est l'atome que la
    /// bulle monte aussi. Une règle qui divergerait — la priorité gabarit →
    /// image → emoji, la place réservée avant rasterisation, le mouvement —
    /// divergerait pour les quatre modes à la fois, donc pour aucun.
    ///
    /// Il vient AVANT l'emoji-only : un sticker gabarit porte un emoji de repli
    /// (`wireEmoji`), si bien qu'un message-sticker peut satisfaire
    /// `isEmojiOnly` et se faire rendre comme un gros emoji — le repli servi à
    /// la place de la chose, alors que la chose est disponible.
    ///
    /// Le côté est celui de la rangée, plus petit que dans la bulle : le Focal
    /// tient une colonne de texte, pas une carte.
    ///
    /// Une fusion de deux moitiés (#22858) est plus grande que les autres, du
    /// même rapport que dans la bulle, et signée de ses deux auteurs.
    @ViewBuilder
    func stickerBlock(_ sticker: BubbleContent.Sticker) -> some View {
        if let signature = sticker.fusion?.signature {
            VStack(alignment: .leading, spacing: 2) {
                StickerFusionSignature(text: signature)
                stickerArtwork(sticker)
            }
            .padding(.leading, indent)
        } else {
            stickerArtwork(sticker)
                .padding(.leading, indent)
        }
    }

    private func stickerArtwork(_ sticker: BubbleContent.Sticker) -> some View {
        let side = BubbleSticker.displaySide(
            fused: sticker.fusion != nil,
            containerWidth: nil,
            unit: FocalMetrics.Sticker.side
        )
        return MessageStickerArtwork(sticker: sticker, side: side)
            .stickerFloat()
            .stickerSheetOnTap(sticker: sticker, isMine: content.isMe, senderName: content.senderName)
            .accessibilityLabel(BubbleSticker.accessibilityLabel(for: sticker))
    }
}
