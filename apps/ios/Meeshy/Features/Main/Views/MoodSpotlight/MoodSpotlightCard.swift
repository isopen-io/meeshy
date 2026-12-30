import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le cœur de la page d'une humeur : l'avatar de l'auteur au centre, puis le
/// texte de l'humeur DÉCORÉ — son emoji en médaillon, le texte sur une carte
/// de verre. Le tout se lit en un seul élément VoiceOver.
///
/// Le médaillon est la pastille d'humeur de l'avatar (#22622) : son côté, son
/// glyphe et sa place viennent de la loi des badges projetée sur l'EMPREINTE
/// (`AvatarBadgeLayout`), et il se pose hors du contour équipé (#20532).
struct MoodSpotlightCard: View, Equatable {
    static let avatarSize: CGFloat = 112

    let entry: StatusEntry
    let avatarURL: String?
    let avatarThumbHash: String?
    /// Le contour équipé de l'auteur (#10946) ; `nil` sans contour.
    var ring: ServedProfileDecorItem? = nil

    static func == (lhs: MoodSpotlightCard, rhs: MoodSpotlightCard) -> Bool {
        lhs.entry.id == rhs.entry.id && lhs.entry.content == rhs.entry.content
            && lhs.entry.moodEmoji == rhs.entry.moodEmoji
            && lhs.avatarURL == rhs.avatarURL && lhs.avatarThumbHash == rhs.avatarThumbHash
            && lhs.ring == rhs.ring
    }

    var body: some View {
        let badges = AvatarBadgeLayout.wearing(ring, footprint: Self.avatarSize)
        VStack(spacing: 18) {
            CachedAvatarImage(urlString: avatarURL, thumbHash: avatarThumbHash, name: entry.username,
                              size: Self.avatarSize, accentColor: entry.avatarColor)
                .frame(width: Self.avatarSize, height: Self.avatarSize)
                .clipShape(Circle())
                .overlay(Circle().stroke(Color.white.opacity(0.9), lineWidth: 3))
                .shadow(color: Color(hex: entry.avatarColor).opacity(0.6), radius: 24)
                .avatarRing(ProfileDecorResolver.ring(ring), avatarSize: Self.avatarSize)
                .overlay {
                    MeeshyMoodBadge(emoji: entry.moodEmoji, layout: badges, animates: false)
                        .background(.ultraThinMaterial, in: Circle())
                        .avatarBadge(centeredAt: badges.moodCenter, footprint: badges.footprint)
                }

            VStack(spacing: 4) {
                Text(entry.username)
                    .font(.title3.weight(.bold))
                    .foregroundStyle(.white)
                Text(entry.timeAgo)
                    .font(.footnote)
                    .foregroundStyle(.white.opacity(0.75))
            }

            if let text = entry.content?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                Text(text)
                    .font(.system(.title2, design: .rounded).weight(.semibold))
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 22)
                    .padding(.vertical, MeeshySpacing.lg)
                    .background(
                        RoundedRectangle(cornerRadius: 26, style: .continuous)
                            .fill(.ultraThinMaterial)
                            .overlay(
                                RoundedRectangle(cornerRadius: 26, style: .continuous)
                                    .stroke(
                                        LinearGradient(colors: [Color(hex: entry.avatarColor), .white.opacity(0.5)],
                                                       startPoint: .topLeading, endPoint: .bottomTrailing),
                                        lineWidth: 1.5
                                    )
                            )
                    )
                    .shadow(color: .black.opacity(0.25), radius: 12, y: 6)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("mood.spotlight.card")
    }
}

/// Ce que montre le bouton d'envoi de la réponse (#21859) : la flèche, la
/// roue pendant l'envoi, ou le ✓ qui naît en lui une fois la réponse partie,
/// tant que le champ reste vide. L'échec, lui, s'annonce près du champ.
enum MoodReplySendFace: Equatable {
    case send(enabled: Bool)
    case sending
    case sent

    static func resolve(state: MoodSpotlightViewModel.ReplyState, canSend: Bool) -> MoodReplySendFace {
        switch state {
        case .sending: return .sending
        case .sent where !canSend: return .sent
        case .idle, .sent, .failed: return .send(enabled: canSend)
        }
    }

    static func showsFailureNotice(state: MoodSpotlightViewModel.ReplyState) -> Bool {
        state == .failed
    }

    var isDisabled: Bool { self == .send(enabled: false) }
}

/// Le champ qui répond à l'humeur, en privé. Il monte avec le clavier
/// (`safeAreaInset`). L'envoi est l'action principale de l'écran : 44 pt, verre
/// du kit, tenue active ; il garde sa place, éteint tant qu'il n'y a rien à
/// envoyer.
struct MoodSpotlightReplyBar: View {
    @Binding var text: String
    let authorName: String
    let face: MoodReplySendFace
    let showsFailure: Bool
    var focus: FocusState<Bool>.Binding
    let onSend: () -> Void

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            if showsFailure {
                Text(MoodSpotlightReplyCopy.failed)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(MeeshyColors.error)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
            HStack(spacing: 10) {
                field
                sendButton
            }
        }
        .meeshyMotion(.rise, value: showsFailure)
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.smPlus)
    }

    private var field: some View {
        TextField(
            String(localized: "mood.spotlight.reply.placeholder", defaultValue: "Répondre à \(authorName)…", bundle: .main),
            text: $text,
            axis: .vertical
        )
        .lineLimit(1...4)
        .focused(focus)
        .submitLabel(.send)
        .onSubmit { if face == .send(enabled: true) { onSend() } }
        .foregroundStyle(.white)
        .tint(.white)
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.md)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xlPlus, style: .continuous), tone: .deep)
        .accessibilityIdentifier("mood.spotlight.reply.field")
    }

    private var sendButton: some View {
        MeeshyGlassButton(
            label: String(localized: "mood.spotlight.reply.send", defaultValue: "Envoyer la réponse", bundle: .main),
            value: face == .sent ? MoodSpotlightReplyCopy.sent : nil,
            kind: .active,
            size: .s44,
            action: { if face == .send(enabled: true) { onSend() } }
        ) {
            sendGlyph
        }
        .disabled(face.isDisabled)
        .animation(MeeshyMotion.animation(named: .celebrate, reduce: reduceMotion), value: face)
        .accessibilityIdentifier("mood.spotlight.reply.send")
    }

    @ViewBuilder
    private var sendGlyph: some View {
        switch face {
        case .sending:
            ProgressView().tint(.white)
        case .sent:
            Image(systemName: "checkmark")
                .transition(.scale.combined(with: .opacity))
        case .send:
            Image(systemName: "arrow.up")
                .transition(.opacity)
        }
    }
}

/// Les mots du retour d'envoi, lus à l'écran et annoncés à VoiceOver.
enum MoodSpotlightReplyCopy {
    static var sent: String {
        String(localized: "mood.spotlight.reply.sent", defaultValue: "Réponse envoyée", bundle: .main)
    }

    static var failed: String {
        String(localized: "mood.spotlight.reply.failed", defaultValue: "La réponse n'est pas partie", bundle: .main)
    }
}
