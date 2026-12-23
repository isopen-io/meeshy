import SwiftUI
import MeeshySDK
import MeeshyUI

enum ImagerLengthLabel {

    static func label(for choice: ImagerLengthChoice) -> String {
        String(format: String(localized: "export.imager.length.option", defaultValue: "%1$lld/4 · %2$@", bundle: .main),
               choice.quarter.rawValue, clock(choice.duration))
    }

    static func clock(_ seconds: TimeInterval) -> String {
        MediaFormat.duration(seconds, style: .clockPromotingHours)
    }
}

/// Ce que les réglages d'en-tête, de noms et de médias OFFRENT — un réglage n'existe
/// que s'il change la carte (loi 4 : un contrôle existe s'il a un effet).
/// Lois pures, lues par le plateau et par leurs témoins.
enum MessageCardTrayOffer {

    /// L'orientation de l'en-tête ne se règle que s'il y a un en-tête à orienter.
    static func headerOrientations(_ format: MessageCardFormat, hasTitle: Bool) -> [MessageCardHeaderOrientation] {
        format.showDate || (format.showConversationTitle && hasTitle) ? MessageCardHeaderOrientation.allCases : []
    }

    /// La place des noms ne se règle que si une ligne de nom (ou d'heure) est peinte.
    static func placements(_ format: MessageCardFormat) -> [MessageCardAuthorPlacement] {
        format.replyIdentity != .hidden || format.quotedIdentity != .hidden || format.showTimes ? MessageCardAuthorPlacement.allCases : []
    }

    /// OÙ se posent les médias : au-dessus, en dessous, à gauche, à droite, en fond —
    /// un son seul n'a pas de côté (#26087).
    static func mediaLayouts(_ kinds: [MessageCardMediaKind]) -> [MessageCardMediaLayout] {
        if kinds.contains(where: \.isVisual) { return MessageCardMediaLayout.allCases }
        return kinds.contains(.audio) ? [.above, .below, .backdrop] : []
    }

    /// COMMENT ils s'agencent : dès deux visuels, et jamais en fond — le fond n'en montre qu'un (#9235).
    static func arrangements(_ format: MessageCardFormat, kinds: [MessageCardMediaKind]) -> [MessageCardMediaArrangement] {
        kinds.filter(\.isVisual).count > 1 && format.disposition.mediaLayout != .backdrop ? MessageCardMediaArrangement.allCases : []
    }

    /// « Auteur du média » : hors fond, pour un visuel dont on sait qui l'a posté.
    static func offersMediaAuthor(_ format: MessageCardFormat, hasMediaAuthors: Bool) -> Bool {
        hasMediaAuthors && format.disposition.mediaLayout != .backdrop
    }

    /// Les représentations du son : seulement s'il y a un son.
    static func audioStyles(_ kinds: [MessageCardMediaKind]) -> [MessageCardAudioStyle] {
        kinds.contains(.audio) ? MessageCardAudioStyle.allCases : []
    }

    /// Le son de la carte — celui dont « Médias » règle la transcription, le minuteur et la durée (#8979).
    static func sound(_ media: [MessageCardMedia]) -> MessageCardMedia? {
        media.first { $0.kind == .audio }
    }

    /// La transcription ne se montre ou ne se masque que si le son en a une.
    static func offersTranscript(_ media: [MessageCardMedia]) -> Bool {
        sound(media)?.transcript != nil
    }

    /// Le minuteur se montre ou se masque pour tout son.
    static func offersTimer(_ media: [MessageCardMedia]) -> Bool {
        sound(media) != nil
    }

    /// La police de la transcription — le catalogue de la facette « Police » —
    /// ne se choisit que pour une transcription montrée.
    static func transcriptTypefaces(_ format: MessageCardFormat, media: [MessageCardMedia]) -> [MessageCardTypefaceID] {
        offersTranscript(media) && format.disposition.showsTranscript ? MessageCardTypefaceID.allCases : []
    }
}

// MARK: - Les réglages de « Médias », « Lien » et « Format »

extension MessageCardExportTray {

    var mediaPlaceRow: some View {
        row {
            ForEach(MessageCardTrayOffer.mediaLayouts(media.map(\.kind)), id: \.self) { layout in
                symbolTile(MessageCardExportText.mediaLayoutLabel(layout), MessageCardExportSymbols.mediaLayout(layout),
                           selected: layout == format.disposition.mediaLayout) { format.disposition.mediaLayout = layout }
            }
        }
    }

    var arrangementRow: some View {
        row {
            ForEach(MessageCardTrayOffer.arrangements(format, kinds: media.map(\.kind)), id: \.self) { arrangement in
                symbolTile(MessageCardExportText.arrangementLabel(arrangement), MessageCardExportSymbols.arrangement(arrangement),
                           selected: arrangement == format.disposition.mediaArrangement) { format.disposition.mediaArrangement = arrangement }
            }
        }
    }

    /// Une vignette par visuel : la garder ou la retirer ; et, quand la carte
    /// n'en montre qu'un (« une seule », « en fond »), choisir lequel.
    var pickRow: some View {
        let ids = card.visuals.map(\.id)
        return row {
            ForEach(Array(card.visuals.enumerated()), id: \.element.id) { index, visual in
                let kind = kinds[visual.id] ?? .image
                let selected = card.isExclusive ? visual.id == card.featured : visual.kept
                chip(MessageCardExportText.featuredLabel(kind, position: index + 1, count: ids.count), selected: selected) {
                    choices.pick = choices.pick.tapping(visual.id, among: ids, exclusive: card.isExclusive)
                } content: {
                    MessageCardFeaturedThumb(picture: thumbs.pictures.images[visual.id], kind: kind, side: Self.pickSide)
                        .opacity(visual.kept ? 1 : 0.35)
                        .overlay {
                            if !visual.kept {
                                Image(systemName: "eye.slash.fill").font(.title3).foregroundStyle(.primary)
                            }
                        }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(ImagerWords.facet(.pick))
    }

    private static let pickSide: CGFloat = 64

    /// Le style du son, puis sa transcription et son minuteur, puis la police de la transcription.
    var soundRow: some View {
        let typefaces = MessageCardTrayOffer.transcriptTypefaces(format, media: media)
        return row {
            ForEach(MessageCardTrayOffer.audioStyles(media.map(\.kind)), id: \.self) { style in
                symbolTile(MessageCardExportText.audioStyleLabel(style), MessageCardExportSymbols.audioStyle(style),
                           selected: style == format.disposition.audioStyle) { format.disposition.audioStyle = style }
            }
            rule
            if MessageCardTrayOffer.offersTranscript(media) {
                pill(MessageCardExportText.text("export.card.media.transcript", "Transcription"), selected: format.disposition.showsTranscript) {
                    format.disposition.showsTranscript.toggle()
                }
            }
            if MessageCardTrayOffer.offersTimer(media) {
                pill(MessageCardExportText.text("export.card.media.timer", "Minuteur"), selected: format.disposition.showsTimer) {
                    format.disposition.showsTimer.toggle()
                }
            }
            if !typefaces.isEmpty {
                rule
                transcriptTypefaces(typefaces)
            }
        }
    }

    private func transcriptTypefaces(_ typefaces: [MessageCardTypefaceID]) -> some View {
        let current = format.disposition.transcriptTypeface ?? format.template.typeface
        return HStack(spacing: MeeshySpacing.xs) {
            ForEach(typefaces, id: \.self) { typeface in
                chip(MessageCardExportText.typefaceLabel(typeface), selected: typeface == current) {
                    format.disposition.transcriptTypeface = typeface
                } content: {
                    Text(verbatim: "Aa")
                        .font(MessageCardFontStyle.font(typeface.typeface.replyFace, size: 18))
                        .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(MessageCardExportText.text("export.card.media.transcriptFont", "Police de la transcription"))
    }

    /// Écouter et tirer les bords d'abord, puis les durées, « Tout » en tête. La
    /// bande reste HORS du défilement : deux glissements horizontaux se
    /// voleraient le doigt.
    var clipRow: some View {
        VStack(spacing: MeeshySpacing.xs) {
            HStack(alignment: .top, spacing: MeeshySpacing.md) {
                ImagerListenButton(player: clipPlayer, isEnabled: !clipLoading, listen: onListen)
                if let law = clip.law, let total = clip.total {
                    MessageCardExcerptStrip(clip: clip, law: law, total: total,
                                            onSlide: { clipChoice.slide(to: $0) }, onTrim: { clipChoice.trim(to: $0) })
                } else if clipLoading {
                    ProgressView().frame(minHeight: MeeshyControlSize.tapTarget)
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
            if clip.lengths.count > 1 { clipLengths }
        }
    }

    private var clipLengths: some View {
        row {
            ForEach(clip.lengths, id: \.self) { length in
                pill(clip.label(length), selected: length == clip.length) {
                    clipChoice.pickLength(from: clip.window)
                    format.disposition.clip = length
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(clip.law?.isGIF == true
            ? String(localized: "export.imager.length.title", defaultValue: "Quelle durée imager ?", bundle: .main)
            : MessageCardExportText.text("export.card.clip.label", "Durée de la vidéo"))
    }

    var linkFormRow: some View {
        row {
            ForEach(card.link?.forms ?? [], id: \.self) { form in
                symbolTile(ImagerWords.linkForm(form), ImagerSymbols.linkForm(form), selected: form == card.link?.form) {
                    format.disposition.linkForm = form
                }
            }
        }
    }

    var linkPlaceRow: some View {
        row {
            ForEach(ImagerLinkPlace.allCases, id: \.self) { place in
                symbolTile(ImagerWords.linkPlace(place), ImagerSymbols.linkPlace(place), selected: place == format.disposition.linkPlace) {
                    format.disposition.linkPlace = place
                }
            }
        }
    }

    /// Le format de l'image — la toile dessinée à son rapport, sous son nom.
    var aspectRow: some View {
        row {
            ForEach(MessageCardAspect.allCases, id: \.self) { aspect in
                tile(MessageCardExportText.aspectLabel(aspect), selected: aspect == format.disposition.aspect) {
                    format.disposition.aspect = aspect
                } content: {
                    MessageCardAspectGlyph(aspect: aspect)
                }
                .accessibilityValue(aspect.ratio ?? "")
            }
        }
    }

    var headerRow: some View {
        row {
            ForEach(MessageCardTrayOffer.headerOrientations(format, hasTitle: hasTitle), id: \.self) { orientation in
                symbolTile(MessageCardExportText.headerLabel(orientation), MessageCardExportSymbols.header(orientation),
                           selected: orientation == format.disposition.headerOrientation) { format.disposition.headerOrientation = orientation }
            }
        }
    }

    var tiltRow: some View {
        row {
            ForEach(MessageCardTilt.allCases, id: \.self) { tilt in
                symbolTile(MessageCardExportText.tiltLabel(tilt), MessageCardExportSymbols.tilt(tilt),
                           selected: tilt == format.disposition.tilt) { format.disposition.tilt = tilt }
            }
        }
    }
}

/// La toile d'un format, dessinée à son rapport — l'adaptatif montre sa hauteur qui s'étire.
struct MessageCardAspectGlyph: View {
    let aspect: MessageCardAspect

    var body: some View {
        let height = aspect.fixedHeight ?? 1500
        let ratio = CGFloat(aspect.width / height)
        let side: CGFloat = 32
        let size = ratio >= 1 ? CGSize(width: side, height: side / ratio) : CGSize(width: side * ratio, height: side)
        ZStack {
            RoundedRectangle(cornerRadius: MeeshyRadius.xxs, style: .continuous)
                .strokeBorder(Color.primary, style: StrokeStyle(lineWidth: MeeshyBorder.strong, dash: aspect == .auto ? [3, 3] : []))
                .frame(width: size.width, height: size.height)
            if let ratio = aspect.ratio {
                Text(verbatim: ratio)
                    .font(.caption2.weight(.bold))
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
                    .frame(width: max(size.width, 30))
            }
        }
        .accessibilityHidden(true)
    }
}

/// La vignette d'un visuel parmi lesquels on choisit — ses pixels dès qu'ils
/// sont chargés, son pictogramme en attendant.
struct MessageCardFeaturedThumb: View {
    let picture: CGImage?
    let kind: MessageCardMediaKind
    var side: CGFloat = MeeshyControlSize.tapTarget

    var body: some View {
        ZStack {
            if let picture {
                Image(decorative: picture, scale: 1)
                    .resizable()
                    .scaledToFill()
            } else {
                Image(systemName: kind == .video ? "video" : "photo").font(.title3)
            }
            if kind == .video {
                Image(systemName: "play.fill")
                    .font(.caption2)
                    .foregroundStyle(.white)
                    .shadow(radius: 2)
            }
        }
        .frame(width: side, height: side)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus, style: .continuous))
        .accessibilityHidden(true)
    }
}
