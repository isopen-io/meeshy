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
                    Button(action: { onRetry(); HapticFeedback.light() }) {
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
                    enablePulse: false,
                    onTap: actions.onSenderTap,
                    onViewProfile: actions.onSenderTap,
                    onViewStory: actions.onViewStory,
                    onMoodTap: senderMoodTap,
                    contextMenuItems: avatarMenu(sender: sender)
                )
                .modifier(MessageAvatarPressClaim(hasMenu: avatarMenu(sender: sender) != nil))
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
                        metaLeading
                        Spacer(minLength: 4)
                        metaTrailing
                    }
                    if let username = sender.username {
                        Text(username)
                            .font(.caption2)
                            .foregroundStyle(metaColor.opacity(MeeshyOpacity.intense))
                            .lineLimit(1)
                    }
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

    /// Leading affordances: translate controller + language flags.
    ///
    /// **Ordre voulu** : le bouton translate `🌐` vient TOUJOURS EN PREMIER
    /// (position stable), suivi des drapeaux disponibles à sa droite. Cette
    /// disposition garantit qu'un utilisateur retrouve le contrôleur exactement
    /// au même endroit, qu'une traduction existe déjà ou non — il peut donc
    /// systématiquement demander une autre langue sans devoir repérer un
    /// bouton qui se déplace selon le nombre de drapeaux. Avant ce changement
    /// les drapeaux occupaient le leading et poussaient le translate, ce qui
    /// rendait l'affordance instable.
    @ViewBuilder
    private var metaLeading: some View {
        // #7599 / #7620 — l'icône n'est la porte vers la demande que là où
        // AUCUN drapeau ne dit déjà la traduction. La règle est celle du
        // MODÈLE : la vue ne la redécide pas à partir du seul rappel.
        if model.showsTranslateGlyph, let onTranslate = actions.onTranslate {
            Button(action: { onTranslate(); HapticFeedback.light() }) {
                Image(systemName: "translate")
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(MeeshyColors.indigo400)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(localized: "bubble.footer.translation.request", defaultValue: "Demander la traduction", bundle: .main))
        }
        if !model.flags.isEmpty {
            HStack(spacing: MeeshySpacing.xxs) {
                ForEach(model.flags, id: \.code) { flag in
                    footerFlagPill(flag)
                }
            }
        }
    }

    /// Trailing meta: timestamp + delivery check (or retry button on failure).
    @ViewBuilder
    private var metaTrailing: some View {
        integrityMark
        editMark
        externalMark(tint: metaColor)
        if let timestamp = model.timestamp {
            Text(timestamp)
                .font(.caption.weight(.medium))
                .foregroundStyle(metaColor)
        }
        if model.delivery != nil {
            if model.isFailed, let onRetry = actions.onRetry {
                Button(action: { onRetry(); HapticFeedback.light() }) {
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
                sendStartedAt: model.sendStartedAt
            )
            if pendingUpload == nil || delivery != .sending, let onShowReadStatus = actions.onShowReadStatus {
                // Tap sur les coches -> ouvre le sheet detail a l'onglet
                // "Vues" pour consulter qui a recu / qui a lu. Le bouton
                // englobe une hit-area 22pt pour rester confortable au
                // pouce sans elargir visuellement la coche.
                Button(action: {
                    HapticFeedback.light()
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

    /// Le pied de bulle sert la MÊME puce que le fil, le détail, les
    /// commentaires, la story et les reels — `LanguageFlagChip`, en registre
    /// `.compact`.
    ///
    /// Ce que le registre préserve de la version qui vivait ici : un `Button`
    /// (et non un `onTapGesture`, dont le tap serait avalé par le
    /// `.simultaneousGesture(LongPressGesture(0.35))` que `BubbleSwipeContainer`
    /// pose sur la bulle), un `contentShape` À L'INTÉRIEUR du label, et la cible
    /// de 22 pt qui tient même quand le drapeau est inactif — sans soulignement,
    /// le `VStack` retomberait à ~12 pt.
    private func footerFlagPill(_ flag: FooterFlag) -> some View {
        LanguageFlagChip(code: flag.code, isActive: flag.isActive, metrics: .compact) {
            actions.onFlagTap?(flag.code)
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

    private func avatarMenu(sender: SenderIdentity) -> [AvatarContextMenuItem]? {
        var items: [AvatarContextMenuItem] = []
        if let onViewStory = actions.onViewStory, sender.storyRing != .none {
            items.append(AvatarContextMenuItem(
                label: String(localized: "bubble.avatar.viewStory", defaultValue: "Voir la story", bundle: .main),
                icon: "play.circle.fill",
                action: onViewStory
            ))
        }
        if let onSenderTap = actions.onSenderTap {
            items.append(AvatarContextMenuItem(
                label: String(localized: "bubble.avatar.viewProfile", defaultValue: "Voir le profil", bundle: .main),
                icon: "person.circle",
                action: onSenderTap
            ))
        }
        return items.isEmpty ? nil : items
    }

    private var metaColor: Color {
        model.isMe ? skin.ink(MeeshyOpacity.heavy) : MeeshyColors.textMuted(isDark: isDark)
    }

    private var readColor: Color {
        // `.read` is always indigo — never white, never bold. A lighter
        // indigo reads on dark surfaces, a deeper one on light surfaces.
        isDark ? MeeshyColors.indigo400 : MeeshyColors.indigo600
    }
}
