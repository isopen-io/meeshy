import Foundation

/// Un média posé dans son bloc — position RELATIVE au coin du bloc.
struct MessageCardMediaSlot {
    let media: MessageCardMedia
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    /// Les visuels non montrés, comptés sur la DERNIÈRE tuile — « +n » (#9235).
    var overflow: Int = 0

    func shifted(by dy: Double) -> MessageCardMediaSlot {
        MessageCardMediaSlot(media: media, x: x, y: y + dy, width: width, height: height, overflow: overflow)
    }
}

/// La ligne qui nomme qui a posté les visuels (#9235) — au-dessus d'eux ou en
/// signature dessous, comme le nom d'un message.
struct MessageCardMediaCredit {
    let text: String
    /// Le haut de la ligne, relatif au bloc.
    let top: Double
    let placement: MessageCardAuthorPlacement
}

/// Un bloc de médias : les images (ou premières images) en haut, le son
/// dessous, et la transcription du son sous sa représentation (#8979).
struct MessageCardMediaBlock {
    /// Le décalage du bloc par rapport à la colonne de texte — un bloc agrandi
    /// au pincement déborde dans les marges, un bloc réduit se centre (#8979).
    let x: Double
    let width: Double
    /// L'échelle EFFECTIVE du bloc — celle du pincement, bornée à ce qui laisse
    /// sa place minimale au texte (revue #8979).
    let scale: Double
    let slots: [MessageCardMediaSlot]
    let credit: MessageCardMediaCredit?
    let audio: MessageCardMedia?
    let audioStyle: MessageCardAudioStyle
    let audioTop: Double
    let audioHeight: Double
    let transcript: MessageCardTranscriptBlock?
    let transcriptTop: Double
    let height: Double

    /// La hauteur de la zone « Médias » — la transcription a la sienne.
    var mediaHeight: Double { transcript == nil ? height : audioTop + audioHeight }
}

/// La place où le bloc de médias se pose.
struct MessageCardMediaSpace {
    let columnWidth: Double
    let canvasWidth: Double
    let budget: Double
    /// Ce que le bloc ne dépasse pas quand un lien partage la carte (#25964) — sans lien, infini.
    let ceiling: Double
}

/// **OÙ VONT LES MÉDIAS** (#8692, #9235) — au-dessus ou au-dessous de la
/// réponse, dans une colonne à sa gauche ou à sa droite, ou un visuel en fond ;
/// et, à leur place, un seul, la grille ou une disposition de post. À l'échelle
/// 1, un visuel ne dépasse pas `visualShare` du budget ; agrandi au pincement,
/// le bloc ne prend JAMAIS la place minimale du texte — le moteur borne son
/// échelle (`mediaScaleLimit`, revue #8979) : le texte garde toujours de quoi se lire.
struct MessageCardMediaPlan {
    let above: MessageCardMediaBlock?
    let below: MessageCardMediaBlock?
    /// La colonne posée à côté de la réponse (#9235).
    let beside: MessageCardMediaBlock?
    let besideIsLeft: Bool
    let backdrop: MessageCardMedia?

    static let visualShare: Double = 0.42
    /// La hauteur que des visuels gardent, même dans une carte serrée.
    static let floor: Double = 160
    /// Celle qu'ils gardent quand un son partage leur bloc avec un lien (#25964).
    static let sharedFloor: Double = 96
    /// À côté de la réponse, la colonne ne s'ADDITIONNE pas au texte : elle peut monter plus haut.
    static let besideVisualShare: Double = 0.62
    static let gap: Double = 16
    /// Ce qu'un bloc agrandi laisse au bord de la carte.
    static let bleed: Double = 24
    /// L'espace entre la colonne de médias et la réponse.
    static let besideGap: Double = 40
    /// La part de la colonne de texte qu'une colonne de médias prend à l'échelle 1 — et ses bornes.
    static let besideShare: Double = 0.42
    static let besideShares: ClosedRange<Double> = 0.25...0.6
    /// Le rapport hauteur / largeur minimal d'une disposition de post dans une colonne.
    static let columnPostRatio: Double = 1.4

    /// La largeur d'une colonne de médias : sa part de la colonne de texte, que le pincement élargit.
    static func besideWidth(textWidth: Double, scale: Double) -> Double {
        (textWidth * min(besideShares.upperBound, max(besideShares.lowerBound, besideShare * scale))).rounded()
    }

    /// La hauteur de la REPRÉSENTATION d'un son, minuteur compris, à l'échelle 1.
    static func audioHeight(_ style: MessageCardAudioStyle, timer: Bool = true) -> Double {
        switch style {
        case .wave: return MessageCardAudioMetrics.waveArea + (timer ? MessageCardAudioMetrics.clockRow : 0)
        case .pill: return 128
        case .spectrum: return MessageCardAudioMetrics.spectrumArea + (timer ? MessageCardAudioMetrics.clockRow : 0)
        case .ticket: return 150
        }
    }

    /// Une photo remplit la colonne (plafonnée par `cap`, recadrée) ; un STICKER
    /// prend un cadre à SON rapport, centré, jamais plus haut que `cap` (#10915).
    fileprivate static func single(_ media: MessageCardMedia, width: Double, cap: Double) -> MessageCardMediaSlot {
        guard media.isSticker else {
            return MessageCardMediaSlot(media: media, x: 0, y: 0, width: width, height: min(cap, (width / media.aspect).rounded()))
        }
        let frame = MessageCardSticker.frame(aspect: media.aspect, width: width, cap: cap)
        return MessageCardMediaSlot(media: media, x: ((width - frame.width) / 2).rounded(.down), y: 0, width: frame.width, height: frame.height)
    }

    /// Les visuels PEINTS, agencés dans `width` : un seul, la grille, ou une
    /// disposition de post — `total` compte tous les visuels, pour le « +n ».
    /// - Parameter column: le bloc est une COLONNE à côté de la réponse — une
    ///   disposition de post y prend une boîte en portrait, sinon ses tuiles s'écrasent.
    static func arranged(_ visuals: [MessageCardMedia], total: Int, arrangement: MessageCardMediaArrangement,
                         width: Double, cap: Double, column: Bool = false) -> [MessageCardMediaSlot] {
        guard visuals.count > 1 else { return visuals.first.map { [single($0, width: width, cap: cap)] } ?? [] }
        if let mode = arrangement.postLayout { return post(visuals, total: total, mode: mode, width: width, cap: cap, column: column) }
        guard arrangement == .mosaic else { return [single(visuals[0], width: width, cap: cap)] }
        let slots = mosaic(visuals, width: width, cap: cap)
        let rest = max(0, total - visuals.count)
        return slots.enumerated().map { index, slot in
            var last = slot
            if index == slots.count - 1 { last.overflow = rest }
            return last
        }
    }

    /// Une, deux, trois ou quatre images : une pleine largeur, deux côte à
    /// côte, deux puis une, ou deux par deux.
    static func mosaic(_ visuals: [MessageCardMedia], width: Double, cap: Double) -> [MessageCardMediaSlot] {
        guard visuals.count > 1 else { return visuals.first.map { [single($0, width: width, cap: cap)] } ?? [] }
        let half = ((width - gap) / 2).rounded(.down)
        let rows = Double((visuals.count + 1) / 2)
        let cell = min(half, ((cap - gap * (rows - 1)) / rows).rounded(.down))
        return visuals.enumerated().map { index, media in
            let row = Double(index / 2)
            let lastAlone = visuals.count % 2 == 1 && index == visuals.count - 1
            return MessageCardMediaSlot(
                media: media,
                x: lastAlone || index % 2 == 0 ? 0 : half + gap,
                y: row * (cell + gap),
                width: lastAlone ? width : half,
                height: cell
            )
        }
    }

    /// **Les dispositions des POSTS** — vague, hero, sinusoïde : les cadres de
    /// `MosaicLayout`, la loi du fil, posés dans une boîte de `width` au rapport
    /// du mode (bornée par `cap`). Une seule géométrie pour le fil et la carte.
    static func post(_ visuals: [MessageCardMedia], total: Int, mode: MosaicLayoutMode, width: Double, cap: Double,
                     column: Bool = false) -> [MessageCardMediaSlot] {
        let ratio = Double(MosaicLayout.aspectRatio(mode: mode))
        let height = min(cap, (width * (column ? max(ratio, columnPostRatio) : ratio)).rounded())
        return MosaicLayout.tiles(sceneCount: max(total, visuals.count), mode: mode).compactMap { tile in
            guard tile.sceneIndex < visuals.count else { return nil }
            return MessageCardMediaSlot(
                media: visuals[tile.sceneIndex],
                x: (Double(tile.x) * width).rounded(),
                y: (Double(tile.y) * height).rounded(),
                width: (Double(tile.width) * width).rounded(),
                height: (Double(tile.height) * height).rounded(),
                overflow: tile.overflow
            )
        }
    }
}

extension MessageCardLayoutEngine {

    /// Le plan des médias de la carte, à l'échelle `scale` et avec au plus
    /// `transcriptLines` lignes de transcription (0 : masquée) — le moteur
    /// règle les deux pour que la carte tienne (revue #8979).
    func mediaPlan(in space: MessageCardMediaSpace, scale: Double, transcriptLines: Int) -> MessageCardMediaPlan {
        let width = space.columnWidth
        let disposition = input.disposition
        let painted = disposition.bodyVisuals(of: input.media)
        let heroID = disposition.heroVisual(of: input.media)?.id
        let total = input.media.filter { $0.kind.isVisual && $0.id != heroID }.count
        let audio = input.media.first { $0.kind == .audio }
        let share = max(MessageCardMediaPlan.floor, space.budget * MessageCardMediaPlan.visualShare) * scale
        let cap = min(share, visualCeiling(space.ceiling, visuals: painted, audio: audio, scale: scale))
        let placement = disposition.effectiveMediaLayout(hasVisuals: !painted.isEmpty)
        if placement.isBeside {
            let cap = max(MessageCardMediaPlan.floor, space.budget * MessageCardMediaPlan.besideVisualShare) * scale
            let side = MessageCardMediaPlan.besideWidth(textWidth: width, scale: scale)
            let slots = MessageCardMediaPlan.arranged(painted, total: total, arrangement: disposition.mediaArrangement, width: side, cap: cap, column: true)
            let block = mediaBlock(slots: slots, audio: audio, x: 0, width: side, columnWidth: side, scale: scale, transcriptLines: transcriptLines)
            return MessageCardMediaPlan(above: nil, below: nil, beside: block, besideIsLeft: placement == .left, backdrop: nil)
        }
        let blockWidth = min(space.canvasWidth - 2 * MessageCardMediaPlan.bleed, (width * scale).rounded())
        let offset = ((width - blockWidth) / 2).rounded()
        let block: ([MessageCardMediaSlot]) -> MessageCardMediaBlock? = { slots in
            mediaBlock(slots: slots, audio: audio, x: offset, width: blockWidth, columnWidth: width, scale: scale, transcriptLines: transcriptLines)
        }
        if soundIsBehind {
            return MessageCardMediaPlan(above: block([]), below: nil, beside: nil, besideIsLeft: false, backdrop: nil)
        }
        if placement == .backdrop {
            return MessageCardMediaPlan(above: block([]), below: nil, beside: nil, besideIsLeft: false, backdrop: painted.first)
        }
        let placed = block(MessageCardMediaPlan.arranged(painted, total: total, arrangement: disposition.mediaArrangement, width: blockWidth, cap: cap))
        return MessageCardMediaPlan(
            above: placement == .above ? placed : nil,
            below: placement == .below ? placed : nil,
            beside: nil, besideIsLeft: false, backdrop: nil
        )
    }

    /// Ce qui reste aux visuels sous `ceiling`, une fois le son et la ligne du crédit servis.
    private func visualCeiling(_ ceiling: Double, visuals: [MessageCardMedia], audio: MessageCardMedia?, scale: Double) -> Double {
        guard ceiling.isFinite else { return ceiling }
        let credit = creditText(of: visuals) == nil ? 0 : creditLine(scale) + MessageCardMediaPlan.gap
        guard audio != nil else { return max(MessageCardMediaPlan.sharedFloor, ceiling - credit) }
        let sound = MessageCardMediaPlan.audioHeight(input.disposition.audioStyle, timer: input.disposition.showsTimer) * scale
        return max(MessageCardMediaPlan.sharedFloor, ceiling - credit - sound.rounded() - MessageCardMediaPlan.gap * 1.5)
    }

    private func creditLine(_ scale: Double) -> Double {
        ((MessageCardMetrics.authorLine + MessageCardMetrics.authorGap) * scale).rounded()
    }

    /// Les noms de qui a posté les visuels peints, dans leur ordre, sans redite.
    private func creditText(of visuals: [MessageCardMedia]) -> String? {
        guard input.disposition.showsMediaAuthor else { return nil }
        var seen = Set<String>()
        let names = visuals.compactMap(\.credit).filter { seen.insert($0).inserted }
        return names.isEmpty ? nil : names.joined(separator: " · ")
    }

    private func mediaBlock(slots: [MessageCardMediaSlot], audio: MessageCardMedia?, x: Double, width: Double, columnWidth: Double,
                            scale: Double, transcriptLines: Int) -> MessageCardMediaBlock? {
        guard !slots.isEmpty || audio != nil else { return nil }
        if soundIsBehind {
            guard transcriptLines > 0, let audio, let transcript = transcriptBlock(for: audio, width: columnWidth, lines: transcriptLines) else { return nil }
            return MessageCardMediaBlock(x: x, width: width, scale: scale, slots: [], credit: nil, audio: nil, audioStyle: input.disposition.audioStyle,
                                         audioTop: 0, audioHeight: 0, transcript: transcript, transcriptTop: 0, height: transcript.height)
        }
        let style = input.disposition.audioStyle
        let placement = input.disposition.authorPlacement
        let creditLine = creditLine(scale)
        let creditName = creditText(of: slots.map(\.media))
        let lead = creditName != nil && placement == .above ? creditLine : 0
        let placed = slots.map { $0.shifted(by: lead) }
        let pictures = placed.map { $0.y + $0.height }.max() ?? 0
        let credit = creditName.map { MessageCardMediaCredit(text: $0, top: placement == .above ? 0 : pictures + MessageCardMediaPlan.gap, placement: placement) }
        let visualHeight = credit.map { $0.placement == .above ? pictures : $0.top + creditLine } ?? pictures
        let audioTop = visualHeight > 0 && audio != nil ? visualHeight + MessageCardMediaPlan.gap * 1.5 : visualHeight
        let audioHeight = audio == nil ? 0 : (MessageCardMediaPlan.audioHeight(style, timer: input.disposition.showsTimer) * scale).rounded()
        let transcript = transcriptLines > 0 ? audio.flatMap { transcriptBlock(for: $0, width: columnWidth, lines: transcriptLines) } : nil
        let transcriptTop = audioTop + audioHeight + (transcript == nil ? 0 : MessageCardAudioMetrics.transcriptGap)
        return MessageCardMediaBlock(
            x: x, width: width, scale: scale, slots: placed, credit: credit, audio: audio, audioStyle: style,
            audioTop: audioTop, audioHeight: audioHeight,
            transcript: transcript, transcriptTop: transcriptTop,
            height: transcript.map { transcriptTop + $0.height } ?? audioTop + audioHeight
        )
    }
}

/// Une lettre d'un en-tête écrit en colonne.
private struct Letter {
    let text: String
    let font: MessageCardFont
    let color: MessageCardColor
}

extension MessageCardLayoutEngine {

    static let white = MessageCardColor.hex("#FFFFFF")
    private static let shade = MessageCardColor.rgba(0, 0, 0, 0.45)

    /// Les opérations d'un bloc de médias posé en (x, y) — `x` est le bord de la colonne de texte.
    func mediaOps(_ block: MessageCardMediaBlock, x: Double, y: Double, width: Double) -> [MessageCardOp] {
        let left = x + block.x
        var ops: [MessageCardOp] = block.slots.flatMap { slot -> [MessageCardOp] in
            let frame = (x: left + slot.x, y: y + slot.y)
            var painted: [MessageCardOp] = [mediaOp(slot.media, x: frame.x, y: frame.y, width: slot.width, height: slot.height)]
            // Une vidéo FIXE dit qu'elle est une vidéo ; animée, elle se lit d'elle-même.
            if slot.media.kind == .video && input.time == nil && slot.overflow == 0 {
                painted.append(contentsOf: playBadge(x: frame.x, y: frame.y, width: slot.width, height: slot.height))
            }
            // Ce qui reste à voir, jamais le total — la loi des posts (#9235).
            if slot.overflow > 0 {
                let size = min(96, min(slot.width, slot.height) * 0.32)
                painted.append(.panel(MessageCardRectOp(
                    x: frame.x, y: frame.y, width: slot.width, height: slot.height,
                    radius: MessageCardMetrics.mediaRadius, color: Self.shade
                )))
                painted.append(.text(MessageCardTextOp(
                    text: "+\(slot.overflow)", x: frame.x + slot.width / 2, y: frame.y + slot.height / 2 + size * 0.36,
                    font: MessageCardFont(face: .system(700), size: size), color: Self.white, align: .center, direction: .ltr
                )))
            }
            return painted
        }
        if let credit = block.credit {
            ops.append(creditOp(credit, left: left, width: block.width, y: y, scale: block.scale))
        }
        if let audio = block.audio {
            ops.append(contentsOf: audioOps(audio, style: block.audioStyle, x: left, y: y + block.audioTop, width: block.width, height: block.audioHeight, scale: block.scale))
        }
        if let transcript = block.transcript {
            ops.append(contentsOf: transcriptOps(transcript, x: x, y: y + block.transcriptTop, width: width))
        }
        return ops
    }

    /// Le média peint dans son cadre : une photo REMPLIT (coins arrondis), sous
    /// le cadrage choisi (#18805) ; un sticker s'INSCRIT en entier, sans arrondi ni rognage (#10915).
    func mediaOp(_ media: MessageCardMedia, x: Double, y: Double, width: Double, height: Double) -> MessageCardOp {
        .media(MessageCardMediaOp(
            mediaID: media.id, kind: media.kind,
            x: x, y: y, width: width, height: height,
            radius: media.isSticker ? 0 : MessageCardMetrics.mediaRadius, placeholder: palette.quotePanel,
            fit: media.isSticker ? .contain : .cover,
            framing: media.isSticker ? .centered : input.framings[media.id] ?? .centered
        ))
    }

    /// **La séparation d'une entrée de fil** (#10915) : la liaison du template, en version
    /// compacte, au retrait du niveau — `x` est le bord de départ de l'entrée.
    func threadSeparatorOps(_ link: MessageCardLinkID, x: Double, y: Double, rtl: Bool, level: Int) -> [MessageCardOp] {
        let length = MessageCardThread.separatorWidth(level: level)
        let ends = rtl ? [x - length, x] : [x, x + length]
        let accent = palette.accent
        switch link {
        case .orbite, .guillemets:
            return [.separator(MessageCardSeparatorOp(x1: ends[0], x2: ends[1], y: y, radius: 0, color: accent, dash: [2, 14], lineWidth: 3))]
        case .filet, .fil:
            return [.separator(MessageCardSeparatorOp(x1: ends[0], x2: ends[1], y: y, radius: 0, color: accent, dash: [], lineWidth: 4))]
        case .fleche:
            return [.text(MessageCardTextOp(
                text: rtl ? "↲" : "↳", x: x, y: y + 18, font: MessageCardFont(face: .system(700), size: 40),
                color: accent, align: rtl ? .right : .left, direction: .ltr
            ))]
        case .bulles, .silence:
            return []
        case .points:
            return [6.0, 26, 46].map { .dot(MessageCardDotOp(x: rtl ? x - $0 : x + $0, y: y, radius: 4, color: accent)) }
        case .double:
            return [-4.0, 4].map { .separator(MessageCardSeparatorOp(x1: ends[0], x2: ends[1], y: y + $0, radius: 0, color: accent, dash: [], lineWidth: 2)) }
        case .losange, .asterisme:
            return [.text(MessageCardTextOp(
                text: link == .losange ? "◆" : "⁂", x: x, y: y + 12, font: MessageCardFont(face: .system(700), size: link == .losange ? 26 : 34),
                color: accent, align: rtl ? .right : .left, direction: .ltr
            ))]
        }
    }

    /// Le disque et la flèche d'une vidéo fixe, centrés dans son cadre.
    func playBadge(x: Double, y: Double, width: Double, height: Double) -> [MessageCardOp] {
        let radius = min(64, min(width, height) * 0.14)
        let center = (x: x + width / 2, y: y + height / 2)
        return [
            .dot(MessageCardDotOp(x: center.x, y: center.y, radius: radius, color: Self.shade)),
            .glyph(MessageCardGlyphOp(glyph: .play, x: center.x, y: center.y, size: radius * 0.9, color: Self.white)),
        ]
    }

    /// **Le HERO** (#10915) : le visuel du support, en tête de la carte, dans son
    /// cadre `frame` (pleine largeur, `MessageCardHero.height`).
    func heroOps(_ media: MessageCardMedia, frame: MessageCardFrame) -> [MessageCardOp] {
        var ops: [MessageCardOp] = [mediaOp(media, x: frame.x, y: frame.y, width: frame.width, height: frame.height)]
        if media.kind == .video && input.time == nil {
            ops.append(contentsOf: playBadge(x: frame.x, y: frame.y, width: frame.width, height: frame.height))
        }
        return ops
    }

    /// Le nom de qui a posté les visuels, mis en forme comme celui d'un message :
    /// au début de la ligne au-dessus d'eux, ou « — Nom » au bout, dessous.
    private func creditOp(_ credit: MessageCardMediaCredit, left: Double, width: Double, y: Double, scale: Double) -> MessageCardOp {
        let font = MessageCardFont(face: .system(600), size: MessageCardMetrics.authorSize * scale)
        let whole = credit.placement == .above ? credit.text : "— \(credit.text)"
        let text = MessageCardText.truncate(MessageCardText.wrap(whole, maxWidth: width, font: font, measure: measure), count: 1,
                                            maxWidth: width, font: font, measure: measure).first ?? whole
        let direction = MessageCardText.direction(of: text)
        let atStart = (credit.placement == .above) == (direction == .ltr)
        return .text(MessageCardTextOp(
            text: text, x: atStart ? left : left + width, y: y + credit.top + font.size, font: font,
            color: palette.authorInk, align: atStart ? .left : .right, direction: direction
        ))
    }

    /// Ce qui se peint SOUS le filigrane : le fond CHOISI s'il y en a un (#18672),
    /// sinon le média du message posé en fond, sinon l'image d'un lien « en fond » (#25964).
    func paintedBackdrop(_ media: MessageCardMediaPlan, width: Double, height: Double) -> [MessageCardOp] {
        if let chosen = input.backdrop {
            return backdropOps(chosen.media, width: width, height: height, veilAlpha: chosen.veil)
        }
        if soundIsBehind, let sound = input.media.first(where: { $0.kind == .audio }) {
            return soundBackdropOps(sound, width: width, height: height) + [backdropVeil(width: width, height: height)]
        }
        return (media.backdrop ?? input.webLink?.backdrop).map { backdropOps($0, width: width, height: height) } ?? []
    }

    /// Le visuel peint EN FOND, sous un voile de la couleur de la palette :
    /// le texte reste lisible, et la carte garde sa teinte.
    func backdropOps(_ media: MessageCardMedia, width: Double, height: Double, veilAlpha: Double? = nil) -> [MessageCardOp] {
        let base = palette.background.first?.color ?? MessageCardColor.hex("#000000")
        return [
            .media(MessageCardMediaOp(mediaID: media.id, kind: media.kind, x: 0, y: 0, width: width, height: height, radius: 0, placeholder: base,
                                      framing: input.framings[media.id] ?? .centered)),
            backdropVeil(width: width, height: height, alpha: veilAlpha),
        ]
    }

    private func backdropVeil(width: Double, height: Double, alpha: Double? = nil) -> MessageCardOp {
        let base = palette.background.first?.color ?? MessageCardColor.hex("#000000")
        let veil = MessageCardColor(red: base.red, green: base.green, blue: base.blue, alpha: alpha ?? (palette.tone == .dark ? 0.6 : 0.72))
        return .panel(MessageCardRectOp(x: 0, y: 0, width: width, height: height, radius: 0, color: veil))
    }

    /// L'en-tête en COLONNE : lettre à lettre de haut en bas, ou couché, qui
    /// se lit en montant (`rotatedUp`) ou en descendant (`rotatedDown`).
    func verticalHeaderOps(title: String?, date: String?, canvas: MessageCardCanvas, height: Double) -> [MessageCardOp] {
        let top = canvas.padY
        let room = height - 2 * canvas.padY
        let cx = canvas.padX + MessageCardMetrics.gutter / 2
        let scale = input.disposition.scales[.header]
        switch input.disposition.headerOrientation {
        case .horizontal:
            return []
        case .stacked:
            let titleFont = MessageCardFont(face: .system(800), size: 30 * scale)
            let dateFont = MessageCardFont(face: .system(500), size: 24 * scale)
            let titleLetters: [Letter] = title.map { Array($0).map { Letter(text: String($0), font: titleFont, color: palette.replyInk) } } ?? []
            let dateLetters: [Letter] = date.map { Array($0).map { Letter(text: String($0), font: dateFont, color: palette.quoteInk) } } ?? []
            let spacer: [Letter] = titleLetters.isEmpty || dateLetters.isEmpty ? [] : [Letter(text: " ", font: dateFont, color: palette.quoteInk)]
            let letters: [Letter] = titleLetters + spacer + dateLetters
            let step: (MessageCardFont) -> Double = { $0.size * 1.22 }
            var kept: [Letter] = []
            var used: Double = 0
            for letter in letters {
                guard used + step(letter.font) <= room else {
                    if let last = kept.last { kept[kept.count - 1] = Letter(text: "…", font: last.font, color: last.color) }
                    break
                }
                kept.append(letter)
                used += step(letter.font)
            }
            var cursor = top + max(0, (room - used) / 2)
            var ops: [MessageCardOp] = []
            for letter in kept {
                if !letter.text.trimmingCharacters(in: .whitespaces).isEmpty {
                    ops.append(.text(MessageCardTextOp(
                        text: letter.text, x: cx, y: cursor + letter.font.size * 0.9, font: letter.font, color: letter.color,
                        align: .center, direction: MessageCardText.direction(of: letter.text)
                    )))
                }
                cursor += step(letter.font)
            }
            return ops
        case .rotatedUp, .rotatedDown:
            let font = MessageCardFont(face: .system(700), size: 32 * scale)
            let whole = [title, date].compactMap { $0 }.joined(separator: " · ")
            let line = MessageCardText.truncate(MessageCardText.wrap(whole, maxWidth: room, font: font, measure: measure), count: 1, maxWidth: room, font: font, measure: measure).first ?? whole
            let length = min(room, measure(line, font))
            let up = input.disposition.headerOrientation == .rotatedUp
            return [.text(MessageCardTextOp(
                text: line, x: cx,
                y: up ? top + (room + length) / 2 : top + (room - length) / 2,
                font: font, color: palette.replyInk, align: .left,
                direction: MessageCardText.direction(of: line),
                rotation: up ? -Double.pi / 2 : Double.pi / 2
            ))]
        }
    }
}
