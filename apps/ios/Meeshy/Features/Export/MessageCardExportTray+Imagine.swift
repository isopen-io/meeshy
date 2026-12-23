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
        format.showAuthors || format.showTimes ? MessageCardAuthorPlacement.allCases : []
    }

    /// OÙ se posent les médias : au-dessus, en dessous, à gauche, à droite, en fond — rien sans image.
    static func mediaLayouts(_ kinds: [MessageCardMediaKind]) -> [MessageCardMediaLayout] {
        kinds.contains(where: \.isVisual) ? MessageCardMediaLayout.allCases : []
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

    /// Les durées d'une VIDÉO tirée d'un son — celles que le son offre ; rien
    /// pour une image fixe, rien quand une vidéo jointe fixe elle-même la durée,
    /// rien au-delà d'une minute : les quarts les remplacent (#14332).
    static func clipLengths(output: MessageCardOutput, media: [MessageCardMedia]) -> [MessageCardClipLength] {
        guard output == .video, !media.contains(where: { $0.kind == .video }), let sound = sound(media),
              clipQuarters(output: output, media: media).isEmpty else { return [] }
        return MessageCardClipLength.offered(forSoundDuration: sound.duration)
    }

    /// Au-delà d'une minute, la vidéo rend 1/4 · 2/4 · 3/4 · 4/4 de son média
    /// depuis le début, comme la vue Imager d'une œuvre (#14332, #13871).
    static func clipQuarters(output: MessageCardOutput, media: [MessageCardMedia]) -> [ImagerLengthChoice] {
        MessageCardMotionPlan.quarters(output, media: media)
    }

    /// Le passage à exporter se choisit quand la carte s'anime et que son média
    /// dure PLUS que l'extrait — sinon il part en entier, sans rien à choisir ;
    /// une part en quarts part du début, sans passage à glisser.
    static func excerpt(plan: MessageCardMotionPlan?, media: [MessageCardMedia]) -> MessageCardExcerpt? {
        guard let plan, clipQuarters(output: plan.output, media: media).isEmpty,
              let source = media.first(where: { $0.kind == .video }) ?? sound(media),
              let total = source.duration, total > plan.duration + 0.25 else { return nil }
        return MessageCardExcerpt(total: total, window: plan.clip, sound: source.kind == .audio ? source : nil)
    }
}

/// Le passage d'un son ou d'une vidéo que la carte animée emporte — ce que la bande d'extrait montre.
struct MessageCardExcerpt: Equatable {
    let total: Double
    let window: MessageCardClip
    /// Le son dont la bande montre l'onde — `nil` pour une vidéo, qui montre une règle.
    let sound: MessageCardMedia?

    /// Les hauteurs de la bande : l'onde du son entier (la même que la carte
    /// tant qu'il n'a pas été lu), une règle égale pour une vidéo.
    func levels(_ count: Int) -> [Double] {
        guard let sound else { return Array(repeating: 0.3, count: count) }
        return sound.samples.isEmpty
            ? MessageCardMedia.syntheticSamples(seed: sound.id, count: count)
            : MessageCardMedia.resample(sound.samples, count: count)
    }
}

/// Ce qu'une facette règle dans la vidéo d'un son ou d'une autre vidéo (#25966).
struct ImagerClipOffer: Equatable {
    let quarters: [ImagerLengthChoice]
    let lengths: [MessageCardClipLength]
    let excerpt: MessageCardExcerpt?
    let soundDuration: Double?

    static let none = ImagerClipOffer(quarters: [], lengths: [], excerpt: nil, soundDuration: nil)

    /// « Extrait » n'a d'effet que s'il reste une durée ou un passage à choisir.
    var isEmpty: Bool { quarters.isEmpty && lengths.isEmpty && excerpt == nil }

    static func of(output: MessageCardOutput, media: [MessageCardMedia], plan: MessageCardMotionPlan?) -> ImagerClipOffer {
        ImagerClipOffer(quarters: MessageCardTrayOffer.clipQuarters(output: output, media: media),
                        lengths: MessageCardTrayOffer.clipLengths(output: output, media: media),
                        excerpt: MessageCardTrayOffer.excerpt(plan: plan, media: media),
                        soundDuration: MessageCardTrayOffer.sound(media)?.duration)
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

    /// Au-delà d'une minute, la part rendue depuis le début (#14332) ; sinon la
    /// durée, et le passage qu'on glisse sur l'onde. Le passage reste HORS du
    /// défilement : deux glissements horizontaux se voleraient le doigt.
    @ViewBuilder
    var clipRow: some View {
        if !clip.quarters.isEmpty {
            row {
                ForEach(clip.quarters, id: \.quarter) { choice in
                    pill(ImagerLengthLabel.label(for: choice), selected: choice.quarter == clipQuarter) {
                        clipQuarter = choice.quarter
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(String(localized: "export.imager.length.title", defaultValue: "Quelle durée imager ?", bundle: .main))
        } else {
            HStack(spacing: 0) {
                if !clip.lengths.isEmpty {
                    clipLengths.frame(maxWidth: clip.excerpt == nil ? .infinity : Self.clipLengthsWidth)
                }
                if let excerpt = clip.excerpt {
                    MessageCardExcerptStrip(excerpt: excerpt, onMove: onExcerptStart)
                        .padding(.horizontal, MeeshySpacing.lg)
                }
            }
        }
    }

    private static let clipLengthsWidth: CGFloat = 168

    private var clipLengths: some View {
        let selected = format.disposition.clipLength.selected(among: clip.lengths, soundDuration: clip.soundDuration)
        return row {
            ForEach(clip.lengths, id: \.self) { length in
                pill(MessageCardExportText.clipLabel(length), selected: length == selected) {
                    format.disposition.clipLength = length
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(MessageCardExportText.text("export.card.clip.label", "Durée de la vidéo"))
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
