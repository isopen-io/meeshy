import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Toucher de l'humeur de l'auteur (#10529)

private struct BubbleSenderMoodTapKey: EnvironmentKey {
    static let defaultValue: ((CGPoint) -> Void)? = nil
}

extension EnvironmentValues {
    /// Le toucher de la pastille d'humeur de l'auteur, posé par
    /// `ThemedMessageBubble` pour le pied qui porte son avatar. Une valeur
    /// d'environnement : le pied reste `Equatable` sur son seul modèle, et
    /// `BubbleStandardLayout` n'a rien à relayer. `nil` ⇒ pastille décorative.
    var bubbleSenderMoodTap: ((CGPoint) -> Void)? {
        get { self[BubbleSenderMoodTapKey.self] }
        set { self[BubbleSenderMoodTapKey.self] = newValue }
    }
}

/// The single message-bubble footer. Renders a `BubbleFooterModel` — flags +
/// translate on the leading edge, timestamp + delivery check pinned trailing.
/// `Equatable` on `model` only (the actions are stateless closures), so list
/// cells stay at zero re-render via `.equatable()`.
struct BubbleFooter: View, Equatable {
    let model: BubbleFooterModel
    let actions: BubbleFooterActions
    let style: BubbleFooterStyle
    let isDark: Bool
    @Environment(\.bubbleSenderMoodTap) private var senderMoodTap
    @Environment(\.bubbleSkin) private var skin
    @Environment(\.pendingUploadProgress) private var pendingUpload
    @Environment(\.dynamicTypeSize) private var typeSize

    static func == (lhs: BubbleFooter, rhs: BubbleFooter) -> Bool {
        lhs.model == rhs.model && lhs.style == rhs.style && lhs.isDark == rhs.isDark
    }

    var body: some View {
        switch style {
        case .row:     rowFooter
        case .overlay: overlayFooter
        case .compact: compactFooter
        }
    }

    // MARK: - Compact style (inline next to emoji-only)

    @ViewBuilder
    private var compactFooter: some View {
        // Bloc minimaliste destine a etre pose sur la meme baseline qu'un
        // emoji free-floating. Pas de drapeaux, pas de bouton translate,
        // pas de capsule de fond : juste timestamp + delivery check (si
        // message envoye). Le tout dans un HStack tres serre pour rester
        // visuellement attache a l'emoji.
        HStack(spacing: MeeshySpacing.xxs) {
            editMark
            externalMark(tint: compactMetaColor)
            if let timestamp = model.timestamp {
                Text(timestamp)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(compactMetaColor)
            }
            if model.delivery != nil {
                if model.isFailed, let onRetry = actions.onRetry {
                    Button(action: { onRetry() }) {
                        HStack(spacing: MeeshySpacing.xxs) {
                            deliveryView(tint: compactMetaColor, readTint: readColor)
                            Image(systemName: "arrow.clockwise")
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(MeeshyColors.stateFailed)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(String(localized: "bubble.footer.resend", defaultValue: "Renvoyer le message", bundle: .main))
                } else {
                    deliveryView(tint: compactMetaColor, readTint: readColor)
                }
            }
        }
    }

    private var compactMetaColor: Color {
        // Le compact footer s'affiche TOUJOURS hors d'une bulle (free-floating
        // emoji), donc on n'a pas de fond brand a contraster. On utilise la
        // couleur meta neutre quel que soit isMe.
        MeeshyColors.textMuted(isDark: isDark)
    }

    // MARK: - Row style (text / emoji / audio / story-reply)

    @ViewBuilder
    private var rowFooter: some View {
        if let sender = model.sender {
            HStack(alignment: .top, spacing: MeeshySpacing.sm) {
                MeeshyAvatar(
                    name: sender.name,
                    context: .messageBubble,
                    accentColor: sender.accentColor,
                    avatarURL: sender.avatarURL,
                    storyState: sender.storyRing,
                    moodEmoji: sender.moodEmoji,
                    presenceState: sender.presence,
                    isHere: sender.isHere,
                    ring: sender.ring,
                    circleUserId: sender.userId,
                    personId: sender.personId,
                    enablePulse: false,
                    onTap: actions.onSenderTap,
                    onViewProfile: actions.onSenderTap,
                    onViewStory: sender.storyRing == .none ? nil : actions.onViewStory,
                    onMoodTap: senderMoodTap
                )
                .modifier(MessageAvatarPressClaim(hasMenu: claimsAvatarPress(sender: sender)))
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    HStack(spacing: MeeshySpacing.xs) {
                        // Nom borné à 16 caractères:
                        // au-delà, le pseudo mangeait la rangée et repoussait
                        // l'heure + l'accusé de lecture contre le bord. Le
                        // `lineLimit(1)` reste comme filet pour les très grandes
                        // tailles Dynamic Type, mais la borne est posée ici.
                        Text(DisplayName.truncated(sender.name))
                            .font(.footnote.weight(.semibold))
                            .lineLimit(1)
                        roleBadge(sender.role)
                        if !markTakesItsLine { metaLeading }
                        Spacer(minLength: 4)
                        metaTrailing
                    }
                    if let username = sender.username {
                        Text(username)
                            .font(.caption2)
                            .foregroundStyle(metaColor.opacity(MeeshyOpacity.intense))
                            .lineLimit(1)
                    }
                    if markTakesItsLine { metaLeading }
                }
            }
        } else if markTakesItsLine {
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                metaLeading
                HStack(spacing: MeeshySpacing.xs) {
                    Spacer(minLength: 4)
                    metaTrailing
                }
            }
        } else {
            HStack(spacing: MeeshySpacing.xs) {
                metaLeading
                Spacer(minLength: 4)
                metaTrailing
            }
        }
    }

    /// Aux tailles d'accessibilité, la marque prend sa ligne : à côté de l'heure et des coches, son verbe se coupait
    /// (#26430).
    private var markTakesItsLine: Bool { typeSize.isAccessibilitySize && model.translation != .none }

    // MARK: - Overlay style (image / carousel / video)

    @ViewBuilder
    private var overlayFooter: some View {
        if model.timestamp != nil || model.delivery != nil {
            HStack(spacing: MeeshySpacing.xxs) {
                externalMark(tint: .white.opacity(MeeshyOpacity.intense))
                if let timestamp = model.timestamp {
                    Text(timestamp)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Color.white)
                }
                deliveryView(tint: .white.opacity(MeeshyOpacity.intense), readTint: MeeshyColors.indigo400)
            }
            .padding(.horizontal, MeeshySpacing.xsPlus)
            .padding(.vertical, MeeshySpacing.xxs)
            .background(Capsule().fill(MeeshyColors.mediaScrim))
        }
    }

    // MARK: - Shared element groups

    /// Le drapeau de la langue que le toucher donne (#26314, #26779) : la même place, que la version existe déjà ou
    /// qu'elle se demande.
    @ViewBuilder
    private var metaLeading: some View {
        if let onToggle = actions.onToggleTranslation {
            TranslationActionMark(
                action: model.translation, listens: model.listensToTranslation,
                face: .flag(originalLanguage: model.originalLanguage), tint: model.isMe ? skin.ink(MeeshyOpacity.intense) : readColor,
                statusInk: model.isMe ? skin.sentInk.color : nil,
                onToggle: onToggle, onExplore: actions.onExploreTranslation
            )
            // La bulle est un seul élément : ses actions nommées disent ce geste (`TranslationAccessibilityActions`).
            .accessibilityHidden(true)
        }
    }

    /// Trailing meta: delivery check (or retry button on failure) THEN
    /// timestamp, on ONE line — the check sits before the time (directive
    /// porteur, #25458).
    @ViewBuilder
    private var metaTrailing: some View {
        integrityMark
        editMark
        externalMark(tint: metaColor)
        deliveryMark
        if let timestamp = model.timestamp {
            Text(timestamp)
                .font(.caption.weight(.medium))
                .foregroundStyle(metaColor)
        }
    }

    @ViewBuilder
    private var deliveryMark: some View {
        if model.delivery != nil {
            if model.isFailed, let onRetry = actions.onRetry {
                Button(action: { onRetry() }) {
                    HStack(spacing: MeeshySpacing.xxs) {
                        deliveryView(tint: metaColor, readTint: readColor)
                        Image(systemName: "arrow.clockwise")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(MeeshyColors.stateFailed)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "bubble.footer.resend", defaultValue: "Renvoyer le message", bundle: .main))
            } else {
                deliveryView(tint: metaColor, readTint: readColor)
            }
        }
    }

    /// #7620 — « modifié » se dit ICI, juste avant l'heure, comme la rangée
    /// plate (`FocalMetaRow`) le fait déjà. En tête de bulle, le crayon
    /// tombait dans le coin arrondi que le `clipShape` de la bulle rogne.
    /// #14369 — le verdict de la couche appareil d'un hybride, avant l'heure.
    @ViewBuilder
    private var integrityMark: some View {
        if let integrity = model.integrity {
            BubbleDeviceLayerMark(integrity: integrity, isMe: model.isMe, isDark: isDark)
        }
    }

    @ViewBuilder
    private func externalMark(tint: Color) -> some View {
        if model.isExternal {
            Text(ExternalOriginMark.glyph)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(tint)
                .flipsForRightToLeftLayoutDirection(true)
                .accessibilityLabel(ExternalOriginMark.spokenLabel)
        }
    }

    @ViewBuilder
    private var editMark: some View {
        if let edit = model.edit {
            BubbleEditedIndicator(isMe: model.isMe, isSaving: edit == .saving, hasEditHistory: false, isDark: isDark,
                                  byModerator: edit == .editedByModerator)
        }
    }

    @ViewBuilder
    private func deliveryView(tint: Color, readTint: Color) -> some View {
        if let delivery = model.delivery {
            let check = BubbleDeliveryCheck(
                status: delivery,
                isOffline: model.isOffline,
                tint: tint,
                readTint: readTint,
                sendStartedAt: model.sendStartedAt,
                readOnBadge: model.readsOnBadge(in: style)
            )
            if pendingUpload == nil || delivery != .sending, let onShowReadStatus = actions.onShowReadStatus {
                // Tap sur les coches -> ouvre le sheet detail a l'onglet
                // "Vues" pour consulter qui a recu / qui a lu. Le bouton
                // englobe une hit-area 22pt pour rester confortable au
                // pouce sans elargir visuellement la coche.
                Button(action: {
                    onShowReadStatus()
                }) {
                    check
                        .frame(minWidth: 22, minHeight: 22)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "bubble.footer.readStatus", defaultValue: "Voir le statut de lecture", bundle: .main))
                .accessibilityHint(String(localized: "bubble.footer.readStatus.hint", defaultValue: "Ouvre le détail du message sur l'onglet Vues", bundle: .main))
            } else {
                check
            }
        }
    }

    @ViewBuilder
    private func roleBadge(_ role: MemberRole?) -> some View {
        if let role, role != .member {
            Label {
                Text(role.displayName).font(.caption2)
            } icon: {
                Image(systemName: role.icon).font(.caption2)
            }
            .foregroundColor(role == .creator ? MeeshyColors.warning : MeeshyColors.indigo500)
        }
    }

    /// Le menu de la personne est celui de tous ses avatars (#24911) : l'avatar le compose depuis `personId`. Il
    /// réclame l'appui long dès qu'il en a un, pour que le menu du message ne s'ouvre pas avec le sien.
    private func claimsAvatarPress(sender: SenderIdentity) -> Bool {
        PersonAvatarMenu.claimsLongPress(personId: sender.personId, hasProfile: actions.onSenderTap != nil,
                                         hasStory: sender.storyRing != .none && actions.onViewStory != nil)
    }

    private var metaColor: Color {
        model.isMe ? skin.ink(MeeshyOpacity.heavy) : MeeshyColors.textMuted(isDark: isDark)
    }

    private var readColor: Color {
        // Off-fill `.read` is indigo — never white, never bold; on a fill the check
        // sits on its own badge (`readsOnBadge`, #10794). A lighter
        // indigo reads on dark surfaces, a deeper one on light surfaces.
        isDark ? MeeshyColors.indigo400 : MeeshyColors.indigo600
    }
}
