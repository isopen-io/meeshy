import Foundation

/// Les cotes du lecteur EN FOND, sur une carte `w` × `h` — contrat
/// `docs/product/imager-vue-finale.md` § 9.
enum MessageCardSoundBackdropMetrics {
    static let waveShare: Double = 0.5
    static let spectrumShare: Double = 0.6
    static let discShare: Double = 0.34
    static let nameShare: Double = 0.12
    static let nameLines = 4
    static let nameLeading: Double = 1.16
    static let waveBars = 72
    static let clockFont = MessageCardFont(face: .system(600), size: 30)
}

extension MessageCardLayoutEngine {

    /// Le son couvre la carte — sauf quand un fond choisi la couvre déjà : il revient alors dans la colonne.
    var soundIsBehind: Bool { input.backdrop == nil && input.disposition.soundIsBehind(input.media) }

    /// **LE LECTEUR EN FOND** (#26087) : la représentation du son agrandie à la
    /// carte entière, sous le voile. Animée, elle suit l'extrait qu'on entend.
    func soundBackdropOps(_ audio: MessageCardMedia, width: Double, height: Double) -> [MessageCardOp] {
        let moment = soundMoment(audio)
        let player: [MessageCardOp]
        switch input.disposition.audioStyle {
        case .wave: player = waveBackdrop(moment, width: width, height: height)
        case .spectrum: player = spectrumBackdrop(moment, width: width, height: height)
        case .pill: player = discBackdrop(width: width, height: height)
        case .ticket: player = nameBackdrop(audio.name, width: width, height: height)
        }
        return player + clockBackdrop(moment, width: width, height: height)
    }

    private func ink(_ moment: MessageCardSoundMoment, index: Int, of count: Int) -> MessageCardColor {
        let played = moment.progress.map { Double(index) / Double(count) < $0 } ?? true
        return played ? palette.accent : palette.accent.withAlpha(0.3)
    }

    private func waveBackdrop(_ moment: MessageCardSoundMoment, width: Double, height: Double) -> [MessageCardOp] {
        let count = MessageCardSoundBackdropMetrics.waveBars
        let area = height * MessageCardSoundBackdropMetrics.waveShare
        let step = width / Double(count)
        let bar = step * 0.5
        return moment.levels(count).enumerated().map { index, level in
            let tall = max(bar, level * area)
            return .bar(MessageCardRectOp(x: step * Double(index) + (step - bar) / 2, y: (height - tall) / 2, width: bar, height: tall,
                                          radius: bar / 2, color: ink(moment, index: index, of: count)))
        }
    }

    private func spectrumBackdrop(_ moment: MessageCardSoundMoment, width: Double, height: Double) -> [MessageCardOp] {
        let bands = MessageCardAudioMetrics.spectrumBands
        let area = height * MessageCardSoundBackdropMetrics.spectrumShare
        let step = width / Double(bands)
        let bar = step * 0.72
        let dense = moment.dense
        let position = MessageCardSpectrum.position(progress: moment.progress, in: dense)
        return (0..<bands).map { band in
            let tall = max(bar / 2, MessageCardSpectrum.level(band: band, of: bands, at: position, in: dense) * area)
            return .bar(MessageCardRectOp(x: step * Double(band) + (step - bar) / 2, y: height - tall, width: bar, height: tall,
                                          radius: bar / 4, color: ink(moment, index: band, of: bands), corners: .top))
        }
    }

    private func discBackdrop(width: Double, height: Double) -> [MessageCardOp] {
        let radius = MessageCardSoundBackdropMetrics.discShare * min(width, height)
        return [
            .dot(MessageCardDotOp(x: width / 2, y: height / 2, radius: radius, color: palette.accent)),
            .glyph(MessageCardGlyphOp(glyph: .play, x: width / 2, y: height / 2, size: radius * 0.95, color: Self.white)),
        ]
    }

    private func nameBackdrop(_ name: String?, width: Double, height: Double) -> [MessageCardOp] {
        guard let name else { return discBackdrop(width: width, height: height) }
        typealias Metrics = MessageCardSoundBackdropMetrics
        let pad = MessageCardMetrics.padX
        let font = MessageCardFont(face: .system(700), size: width * Metrics.nameShare)
        let wrapped = MessageCardText.wrap(name, maxWidth: width - 2 * pad, font: font, measure: measure)
        let lines = MessageCardText.truncate(wrapped, count: Metrics.nameLines, maxWidth: width - 2 * pad, font: font, measure: measure)
        let leading = font.size * Metrics.nameLeading
        let top = (height - leading * Double(lines.count)) / 2
        let direction = MessageCardText.direction(of: name)
        return lines.enumerated().map { row, line in
            .text(MessageCardTextOp(text: line, x: direction == .rtl ? width - pad : pad, y: top + leading * Double(row) + font.size, font: font,
                                    color: palette.accent, align: direction == .rtl ? .right : .left, direction: direction))
        }
    }

    private func clockBackdrop(_ moment: MessageCardSoundMoment, width: Double, height: Double) -> [MessageCardOp] {
        guard let clock = clockText(elapsed: input.time, length: moment.length) else { return [] }
        let font = MessageCardSoundBackdropMetrics.clockFont
        let rtl = MessageCardText.direction(of: MessageCardText.nonBlank(input.reply.text) ?? input.quoted?.text ?? "") == .rtl
        let pad = MessageCardMetrics.padX
        return [.text(MessageCardTextOp(text: clock, x: rtl ? pad : width - pad, y: height - MessageCardMetrics.padY / 2 + font.size * 0.36, font: font,
                                        color: palette.quoteInk, align: rtl ? .left : .right, direction: .ltr))]
    }
}
