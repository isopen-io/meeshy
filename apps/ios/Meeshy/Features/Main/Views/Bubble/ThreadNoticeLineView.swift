import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce qu'une ligne du fil montre devant sa phrase** (#26339) : 👀 pour un
/// épiage, le cadre d'une capture, le point d'un enregistrement, le sablier de la
/// durée de vie, l'image d'un fond. Les autres avis système n'en portent pas.
nonisolated enum ThreadNoticeGlyph: Equatable, CaseIterable {
    case peek, screenshot, recording, lifetime, background

    init?(_ message: Message) {
        guard message.messageSource == .system, let notice = message.threadNotice else { return nil }
        switch notice {
        case .trace(let trace):
            switch trace.action {
            case .peek: self = .peek
            case .screenshot: self = .screenshot
            case .recording: self = .recording
            }
        case .lifetime: self = .lifetime
        case .background: self = .background
        }
    }

    /// `nil` : l'épiage garde le caractère de la pastille « qui épie ».
    var symbol: String? {
        switch self {
        case .peek: return nil
        case .screenshot: return "viewfinder"
        case .recording: return "record.circle"
        case .lifetime: return "hourglass"
        case .background: return "photo"
        }
    }
}

/// **Une trace, une durée de vie réglée, un fond posé pour tous** (#26333) :
/// l'heure du fil, puis la capsule grise d'une ligne d'arrivée
/// (`BubbleJoinNoticeView`). UNE vue pour Bulles, Script, Focal et Rivière ;
/// aucun geste ne s'y prend.
struct ThreadNoticeLineView: View, Equatable {
    let glyph: ThreadNoticeGlyph
    let text: String
    let isDark: Bool
    var timeString: String? = nil

    private var ink: Color { MeeshyColors.textMuted(isDark: isDark) }

    var body: some View {
        VStack(spacing: MeeshySpacing.xxs) {
            if let timeString, !timeString.isEmpty {
                Text(timeString)
                    .font(MeeshyFont.relative(MeeshyFont.microSize, weight: .semibold))
                    .foregroundStyle(ink.opacity(MeeshyOpacity.heavy))
                    .accessibilityIdentifier("thread-notice-time")
            }
            HStack(spacing: MeeshySpacing.xsPlus) {
                mark
                Text(text)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                    .multilineTextAlignment(.center)
            }
            .foregroundStyle(ink)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.xsPlus)
            .background(plate)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, MeeshySpacing.xxl)
        .padding(.vertical, MeeshySpacing.xs)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("thread-notice")
    }

    @ViewBuilder
    private var mark: some View {
        if let symbol = glyph.symbol {
            Image(systemName: symbol)
                .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                .accessibilityHidden(true)
        } else {
            Text(verbatim: ConversationPeekBadge.glyph)
                .font(MeeshyFont.relative(MeeshyIconSize.xs))
                .accessibilityHidden(true)
        }
    }

    private var plate: some View {
        MeeshyRadius.card(MeeshyRadius.lgPlus)
            .fill(MeeshyColors.surfaceFill(isDark: isDark))
            .overlay(
                MeeshyRadius.card(MeeshyRadius.lgPlus)
                    .stroke(MeeshyColors.hairline(isDark: isDark), lineWidth: MeeshyBorder.hairline)
            )
    }
}
