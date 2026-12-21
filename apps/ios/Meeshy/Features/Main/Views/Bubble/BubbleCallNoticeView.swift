import SwiftUI
import MeeshySDK
import MeeshyUI

/// Compact, actionable call-summary notice — replaces the plain centered capsule
/// (`BubbleSystemNoticeView`) for system messages that carry structured call
/// metadata (`messageSource == .system` + `callSummary != nil`).
///
/// Design (2026-07, per product feedback):
/// - **Single left glyph carries all meaning**: the media type (video / phone)
///   plus a corner direction chip. Incoming arrow points **down** (`arrow.down.left`),
///   outgoing points up (`arrow.up.right`) — the trailing call-back badge was
///   removed so the bubble hugs its content instead of stretching wide.
/// - **Title + metrics row** in the bubble body: the title ("Appel vidéo entrant")
///   over a glyphed metrics line — clock glyph + duration · transfer glyph + data
///   spent ("⏱ 00:49 · ⇅ ~9.3 MB"). Network quality still lives in the detail sheet.
/// - **Call time bottom-right** like every other chat bubble ("18:41"), so the
///   metrics carry the "how much" and the corner carries the "when".
/// - **Long-press → detail sheet** (`CallSummaryDetailSheet`) surfaces the full
///   record: type, precise timestamp, duration, data, network quality (histogram
///   later) and a one-tap call-back.
/// - **Tap = quick call-back** (FaceTime/WhatsApp redial), re-using the same media.
///
/// Stateless leaf apart from its own sheet-presentation `@State`: all rendering
/// inputs are primitives / pre-resolved values (direction resolved per-viewer at
/// build time). The call-back closure is excluded from equality.
struct BubbleCallNoticeView: View, Equatable {
    let notice: BubbleContent.CallNotice
    /// Conversation accent (hex) — mirrors `BubbleQuotedReply.accentHex`. Per
    /// `apps/ios/CLAUDE.md` "Conversation Accent Color": ALL conversation-context
    /// components must use the conversation's accent, never a hardcoded brand color.
    let accentHex: String
    let isDark: Bool
    var onCallBack: ((CallSummaryMetadata) -> Void)? = nil
    var onLongPress: (() -> Void)? = nil

    /// Drives the live-call pulsing dot (SwiftUI repeatForever — no per-cell
    /// Timer). Pure presentation state, excluded from Equatable by nature.
    @State private var livePulse = false

    /// #19790 — « en cours » attend la confirmation du serveur sur CET appel
    /// (`CallNoticeLiveness`) : une copie locale qui a raté la fin de l'appel ne
    /// propose plus « Rejoindre ». État de présentation, hors de l'égalité.
    @State private var liveness: CallNoticeLiveness = .unverified

    // `Equatable` est MANUEL sur cette vue (voir `==` juste dessous), donc deux
    // propriétés `@Environment` ne cassent rien ici — contrairement à
    // `BubbleEditedIndicator`, `Equatable` par synthèse, qui passe par
    // `.meeshyAnimation` pour rester sans état.
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    /// #24185 — l'appareil est-il déjà dans l'appel que la bulle annonce ?
    @Environment(\.activeCallIdentity) private var activeCallIdentity
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    static func == (lhs: BubbleCallNoticeView, rhs: BubbleCallNoticeView) -> Bool {
        lhs.notice == rhs.notice && lhs.accentHex == rhs.accentHex && lhs.isDark == rhs.isDark
    }

    private var summary: CallSummaryMetadata { CallNoticeLiveness.presented(notice.summary, liveness: liveness) }
    private var isOutgoing: Bool { notice.isOutgoing }

    var body: some View {
        // Aligned like a chat bubble (WhatsApp call-log treatment): outgoing
        // calls hug the trailing edge, incoming/missed/declined hug the leading
        // edge. The side + the glyph's direction chip encode the direction.
        HStack(spacing: 0) {
            if isOutgoing { Spacer(minLength: 48) }
            // **Rappeler demande un DOUBLE TAP** (directive 2026-08-24,
            // second passage : « pour les messages système mettre plutôt le
            // double tap et pas le tap long ; le longpress doit afficher les
            // options habituelles »).
            //
            // Un tap SIMPLE posait l'appel — l'action la plus lourde du fil,
            // celle qui sonne chez quelqu'un, sur une carte large posée dans
            // une liste qui défile. L'audit du 2026-07-03 avait déjà dû la
            // protéger d'un « pocket-dial ». Le premier correctif du
            // 2026-08-24 l'a donc déplacée sur l'appui long ; juste sur
            // l'intention, faux sur le moyen — l'appui long n'était pas
            // libre. C'est le geste qui ouvre, PARTOUT ailleurs dans le fil,
            // les options d'un message ; une carte système qui se
            // l'approprie ne gagne pas un geste, elle en VOLE un.
            //
            // Le double tap n'appartient à personne : deux contacts, donc
            // aucun déclenchement au défilement, et rien de confisqué.
            // L'appui long retourne au menu du message — d'où les détails
            // d'appel sont désormais atteignables (`PrimaryAction.callDetail`).
            // VoiceOver n'a ni double tap ni appui long : les DEUX
            // destinations lui sont offertes explicitement ci-dessous.
            VStack(alignment: isOutgoing ? .trailing : .leading, spacing: CallNoticeCardLayout.journalGap) {
                card
                    .contentShape(Rectangle())
                    .onTapGesture(count: 2) {
                        onCallBack?(summary)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(accessibilityLabel)
                    .accessibilityHint(Text(presentation.isLive
                        ? (presentation.selfPresence == .inTheCall ? LiveCallSelfCopy.backHint : String(localized: "bubble.call.join.a11y.hint.doubleTap",
                                 defaultValue: "Touchez deux fois pour rejoindre l'appel", bundle: .main))
                        : String(localized: "bubble.call.callback.hint.doubleTap",
                                 defaultValue: "Touchez deux fois pour rappeler", bundle: .main)))
                    .accessibilityAction(named: Text(presentation.isLive
                        ? String(localized: "bubble.call.join.action", defaultValue: "Rejoindre l'appel", bundle: .main)
                        : String(localized: "bubble.call.callback.action", defaultValue: "Rappeler", bundle: .main))) {
                        onCallBack?(summary)
                    }
                    .accessibilityAction(named: Text(String(localized: "bubble.call.details.action", defaultValue: "Détails de l'appel", bundle: .main))) {
                        onLongPress?()
                    }
                if let recording = notice.recording {
                    CallRecordingPlayback(recording: recording, accentHex: accentHex)
                }
                if BubbleCallJournalOffer.isOffered(summary) {
                    BubbleCallJournalUnderCard(callId: summary.callId, accentHex: accentHex, alignsTrailing: isOutgoing)
                }
            }
            if !isOutgoing { Spacer(minLength: 48) }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, CallNoticeCardLayout.rowVerticalPadding)
        .task(id: notice.summary.callId) {
            guard notice.summary.isLive else { return }
            liveness = await CallNoticeLivenessChecker.shared.liveness(callId: notice.summary.callId)
        }
    }

    /// L'heure ne prend plus de ligne à elle (#24725) : elle suit la ligne de
    /// détail (durée · taille, ou l'appel en cours), sinon le titre — une carte
    /// d'appel manqué tient sur une ligne.
    private var card: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            leadingGlyph
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                line(carriesTime: timeLine == .title) {
                    Text(title)
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        .foregroundStyle(ThemeManager.shared.textPrimary)
                        .lineLimit(1)
                }
                if let participants = participantsLine {
                    Text(participants)
                        .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .medium))
                        .foregroundStyle(ThemeManager.shared.textSecondary)
                        .lineLimit(1)
                }
                if let liveSubtitle = presentation.liveSubtitle {
                    line(carriesTime: true) { liveRow(subtitle: liveSubtitle) }
                } else if hasMetrics {
                    line(carriesTime: true) { metricsRow }
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, CallNoticeCardLayout.cardVerticalPadding)
        .frame(minHeight: 44)
        .background(simpleContour)
        .contentShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
    }

    private var hasMetrics: Bool { durationLabel != nil || summary.dataSpentLabel != nil }

    private var timeLine: CallNoticeCardLayout.TimeLine {
        CallNoticeCardLayout.timeLine(hasDetailLine: presentation.liveSubtitle != nil || hasMetrics)
    }

    private func line<Content: View>(carriesTime: Bool, @ViewBuilder _ content: () -> Content) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: MeeshySpacing.sm) {
            content()
            if carriesTime {
                Text(notice.timeString)
                    .font(MeeshyFont.relative(MeeshyFont.captionSize - 1, weight: .medium))
                    .foregroundStyle(ThemeManager.shared.textMuted)
                    .lineLimit(1)
                    .accessibilityHidden(true)
            }
        }
    }

    // MARK: - Metrics row (glyphed duration + data spent)

    /// Duration and data spent, each led by its glyph — clock for duration,
    /// up/down arrows for the data transferred — separated by a middot. Absent
    /// entirely when neither exists (missed / rejected / zero-length calls), so
    /// those bubbles collapse to just the title. Mirrors the detail sheet's
    /// `clock` / `arrow.up.arrow.down` glyphs for cross-surface consistency.
    @ViewBuilder private var metricsRow: some View {
        let duration = durationLabel
        let data = summary.dataSpentLabel
        if duration != nil || data != nil {
            HStack(spacing: MeeshySpacing.xs) {
                if let duration { metric(icon: "clock", text: duration) }
                if duration != nil, data != nil {
                    MetaSeparator()
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .medium))
                        .foregroundStyle(ThemeManager.shared.textMuted)
                }
                if let data { metric(icon: "arrow.up.arrow.down", text: data) }
            }
        }
    }

    /// Live-call sub-row: pulsing accent dot + "Toucher pour rejoindre".
    /// Replaces the metrics row while the call is ongoing (no duration, no
    /// data — those only exist once the call is terminal).
    private func liveRow(subtitle: String) -> some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            Circle()
                .fill(tint)
                .frame(width: 7, height: 7)
                .opacity(livePulse ? 0.3 : 1)
                .meeshyAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true), value: livePulse)
                // Le repos est `false`, donc **opacité 1** — l'INVERSE de la
                // cible de l'animation. Se poser sur la cible (0.3), ce que
                // fait le portillon d'ambiance de l'onboarding, laisserait un
                // point d'appel en cours presque invisible : le remède rendrait
                // l'indicateur moins lisible que le défaut (#4286).
                .onAppear { livePulse = !reduceMotion }
                .accessibilityHidden(true)
            Text(subtitle)
                .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .medium))
                .foregroundColor(tint)
                .lineLimit(1)
        }
    }

    private func metric(icon: String, text: String) -> some View {
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: icon)
                .font(MeeshyFont.relative(MeeshyIconSize.xxs, weight: .semibold))
            Text(text)
                .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .medium))
                .lineLimit(1)
        }
        .foregroundColor(ThemeManager.shared.textMuted)
    }

    // MARK: - Leading media + direction glyph

    /// Media icon (video / phone) in a tinted disc, with a small corner chip that
    /// encodes direction: incoming arrow points **down** (`arrow.down.left`),
    /// outgoing points up. Both media types get the same direction treatment, so
    /// a video call's direction is now as legible as an audio call's.
    private var leadingGlyph: some View {
        ZStack {
            Circle()
                .fill(tint.opacity(isDark ? 0.14 : 0.09))
                .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
            Image(systemName: mediaGlyph)
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .semibold))
                .foregroundColor(tint)
        }
        .overlay(alignment: .bottomTrailing) { directionChip }
        .accessibilityHidden(true)
    }

    private var directionChip: some View {
        ZStack {
            Circle()
                .fill(ThemeManager.shared.backgroundPrimary)
                .frame(width: 16, height: 16)
            Image(systemName: directionGlyph)
                .font(MeeshyFont.relative(8, weight: .black))
                .foregroundColor(tint)
        }
        .offset(x: 3, y: 3)
    }

    // MARK: - Simple contour background

    private var simpleContour: some View {
        ZStack {
            RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                .fill(tint.opacity(isDark ? 0.06 : 0.03))
            RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                .stroke(tint.opacity(isDark ? 0.25 : 0.15), lineWidth: MeeshyBorder.hairline)
        }
    }

    // MARK: - Derived visuals

    private var presentation: CallNoticePresentation {
        CallNoticePresentation(summary: summary, isOutgoing: isOutgoing, accentHex: accentHex,
                               selfPresence: activeCallIdentity.presence(callId: notice.summary.callId))
    }

    private var tint: Color { presentation.tint }

    /// Media type only — direction is carried by the corner chip.
    private var mediaGlyph: String { presentation.mediaGlyph }

    /// Direction arrow: incoming points down-left, outgoing points up-right.
    private var directionGlyph: String { presentation.directionGlyph }

    private var title: String { presentation.title }

    /// Duration chip only for connected calls that actually lasted.
    private var durationLabel: String? {
        guard summary.outcome == .completed, summary.durationSeconds > 0 else { return nil }
        return summary.durationLabel
    }

    private var directionWord: String {
        isOutgoing
            ? String(localized: "bubble.call.outgoing", defaultValue: "Sortant", bundle: .main)
            : String(localized: "bubble.call.incoming", defaultValue: "Entrant", bundle: .main)
    }

    // MARK: - Accessibility

    /// « Awa, Karim, Lina et vous » sous le titre, quand la passerelle a servi les noms.
    private var participantsLine: String? {
        summary.participantsLine(viewerId: notice.viewerId, youLabel: String(localized: "call.card.participants.you", defaultValue: "vous", bundle: .main))
    }

    private var accessibilityLabel: Text {
        var parts: [String] = [title, directionWord, notice.timeString]
        if let participants = participantsLine { parts.insert(participants, at: 1) }
        if let duration = durationLabel { parts.append(duration) }
        if let data = summary.dataSpentLabel { parts.append(data) }
        return Text(parts.joined(separator: ", "))
    }
}

// MARK: - Card layout

/// Les mesures d'une carte d'appel dans le fil, resserrées par #24725. La
/// cible de 44 pt reste tenue par une zone de toucher plus grande que le
/// dessin (`frame(minHeight: 44)` de la carte, débord du lien du journal),
/// jamais par de l'espace vide.
enum CallNoticeCardLayout {
    enum TimeLine: Equatable { case title, detail }

    /// Écart entre la carte et ce qui se déplie dessous (enregistrement, lien
    /// du journal). Repli : `6` avant #24725.
    static let journalGap: CGFloat = MeeshySpacing.xxs
    /// Marge haute et basse de la rangée. Repli : `4` avant #24725.
    static let rowVerticalPadding: CGFloat = MeeshySpacing.xxs
    /// Remplissage vertical de la carte. Repli : `8` avant #24725.
    static let cardVerticalPadding: CGFloat = MeeshySpacing.xsPlus

    /// L'heure suit la ligne de détail quand elle existe, sinon le titre.
    static func timeLine(hasDetailLine: Bool) -> TimeLine { hasDetailLine ? .detail : .title }
}

// MARK: - Shared presentation

/// Shared presentation derivations for a call summary (tint, glyphs, title) — single
/// source of truth so the compact bubble and its long-press detail sheet can never
/// drift apart on how they describe the same call.
///
/// Internal (not private) for unit-testability — the live/cancelled matrix is
/// asserted in `BubbleContentMatrixTests` without any new test file.
struct CallNoticePresentation {
    let summary: CallSummaryMetadata
    let isOutgoing: Bool
    /// Conversation accent (hex) — see `BubbleCallNoticeView.accentHex`.
    let accentHex: String
    /// #24185 — l'appareil est-il déjà dans cet appel ? Seule la bulle du fil le sait.
    var selfPresence: ActiveCallIdentity.Presence = .notIn

    /// Le kind se lit AVANT l'outcome : un message vivant porte un outcome
    /// placeholder ('completed') qui ne doit jamais piloter le rendu.
    var isLive: Bool { summary.isLive }

    var tint: Color {
        if isLive { return Color(hex: accentHex) }
        switch summary.outcome {
        case .completed: return Color(hex: accentHex)
        case .missed, .rejected: return MeeshyColors.error
        case .failed: return MeeshyColors.warning
        }
    }

    /// Media type only — direction is carried by the corner chip.
    var mediaGlyph: String {
        summary.callType == .video ? "video.fill" : "phone.fill"
    }

    /// Direction arrow: incoming points down-left, outgoing points up-right.
    var directionGlyph: String {
        isOutgoing ? "arrow.up.right" : "arrow.down.left"
    }

    var title: String {
        let isVideo = summary.callType == .video
        if isLive {
            return isVideo
                ? String(localized: "bubble.call.video.ongoing", defaultValue: "Appel vidéo en cours", bundle: .main)
                : String(localized: "bubble.call.audio.ongoing", defaultValue: "Appel audio en cours", bundle: .main)
        }
        if summary.isCancelled(viewerIsInitiator: isOutgoing) {
            return String(localized: "bubble.call.cancelled", defaultValue: "Appel annulé", bundle: .main)
        }
        switch summary.outcome {
        case .completed:
            let type = isVideo
                ? String(localized: "bubble.call.video", defaultValue: "Appel vidéo", bundle: .main)
                : String(localized: "bubble.call.audio", defaultValue: "Appel audio", bundle: .main)
            let direction = isOutgoing
                ? String(localized: "bubble.call.outgoing.suffix", defaultValue: "sortant", bundle: .main)
                : String(localized: "bubble.call.incoming.suffix", defaultValue: "entrant", bundle: .main)
            return "\(type) \(direction)"
        case .missed:
            return isVideo
                ? String(localized: "bubble.call.video.missed", defaultValue: "Appel vidéo manqué", bundle: .main)
                : String(localized: "bubble.call.audio.missed", defaultValue: "Appel audio manqué", bundle: .main)
        case .rejected:
            return isOutgoing
                ? String(localized: "bubble.call.rejected.sent", defaultValue: "Appel refusé", bundle: .main)
                : String(localized: "bubble.call.rejected.received", defaultValue: "Appel rejeté", bundle: .main)
        case .failed:
            return isVideo
                ? String(localized: "bubble.call.video.failed", defaultValue: "Appel vidéo interrompu", bundle: .main)
                : String(localized: "bubble.call.audio.failed", defaultValue: "Appel audio interrompu", bundle: .main)
        }
    }

    /// Sous-titre affiché à la place des métriques quand l'appel est EN COURS
    /// (tap = rejoindre). `nil` pour tout état terminal.
    var liveSubtitle: String? {
        guard isLive else { return nil }
        switch selfPresence {
        case .inTheCall: return LiveCallSelfCopy.inTheCall
        case .ringingHere: return String(localized: "call.pill.status.ringing", defaultValue: "Sonnerie…", bundle: .main)
        case .notIn: return String(localized: "bubble.call.join.hint", defaultValue: "Toucher pour rejoindre", bundle: .main)
        case .endedHere: return nil
        }
    }
}

// MARK: - Detail sheet

/// Full record for a single call-summary notice, presented on long-press of the
/// compact bubble: media type, precise timestamp, duration, data spent and
/// network quality — plus a one-tap call-back. A precise quality histogram can
/// slot into `qualitySection` later without touching the bubble.
struct CallSummaryDetailSheet: View {
    let summary: CallSummaryMetadata
    let isOutgoing: Bool
    /// Conversation accent (hex) — see `BubbleCallNoticeView.accentHex`.
    let accentHex: String
    let timestamp: Date
    var onCallBack: ((CallSummaryMetadata) -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }

    @State private var transcript: CallTranscript? = nil
    @State private var networkJournal: CallNetworkJournalPresentation? = nil

    var body: some View {
        ScrollView {
            VStack(spacing: MeeshySpacing.xl) {
                header
                if onCallBack != nil {
                    callBackButton
                }
                details
                if let networkJournal {
                    CallNetworkJournalSection(presentation: networkJournal, accentColor: tint)
                }
                if let transcript {
                    CallTranscriptSection(transcript: transcript, accentHex: accentHex, tint: tint) {
                        self.transcript = nil
                    }
                }
            }
            .padding(MeeshySpacing.xl)
            // iPad/Mac width cap — mirrors FloatingCallPillView's established
            // 560pt ceiling: without it, `callBackButton`/`detailRow`'s Spacer()
            // stretch edge-to-edge on a wide sheet instead of reading as a
            // centered, compact record. Full width on iPhone (<560pt).
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        // Liquid Glass (iOS 26) : la conversation transparaît derrière la
        // feuille au lieu d'un aplat opaque — même traitement que
        // FeedCommentsSheet / MessageMoreSheet.
        .adaptiveSheetGlassBackground()
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .task(id: summary.callId) {
            // Replay serveur: cache local
            // chiffré d'abord, distant en fallback — `CallTranscriptLoader`.
            transcript = await CallTranscriptLoader.load(callId: summary.callId)
            networkJournal = await CallNetworkJournalStore.shared.journal(for: summary.callId)
                .map { CallNetworkJournalPresentation(journal: $0) }
                .flatMap { $0.isEmpty ? nil : $0 }
        }
    }

    // MARK: - Header

    private var header: some View {
        VStack(spacing: MeeshySpacing.md) {
            ZStack {
                Circle()
                    .fill(tint.opacity(MeeshyOpacity.light))
                    .frame(width: 64, height: 64)
                Image(systemName: mediaGlyph)
                    .font(MeeshyFont.relative(MeeshyIconSize.xxxl, weight: .semibold))
                    .foregroundColor(tint)
            }
            .overlay(alignment: .bottomTrailing) {
                ZStack {
                    Circle().fill(theme.backgroundPrimary).frame(width: 26, height: 26)
                    Image(systemName: directionGlyph)
                        .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .black))
                        .foregroundColor(tint)
                }
                .offset(x: 4, y: 4)
            }
            Text(title)
                .font(MeeshyFont.relative(MeeshyFont.title3Size, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .multilineTextAlignment(.center)
            Text(timestamp.formatted(date: .abbreviated, time: .shortened))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(theme.textMuted)
        }
        .padding(.top, MeeshySpacing.sm)
    }

    // MARK: - Call back

    private var callBackButton: some View {
        Button {
            onCallBack?(summary)
            dismiss()
        } label: {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: mediaGlyph)
                Text(callBackTitle).font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
            }
            .foregroundColor(.white)
            .frame(maxWidth: .infinity)
            .padding(.vertical, MeeshySpacing.md)
            .adaptiveGlassProminent(in: Capsule(), tint: Color(hex: accentHex))
        }
        .accessibilityLabel(callBackTitle)
    }

    private var callBackTitle: String {
        summary.callType == .video
            ? String(localized: "call.start.video", defaultValue: "Appel vidéo", bundle: .main)
            : String(localized: "call.start.audio", defaultValue: "Appel vocal", bundle: .main)
    }

    // MARK: - Details

    private var details: some View {
        VStack(spacing: 0) {
            detailRow(
                icon: mediaGlyph,
                label: String(localized: "calls.detail.type", defaultValue: "Type", bundle: .main),
                value: summary.callType == .video
                    ? String(localized: "calls.type.video", defaultValue: "Appel vidéo", bundle: .main)
                    : String(localized: "calls.type.audio", defaultValue: "Appel vocal", bundle: .main)
            )
            detailRow(
                icon: "calendar",
                label: String(localized: "calls.detail.date", defaultValue: "Date", bundle: .main),
                value: timestamp.formatted(date: .abbreviated, time: .shortened)
            )
            if summary.outcome == .completed, summary.durationSeconds > 0 {
                detailRow(
                    icon: "clock",
                    label: String(localized: "calls.detail.duration", defaultValue: "Durée", bundle: .main),
                    value: summary.durationLabel
                )
            }
            if let data = summary.dataSpentLabel {
                detailRow(
                    icon: "arrow.up.arrow.down",
                    label: String(localized: "calls.detail.data", defaultValue: "Données", bundle: .main),
                    value: data
                )
            }
            if let quality = summary.networkQuality {
                qualityRow(quality)
            }
        }
        .padding(.vertical, MeeshySpacing.xs)
        .adaptiveGlass(
            in: RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous),
            tint: tint.opacity(0.14)
        )
    }

    /// Network-quality row. A per-second quality histogram can render here later
    /// (the metadata already exposes an ordered `NetworkQuality` scale).
    private func qualityRow(_ quality: CallSummaryMetadata.NetworkQuality) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            Image(systemName: "waveform")
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(Color(hex: accentHex))
                .frame(width: 24)
                .accessibilityHidden(true)
            Text(String(localized: "calls.detail.quality", defaultValue: "Qualité", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(theme.textMuted)
            Spacer()
            Circle()
                .fill(qualityColor(quality))
                .frame(width: 8, height: 8)
                .accessibilityHidden(true)
            Text(qualityWord(quality))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(theme.textPrimary)
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.md)
        .accessibilityElement(children: .combine)
    }

    private func detailRow(icon: String, label: String, value: String) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            Image(systemName: icon)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(Color(hex: accentHex))
                .frame(width: 24)
                .accessibilityHidden(true)
            Text(label)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(theme.textMuted)
            Spacer()
            Text(value)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(theme.textPrimary)
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.md)
        .accessibilityElement(children: .combine)
    }

    // MARK: - Derived visuals

    private var presentation: CallNoticePresentation {
        CallNoticePresentation(summary: summary, isOutgoing: isOutgoing, accentHex: accentHex)
    }

    private var tint: Color { presentation.tint }

    private var mediaGlyph: String { presentation.mediaGlyph }

    private var directionGlyph: String { presentation.directionGlyph }

    private var title: String { presentation.title }

    private func qualityColor(_ quality: CallSummaryMetadata.NetworkQuality) -> Color {
        switch quality {
        case .excellent: return MeeshyColors.success
        case .good: return MeeshyColors.indigo400
        case .fair: return MeeshyColors.warning
        case .poor: return MeeshyColors.error
        }
    }

    private func qualityWord(_ quality: CallSummaryMetadata.NetworkQuality) -> String {
        switch quality {
        case .excellent: return String(localized: "bubble.call.quality.excellent", defaultValue: "Excellente", bundle: .main)
        case .good: return String(localized: "bubble.call.quality.good", defaultValue: "Bonne", bundle: .main)
        case .fair: return String(localized: "bubble.call.quality.fair", defaultValue: "Moyenne", bundle: .main)
        case .poor: return String(localized: "bubble.call.quality.poor", defaultValue: "Faible", bundle: .main)
        }
    }
}
