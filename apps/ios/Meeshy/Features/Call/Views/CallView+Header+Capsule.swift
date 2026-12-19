import SwiftUI
import MeeshySDK
import MeeshyUI

// #17341 — la capsule de droite de l'en-tête : vidéo « nom donné · durée », audio le
// réseau dégradé seul, groupe « nom · nombre · durée » (`CallHeaderCapsuleRule`).
// Une vue à elle, hors du type `CallView` : elle ne lit que ce qu'on lui remet.
// P15.4 — pendant un écran reçu en duo, elle dit « [icône écran] Écran de X » seule.

extension CallHeaderCapsule {
    /// Ce que la capsule nomme, à l'œil comme à l'oreille : « Écran de X » quand l'écran
    /// de la personne tient la scène, sinon le titre de la règle.
    var spokenTitle: String? {
        isReceivedScreen ? CallScreenShareCopy.screenOf(name: title ?? "") : title
    }
}

extension CallView {
    @ViewBuilder
    var durationChip: some View {
        if let capsule = headerCapsule {
            CallHeaderCapsuleChip(
                capsule: capsule,
                signalStrength: signalStrength,
                isRemoteQualityDegraded: callManager.isRemoteQualityDegraded,
                isReconnecting: isCallReconnecting,
                videoDurationBadgeAccessibilityLabel: videoDurationBadgeAccessibilityLabel,
                callManager: callManager,
                showQualityDetail: $showQualityDetail
            )
        }
    }

    private var isCallReconnecting: Bool {
        if case .reconnecting = callManager.callState { return true }
        return false
    }
}

struct CallHeaderCapsuleChip: View {
    let capsule: CallHeaderCapsule
    let signalStrength: CallSignalStrength
    let isRemoteQualityDegraded: Bool
    let isReconnecting: Bool
    let videoDurationBadgeAccessibilityLabel: String
    /// Lu sous `CallDurationClock`, jamais observé : la durée se redessine à chaque
    /// seconde sans que la capsule ne se réévalue au moindre changement de l'appel.
    let callManager: CallManager
    @Binding var showQualityDetail: Bool

    var body: some View {
        Group {
            if capsule.showsDuration {
                CallDurationClock { chipContent() }
            } else {
                chipContent()
            }
        }
        .callQualityDetailTrigger(isPresented: $showQualityDetail)
    }

    private func chipContent() -> some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            leadingGlyph
            chipIdentity
            if capsule.showsDuration {
                Text(Self.trailingText(duration: callManager.formattedDuration, isReconnecting: isReconnecting))
                    .font(.caption2.weight(.medium).monospacedDigit())
                    .foregroundStyle(isReconnecting ? MeeshyColors.warning : Color.white)
                    .fixedSize()
                    .contentTransition(.opacity)
            }
            if capsule.isReceivedScreen && capsule.showsNetwork {
                CallSignalGlyph(strength: signalStrength)
            }
            chipWarnings
        }
        // Un seul élément VoiceOver : la phrase de `videoDurationBadgeAccessibilityLabel`.
        .accessibilityElement(children: .ignore)
        .padding(.horizontal, MeeshySpacing.smPlus)
        .padding(.vertical, MeeshySpacing.xs)
        // Verre adaptatif à fond sombre (#8394) : lisible sur un flux clair.
        // #17323 — la capsule s'ouvre au toucher (détail de la qualité) :
        // un verre interactif, comme les boutons voisins.
        .modifier(CallInteractiveChromeCapsule())
        .clipShape(Capsule())
        .frame(height: 44)
        .accessibilityLabel(videoDurationBadgeAccessibilityLabel)
        .accessibilityValue(capsule.showsDuration ? callManager.spokenDuration : "")
        .accessibilityAddTraits(.updatesFrequently)
    }

    @ViewBuilder
    private var leadingGlyph: some View {
        if capsule.isReceivedScreen {
            Image(systemName: "rectangle.on.rectangle")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.white)
        } else if capsule.showsDuration {
            TransientCallSignalGlyph(strength: signalStrength)
        } else {
            CallSignalGlyph(strength: signalStrength)
        }
    }

    @ViewBuilder
    private var chipIdentity: some View {
        if capsule.isReceivedScreen, let spoken = capsule.spokenTitle {
            Text(spoken)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.white)
                .lineLimit(1)
                .truncationMode(.tail)
        } else if let title = capsule.title {
            Text(title)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.white)
                .lineLimit(1)
                .truncationMode(.tail)
            chipSeparator
        }
        if let count = capsule.participantCount {
            Image(systemName: "person.2.fill")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.white)
            Text(count, format: .number)
                .font(.caption2.weight(.medium).monospacedDigit())
                .foregroundStyle(Color.white)
                .fixedSize()
            chipSeparator
        }
    }

    /// En audio, la reconnexion a déjà sa pill sous l'avatar ; en vidéo, la capsule la dit en mots (#24190).
    @ViewBuilder
    private var chipWarnings: some View {
        if capsule.showsNetwork && isRemoteQualityDegraded {
            Image(systemName: "wifi.exclamationmark")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(MeeshyColors.warning)
        }
    }

    /// #24190 — pendant une coupure, le mot remplace la durée, qui continue de compter et revient seule.
    static var reconnectingWord: String {
        String(localized: "call.reconnecting", defaultValue: "Reconnexion…", bundle: .main)
    }

    static func trailingText(duration: String, isReconnecting: Bool) -> String {
        isReconnecting ? reconnectingWord : duration
    }

    private var chipSeparator: some View {
        MetaSeparator()
            .font(.caption2.weight(.medium))
            .foregroundStyle(Color.white.opacity(MeeshyOpacity.heavy))
    }
}
