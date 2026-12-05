import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La rangée de traduction posée entre une légende et son invite** (#6504).
///
/// Elle RENDS ce que `CaptionTranslationOffer` décide, et rien d'autre :
/// - des traductions existent ⇒ les drapeaux de langue, l'actif marqué — un
///   toucher affiche la légende dans cette langue ; la pastille de traduction
///   ouvre la feuille ;
/// - aucune ⇒ l'icône de traduction, qui ouvre LA feuille de traduction des
///   messages et des audios : on y choisit la langue souhaitée ;
/// - rien à offrir ⇒ rien n'est rendu.
///
/// Même glyphe ⇒ même effet : l'icône et la pastille ouvrent toutes deux la
/// feuille. Pendant une demande, un indicateur d'activité se pose à côté, sans
/// retirer l'accès à la feuille.
///
/// Registre `.overlay` des drapeaux, comme la rangée du lecteur de réel : elle
/// flotte sur un média dont le tap pilote la lecture.
struct MediaCaptionTranslationRow: View {
    let offer: CaptionTranslationOffer
    let isRequesting: Bool
    let onSelectLanguage: (String) -> Void
    /// `nil` : l'hôte n'a aucune route de demande (une légende de message ne se
    /// traduit pas d'ici) — ni pastille ni icône de traduction (loi 4), seuls
    /// les drapeaux des langues déjà servies.
    let onOpenTranslations: (() -> Void)?

    var body: some View {
        switch offer {
        case .none:
            EmptyView()
        case .languages(let codes, let active):
            HStack(spacing: 6) {
                if let onOpenTranslations {
                    TranslationsBadge(metrics: .overlay, action: onOpenTranslations)
                }
                ForEach(codes, id: \.self) { code in
                    LanguageFlagChip(
                        code: code,
                        isActive: active?.lowercased() == code.lowercased(),
                        metrics: .overlay
                    ) {
                        onSelectLanguage(code)
                    }
                }
                indicateurDeDemande
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(String(localized: "gallery.caption.languages",
                                       defaultValue: "Langue de la légende",
                                       bundle: .main))
            .accessibilityIdentifier("media.caption.translation.languages")
        case .translate:
            if let onOpenTranslations {
                HStack(spacing: 6) {
                    Button {
                        HapticFeedback.light()
                        onOpenTranslations()
                    } label: {
                        Image(systemName: "translate")
                            .font(MeeshyFont.relative(15, weight: .semibold))
                            .foregroundStyle(Color.white)
                            .frame(minWidth: 32, minHeight: 32)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(String(localized: "bubble.footer.translation.request",
                                               defaultValue: "Demander la traduction", bundle: .main))
                    .accessibilityIdentifier("media.caption.translation.request")
                    indicateurDeDemande
                }
            }
        }
    }

    @ViewBuilder
    private var indicateurDeDemande: some View {
        if isRequesting {
            ProgressView()
                .tint(.white)
                .controlSize(.small)
                .accessibilityLabel(String(localized: "feed.post.translation.requested",
                                           defaultValue: "Demandée", bundle: .main))
        }
    }
}

extension MediaCaptionTranslationRow {
    /// **L'accessoire de légende** que galerie et scène passent à
    /// `MediaCaptionOverlay(accessory:)` — `nil` quand l'offre est vide, pour
    /// qu'aucun emplacement fantôme ne s'insère entre le texte et son invite.
    var captionAccessory: AnyView? {
        offer.paintsRow(canRequest: onOpenTranslations != nil) ? AnyView(self) : nil
    }
}

extension CaptionTranslationOffer {
    /// **La rangée peint-elle quelque chose ?** L'icône « traduire » sans route
    /// de demande serait un contrôle inerte (loi 4) : l'offre `.translate` ne
    /// peint rien si l'hôte ne sait pas demander.
    nonisolated func paintsRow(canRequest: Bool) -> Bool {
        switch self {
        case .none: return false
        case .languages: return true
        case .translate: return canRequest
        }
    }
}
