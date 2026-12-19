import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// LA FEUILLE « <NOM> DEMANDE OÙ TU ES » (#23175) : sa position sur une mini-carte quand elle l'a jointe, puis Oui et
/// Non. « Oui » lit ma position une fois et l'envoie ; localisation refusée, le bouton devient « Ouvrir les Réglages »
/// et rien ne part. Fermer — la croix ou le glisser — n'envoie rien.
struct LocationAskSheet: View {
    let ask: LocationAsked
    let needsLocation: Bool
    let answer: @MainActor (LocationAskAnswer) async -> LocationAskReply
    let close: () -> Void

    @State private var sending: LocationAskAnswer?
    @Environment(\.openURL) private var openURL

    static let mapHeight: CGFloat = 160

    var body: some View {
        ScrollView {
            VStack(spacing: MeeshySpacing.lg) {
                closeRow
                if let position = ask.askerPosition {
                    LocationAskAskerMap(ask: ask, position: position, height: Self.mapHeight)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                MeeshyAvatar(name: ask.asker.name, context: .profileSheet, avatarURL: ask.asker.avatar,
                             ring: KnownPeopleCache.shared.ring(for: ask.asker.id, served: ask.asker.avatarRing))
                    .accessibilityHidden(true)
                Text(LocationAskWording.title(name: ask.asker.name))
                    .font(.title3.weight(.semibold))
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text(needsLocation ? LocationAskWording.locationDenied : LocationAskWording.body)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                buttons
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.bottom, MeeshySpacing.xl)
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("location.ask.sheet")
    }

    private var closeRow: some View {
        HStack {
            Spacer()
            Button(action: close) {
                Image(systemName: "xmark")
                    .font(.body.weight(.semibold))
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(LocationAskWording.close)
            .accessibilityIdentifier("location.ask.close")
        }
    }

    @ViewBuilder
    private var buttons: some View {
        HStack(spacing: MeeshySpacing.md) {
            answerButton(.no, kind: .glass)
            if needsLocation {
                MeeshyButton(LocationAskWording.openSettings, kind: .primary, size: .s50, width: .fill) {
                    guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
                    openURL(url)
                }
                .accessibilityIdentifier("location.ask.settings")
            } else {
                answerButton(.yes, kind: .primary)
            }
        }
    }

    private func answerButton(_ value: LocationAskAnswer, kind: MeeshyButtonKind) -> some View {
        MeeshyButton(LocationAskWording.answerLabel(value), kind: kind, size: .s50, width: .fill,
                     isPending: sending == value) {
            guard sending == nil else { return }
            sending = value
            Task {
                let reply = await answer(value)
                sending = nil
                if reply == .answered { HapticFeedback.success() }
                if reply != .needsLocation, let notice = LocationAskWording.notice(for: reply) {
                    FeedbackToastManager.shared.showError(notice)
                }
            }
        }
        .disabled(sending != nil)
        .accessibilityIdentifier("location.ask.\(value.rawValue)")
    }
}

/// La mini-carte de la feuille : la position du demandeur, à l'instant où il l'a jointe. Rien ne s'y touche.
private struct LocationAskAskerMap: View {
    let ask: LocationAsked
    let position: LocationAskPosition
    let height: CGFloat

    @State private var viewport: LocationMapViewport?

    var body: some View {
        let pin = LocationKnownPin(id: ask.asker.id, name: ask.asker.name, avatarURL: ask.asker.avatar,
                                   latitude: position.latitude, longitude: position.longitude, at: position.measuredAt,
                                   ring: KnownPeopleCache.shared.ring(for: ask.asker.id, served: ask.asker.avatarRing))
        let spot: LocationMapSpot = (latitude: pin.latitude, longitude: pin.longitude,
                                     radiusMeters: position.accuracy ?? 0)
        let focus = LocationMapRegion.fitting([spot], margin: 2.4).map {
            LocationMapFocus(region: $0, token: Int((pin.latitude + pin.longitude) * 10_000), animated: false)
        }
        return ZStack {
            LocationMapCanvas(focus: focus, onViewport: { viewport = $0 })
            LocationKnownPinsLayer(viewport: viewport, pins: [pin])
        }
        .allowsHitTesting(false)
        .frame(height: height)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(LocationAskWording.theirPosition(name: ask.asker.name))
    }
}

/// La feuille posée sur toute l'app, présentée par le centre ; la fermer par le glisser n'envoie rien.
struct LocationAskOverlay: ViewModifier {
    @ObservedObject var center: LocationAskCenter

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { center.pending }, set: { if $0 == nil { center.dismiss() } })) { ask in
            LocationAskSheet(ask: ask, needsLocation: center.needsLocation,
                             answer: { await center.answer($0) }, close: { center.dismiss() })
        }
    }
}
