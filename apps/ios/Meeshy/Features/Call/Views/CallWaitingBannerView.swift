import SwiftUI
import UIKit
import MeeshyUI
import MeeshySDK

struct CallWaitingBannerView: View {
    // Audit P2-iOS-11 — refactored from a `show()`-returning-a-new-View
    // pattern (which mutated `@State` storage on a struct copy — fragile and
    // not officially supported) to a parent-driven `@Binding isVisible`.
    // The auto-dismiss Task is now actually scheduled (the previous
    // `autoDismissSeconds` init parameter was accepted but never consumed).
    let callerName: String
    let autoDismissSeconds: TimeInterval
    let onReject: () -> Void
    let onEndAndAnswer: () -> Void

    @Binding var isVisible: Bool
    @State private var autoDismissTask: Task<Void, Never>?
    // Audit P2-iOS-9 — respect the user's Reduce Motion preference; the
    // banner uses a spring for its enter/exit animations; when reduce motion
    // is on, collapse to a simple cross-fade.
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(
        callerName: String,
        autoDismissSeconds: TimeInterval = 15,
        isVisible: Binding<Bool>,
        onReject: @escaping () -> Void,
        onEndAndAnswer: @escaping () -> Void
    ) {
        self.callerName = callerName
        self.autoDismissSeconds = autoDismissSeconds
        self._isVisible = isVisible
        self.onReject = onReject
        self.onEndAndAnswer = onEndAndAnswer
    }

    var body: some View {
        if isVisible {
            VStack(spacing: 0) {
                HStack(spacing: MeeshySpacing.md) {
                    Image(systemName: "phone.fill")
                        .font(.title3)
                        .foregroundStyle(.white)

                    VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                        Text(callerName)
                            .font(.headline)
                            .foregroundStyle(.white)
                            // A long display name must not wrap the banner to
                            // 2+ lines and grow it — the row also has to fit
                            // the "Refuser"/"Répondre" buttons, which need a
                            // second incoming call actioned fast.
                            .lineLimit(1)
                        Text(String(localized: "call.waiting.incoming", defaultValue: "Appel entrant...", bundle: .main))
                            .font(.caption)
                            .foregroundStyle(MeeshyColors.mediaChromeSecondary)
                    }

                    Spacer()

                    // Le blanc ne tient pas 4,5:1 sur le rouge ni sur le vert du
                    // kit : les deux actions sont les boutons teintés du kit, encre
                    // de couleur sur aplat doux, cibles de 44 pt (#25705).
                    MeeshyButton(
                        String(localized: "call.waiting.reject", defaultValue: "Refuser", bundle: .main),
                        kind: .danger,
                        size: .s44
                    ) {
                        dismiss()
                        onReject()
                    }
                    .accessibilityLabel(String(localized: "call.waiting.reject.a11y", defaultValue: "Refuser l'appel de \(callerName)", bundle: .main))
                    .accessibilityHint(String(localized: "call.waiting.reject.hint", defaultValue: "Refuse le nouvel appel entrant, la conversation en cours n'est pas interrompue", bundle: .main))

                    MeeshyButton(
                        String(localized: "call.waiting.answer", defaultValue: "Répondre", bundle: .main),
                        kind: .tinted,
                        size: .s44,
                        tint: MeeshyColors.success
                    ) {
                        dismiss()
                        onEndAndAnswer()
                    }
                    .accessibilityLabel(String(localized: "call.waiting.answer.a11y", defaultValue: "Raccrocher et répondre à \(callerName)", bundle: .main))
                    .accessibilityHint(String(localized: "call.waiting.answer.hint", defaultValue: "Termine l'appel en cours et répond au nouvel appel entrant", bundle: .main))
                }
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.vertical, MeeshySpacing.md)
            }
            .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous), tone: .deep)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.top, MeeshySpacing.sm)
            // P2-iOS-9 — slide from top when motion is allowed; fade only
            // when reduce motion is on (no translational movement).
            .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
            .accessibilityElement(children: .contain)
            .accessibilityLabel(String(localized: "call.waiting.banner.a11y", defaultValue: "Appel entrant de \(callerName)", bundle: .main))
            .onAppear {
                scheduleAutoDismiss()
                UIAccessibility.post(
                    notification: .announcement,
                    argument: String(localized: "call.waiting.banner.a11y", defaultValue: "Appel entrant de \(callerName)", bundle: .main)
                )
            }
            .onDisappear {
                autoDismissTask?.cancel()
                autoDismissTask = nil
            }
            // Bannière blanc-sur-verre : on épingle le verre en sombre pour
            // rester lisible en mode Light (sinon le verre vire au clair et le
            // texte blanc devient illisible).
            .environment(\.colorScheme, .dark)
        }
    }

    private func dismiss() {
        autoDismissTask?.cancel()
        autoDismissTask = nil
        // P2-iOS-9 — le rebond discret `rise`, ou son fondu court sous
        // « Réduire les animations » (lu dans l'environnement).
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            isVisible = false
        }
    }

    private func scheduleAutoDismiss() {
        guard autoDismissSeconds > 0 else { return }
        autoDismissTask?.cancel()
        let seconds = autoDismissSeconds
        autoDismissTask = Task { @MainActor in
            guard await cancellableSleep(for: .seconds(seconds)), !Task.isCancelled else { return }
            // ignoring the banner for `autoDismissSeconds`
            // used to just hide it (isVisible = false) without ever calling
            // `onReject()`, unlike the explicit "Refuser" button. The caller
            // was left ringing indefinitely (no busy signal) until their own
            // client-side timeout or the gateway's 60s ringing timer, and
            // `CallManager.pendingIncomingCall` stayed set with no visible
            // UI to act on it. The timeout must resolve the pending call the
            // same way the reject button does.
            dismiss()
            onReject()
        }
    }
}
