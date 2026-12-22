import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce qu'un geste a donné, dit À CÔTÉ du geste (#25808, règle 4) : la demande partie, le refus, le rappel du talkie.
/// Jamais un toast loin du bouton touché.
nonisolated struct AnchoredOutcomeNote: Equatable, Sendable {
    nonisolated enum Tone: String, Equatable, Sendable {
        case ok
        case failed
        case hint
        /// Un avis, ni réussite ni échec : « le partage s'arrêtera dès le retour du réseau ».
        case notice
    }

    let text: String
    let tone: Tone

    static func sent(_ text: String) -> AnchoredOutcomeNote { AnchoredOutcomeNote(text: text, tone: .ok) }
    static func failed(_ text: String) -> AnchoredOutcomeNote { AnchoredOutcomeNote(text: text, tone: .failed) }
    static func hint(_ text: String) -> AnchoredOutcomeNote { AnchoredOutcomeNote(text: text, tone: .hint) }
    static func notice(_ text: String) -> AnchoredOutcomeNote { AnchoredOutcomeNote(text: text, tone: .notice) }

    init(text: String, tone: Tone) {
        self.text = text
        self.tone = tone
    }

    /// L'issue d'une demande de position, telle que la fiche d'un ami la dit déjà (#23315).
    init(_ ask: LocationAskNote) {
        self.init(text: ask.text, tone: ask.isSent ? .ok : .failed)
    }

    /// Le temps qu'elle reste : un rappel se lit en un regard, un refus se relit.
    var visibleSeconds: Double {
        switch tone {
        case .hint: return 2.4
        case .ok: return 3
        case .notice: return 4
        case .failed: return 5
        }
    }

    var kind: MeeshyNoteKind {
        switch tone {
        case .ok: return .ok
        case .failed: return .warn
        case .hint, .notice: return .info
        }
    }

    var systemImage: String {
        switch tone {
        case .ok: return "checkmark.circle"
        case .failed: return "exclamationmark.circle"
        case .hint: return "hand.tap"
        case .notice: return "clock.arrow.circlepath"
        }
    }

    /// Une note posée sur la carte ne déborde pas de sa fiche : elle se replie en deux lignes au plus dans cette largeur.
    static let maximumWidth: CGFloat = 240
}

/// Une note d'issue posée DANS le flux, sous le geste d'une liste (une rangée, une feuille) : elle s'efface seule.
struct InlineOutcomeNote: View {
    @Binding var note: AnchoredOutcomeNote?

    var body: some View {
        ZStack {
            if let note {
                MeeshyNote(note.text, kind: note.kind, lead: .systemImage(note.systemImage), announces: true)
                    .meeshyPopTransition(anchor: .top)
                    .accessibilityIdentifier("inlineOutcomeNote")
            }
        }
        .meeshyMotion(.morph, value: note)
        .task(id: note) { await fade() }
    }

    private func fade() async {
        guard let shown = note else { return }
        try? await Task.sleep(nanoseconds: UInt64(shown.visibleSeconds * 1_000_000_000))
        guard !Task.isCancelled, note == shown else { return }
        note = nil
    }
}

/// La note ANCRÉE au-dessus du geste qui l'a produite : elle paraît en rebond depuis lui, s'annonce, s'efface seule, et
/// ne capte aucun toucher — elle ne couvre donc pas les boutons voisins.
struct AnchoredOutcomeNoteModifier: ViewModifier {
    @Binding var note: AnchoredOutcomeNote?
    var alignment: HorizontalAlignment = .center

    func body(content: Content) -> some View {
        content
            .overlay(alignment: Alignment(horizontal: alignment, vertical: .top)) {
                if let note {
                    MeeshyNote(note.text, kind: note.kind, lead: .systemImage(note.systemImage), announces: true)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, MeeshySpacing.md)
                        .padding(.vertical, MeeshySpacing.sm)
                        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.md), tone: .theme)
                        .frame(width: AnchoredOutcomeNote.maximumWidth,
                               alignment: Alignment(horizontal: alignment, vertical: .bottom))
                        .alignmentGuide(.top) { $0[.bottom] + MeeshySpacing.xs }
                        .allowsHitTesting(false)
                        .meeshyPopTransition(anchor: .bottom)
                        .accessibilityIdentifier("anchoredOutcomeNote")
                }
            }
            .meeshyMotion(.morph, value: note)
            .task(id: note) { await fade() }
    }

    private func fade() async {
        guard let shown = note else { return }
        try? await Task.sleep(nanoseconds: UInt64(shown.visibleSeconds * 1_000_000_000))
        guard !Task.isCancelled, note == shown else { return }
        note = nil
    }
}

extension View {
    /// Pose l'issue d'un geste au-dessus de lui (`AnchoredOutcomeNoteModifier`).
    func anchoredOutcomeNote(_ note: Binding<AnchoredOutcomeNote?>,
                             alignment: HorizontalAlignment = .center) -> some View {
        modifier(AnchoredOutcomeNoteModifier(note: note, alignment: alignment))
    }
}

/// Un toucher simple sur un talkie qu'on doit MAINTENIR : « Maintenir pour parler » en note au-dessus du disque. Le
/// site unique de la carte unifiée et de la fiche de position, pour que le même geste rende le même retour.
enum TalkieTapHint {
    /// Le relâchement d'un appui long, déjà parlé, ne rallume rien.
    static func note(heldAt: Date?, now: Date) -> AnchoredOutcomeNote? {
        TalkieLongHold.justEnded(at: heldAt, now: now) ? nil : .hint(ProfileTalkieWording.hold)
    }
}

/// ARRÊTER DE PARTAGER MA POSITION AVEC QUELQU'UN : le site unique de la feuille de partage et de la rangée du profil
/// (#25808), qui étaient jumelles. Il arrête, coupe la carte en direct de notre conversation quand l'arrêt est acquis ou
/// promis, et RENDS l'issue : l'hôte la pose à côté du geste.
enum SharedLocationStop {
    static func run(_ userId: String, center: SharedLocationSharingCenter) async -> AnchoredOutcomeNote? {
        let outcome = await center.stopSharing(with: userId)
        if outcome == nil || outcome == .withdrawalPending { LiveLocationPeopleLinks.shared.stop(for: userId) }
        return note(for: outcome)
    }

    /// `nil` : c'est arrêté, rien à dire. Un arrêt promis au retour du réseau est un avis ; tout le reste, un échec.
    static func note(for outcome: SharedLocationShareProblem?) -> AnchoredOutcomeNote? {
        switch outcome {
        case nil: return nil
        case .withdrawalPending: return .notice(ShareLocationWording.problem(.withdrawalPending))
        case let problem?: return .failed(ShareLocationWording.problem(problem))
        }
    }
}
