import SwiftUI
import MeeshySDK
import MeeshyUI

/// **L'auteur du détail d'un post, entre (x) et (⋯)** (#24315).
///
/// Une ligne, et rien d'autre : le bloc auteur (avatar, décoration, présence,
/// humeur, cercle, portée, étincelles) a quitté la page pour que le média
/// prenne sa hauteur, et la marque de traduction est au pied du texte (#26425).
///
/// « Auteur · durée » : le nom ouvre le profil, la durée ouvre le profil sur la
/// publication. Une publication encore en envoi montre l'horloge à la place de
/// la durée, comme sur la carte (#14879).
struct PostDetailHeaderIdentity: View {
    let author: String
    let age: String?
    let isPending: Bool
    let textColor: Color
    let mutedColor: Color
    let onAuthor: () -> Void
    let onAge: () -> Void

    var body: some View {
        authorLine
            .frame(maxWidth: .infinity)
    }

    private var authorLine: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Button(action: onAuthor) {
                Text(author)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(textColor)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            .buttonStyle(.plain)
            .layoutPriority(0)
            .accessibilityLabel(String(format: String(localized: "a11y.post.author_profile", defaultValue: "Profil de %@", bundle: .main), author))
            .accessibilityHint(String(localized: "a11y.post.author_profile.hint", defaultValue: "Ouvre le profil de l'auteur", bundle: .main))
            if isPending {
                MetaSeparator().font(.caption).foregroundStyle(mutedColor)
                PendingSendClock(color: mutedColor)
            } else if let age {
                MetaSeparator().font(.caption).foregroundStyle(mutedColor)
                Button(action: onAge) {
                    Text(age)
                        .font(.caption)
                        .foregroundStyle(mutedColor)
                        .lineLimit(1)
                        .fixedSize()
                }
                .buttonStyle(.plain)
                .layoutPriority(1)
                .accessibilityHint(String(localized: "a11y.post.author_profile.hint", defaultValue: "Ouvre le profil de l'auteur", bundle: .main))
            }
        }
        .frame(minHeight: 26)
        .contentShape(Rectangle())
    }
}
