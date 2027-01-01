import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La zone de création**, une seule pour le fil de l'iPhone, celui de l'iPad
/// et l'onglet d'une communauté (#26958). Chaque élément ouvre ce qu'il montre :
/// le champ écrit un texte, l'image ouvre la photothèque, la caméra s'arme ;
/// l'archive ne paraît que s'il y a un brouillon ou un envoi à retrouver.
/// Dessous, l'envoi en cours se dit avec sa part envoyée.
struct FeedComposerPlaceholder: View {
    let onCompose: (ComposerOpeningGoal) -> Void
    /// Le micro n'existe que là où un hôte le câble (l'onglet d'une communauté ne le câble pas).
    var onRecordAudio: (() -> Void)? = nil
    var horizontalInset: CGFloat = MeeshySpacing.lg
    /// Les boutons flottants de l'iPhone se posent par défaut sur les deux bouts
    /// de la première ligne : les entrées passent dessous, où rien ne les couvre.
    var clearsFloatingButtons = false

    @StateObject private var pending = UnsentPublicationsViewModel()
    @State private var showsArchive = false
    @State private var resumesDraft = false

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.xs) {
                avatar
                promptButton
                if !clearsFloatingButtons { entries }
            }
            if clearsFloatingButtons {
                HStack(spacing: MeeshySpacing.xs) {
                    Spacer(minLength: 0)
                    entries
                }
            }
            if let publication = pending.headline {
                FeedPublicationStatusLine(publication: publication, share: pending.fractions[publication.id],
                                          others: pending.publications.count - 1) {
                    showsArchive = true
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.xs)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                .fill(theme.inputBackground)
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                        .stroke(theme.inputBorder, lineWidth: 1)
                )
        )
        .padding(.horizontal, horizontalInset)
        .accessibilityElement(children: .contain)
        .task { await pending.follow() }
        .sheet(isPresented: $showsArchive, onDismiss: resumeIfAsked) {
            UnsentPublicationsView(viewModel: pending) { resumesDraft = true }
        }
    }

    @ViewBuilder
    private var entries: some View {
        archiveButton
        recordAudioButton
        entry("camera", label: String(localized: "composer.attach.camera", defaultValue: "Caméra", bundle: .main),
              identifier: "feed.composer.camera") { onCompose(.camera) }
        entry("photo.on.rectangle.angled",
              label: String(localized: "composer.edit.source.library", defaultValue: "Photothèque", bundle: .main),
              identifier: "feed.composer.library") { onCompose(.library) }
    }

    /// Le composeur s'ouvre une fois la feuille refermée : deux présentations
    /// ne se croisent pas.
    private func resumeIfAsked() {
        guard resumesDraft else { return }
        resumesDraft = false
        onCompose(.draft)
    }

    /// Son propre visage devant « Quoi de neuf ? », avec son contour équipé (#10946).
    private var avatar: some View {
        MeeshyAvatar(
            name: getUserDisplayName(AuthManager.shared.currentUser, fallback: "M"),
            context: .feedComposer,
            avatarURL: AuthManager.shared.currentUser?.avatar,
            thumbHash: AuthManager.shared.currentUser?.avatarThumbHash,
            ring: AuthManager.shared.currentUser?.profileDecor?.avatarRing
        )
        .accessibilityHidden(true)
    }

    private var promptButton: some View {
        Button { onCompose(.text) } label: {
            Text(String(localized: "composer.placeholder.share", defaultValue: "Partager quelque chose", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(theme.textMuted)
                .lineLimit(2)
                .minimumScaleFactor(0.85)
                .padding(.leading, MeeshySpacing.sm)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(String(localized: "a11y.feed.compose.open.hint", defaultValue: "Ouvre l'éditeur de publication", bundle: .main))
        .accessibilityIdentifier("feed.composer.placeholder")
    }

    @ViewBuilder
    private var archiveButton: some View {
        if pending.count > 0 {
            entry("archivebox", label: UnsentPublicationsCopy.archive, identifier: "feed.composer.archive") {
                showsArchive = true
            }
            .overlay(alignment: .topTrailing) {
                Text(pending.count, format: .number)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .bold))
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, MeeshySpacing.xs)
                    .background(Capsule().fill(MeeshyColors.brandPrimary))
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
            .accessibilityValue(Text(pending.count, format: .number))
        }
    }

    private func entry(_ systemImage: String, label: String, identifier: String,
                       action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(MeeshyFont.relative(MeeshyIconSize.md))
                .foregroundStyle(MeeshyColors.indigo400)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }

    /// L'enregistrement audio, que les autres entrées n'ouvrent pas.
    @ViewBuilder
    private var recordAudioButton: some View {
        if let onRecordAudio {
            entry("mic", label: String(localized: "feed.attach.audio-recording", defaultValue: "Enregistrement audio"),
                  identifier: "feed.composer.audio", action: onRecordAudio)
        }
    }
}

/// **L'envoi en cours, dit là où l'on publie** (#26958) : « Réel · Envoi en
/// cours… · 37 % » et sa barre. Le toucher mène à la liste.
struct FeedPublicationStatusLine: View {
    let publication: UnsentPublication
    /// La part envoyée, de 0 à 1, dès qu'elle est connue.
    let share: Double?
    let others: Int
    let onOpen: () -> Void

    private var fraction: Double? {
        publication.state == .failed ? nil : share
    }

    private var tint: Color {
        publication.state == .failed ? MeeshyColors.error : MeeshyColors.indigo400
    }

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                HStack(spacing: MeeshySpacing.xs) {
                    Image(systemName: PublicationStatusCopy.symbol(publication.state))
                        .foregroundStyle(tint)
                        .accessibilityHidden(true)
                    Text(PublicationStatusCopy.line(publication, fraction: fraction))
                        .lineLimit(2)
                    Spacer(minLength: 0)
                    if others > 0 { Text(verbatim: "+\(others)") }
                    Image(systemName: "chevron.forward").accessibilityHidden(true)
                }
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .foregroundStyle(Color.secondary)
                if let fraction {
                    ProgressView(value: fraction).tint(tint).accessibilityHidden(true)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("feed.composer.sending")
    }
}

/// Les mots d'un envoi, partagés par la zone de création et la liste.
enum PublicationStatusCopy {
    static func line(_ publication: UnsentPublication, fraction: Double?) -> String {
        ([UnsentPublicationsCopy.typeLabel(publication.draft.type), state(publication.state, fraction: fraction)])
            .joined(separator: " · ")
    }

    static func state(_ state: UnsentPublication.State, fraction: Double?) -> String {
        let mot = UnsentPublicationsCopy.stateLabel(state)
        guard state != .failed, let fraction else { return mot }
        return "\(mot) · \(fraction.formatted(.percent.precision(.fractionLength(0))))"
    }

    static func symbol(_ state: UnsentPublication.State) -> String {
        switch state {
        case .waiting: "clock"
        case .sending: "arrow.up.circle"
        case .failed: "exclamationmark.triangle.fill"
        }
    }
}
