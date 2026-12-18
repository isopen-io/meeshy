import SwiftUI

struct OverlayHost: ViewModifier {
    let crashReports: [CrashDiagnostic]
    @Binding var isCrashSheetPresented: Bool

    func body(content: Content) -> some View {
        content
            .feedbackToastOverlay()
            .ageGateOverlay()
            .modifier(TalkieOverlay(center: .shared))
            .modifier(TogetherOverlay(center: .shared))
            .bringRingOverlay()
            .modifier(OwnFallBannerOverlay.live)
            .modifier(BatteryAskOverlay(center: .live))
            .modifier(LocationAskOverlay(center: .live))
            .onAppear {
                ListeningCenter.start()
                ListeningBroadcaster.start()
                BatteryCenter.start()
                PhoneReachabilityCenter.start()
                InactivityCheckCenter.start()
                PhoneCallCenter.start()
                LocalTimeCenter.start()
                SleepCenter.start()
                MotionCenter.start()
                BloodDistanceCenter.start()
                FallDetectionCenter.start()
                UnwellCenter.start()
                DailyActivityCenter.start()
                CallAvailabilityCenter.start()
            }
            .sheet(isPresented: $isCrashSheetPresented) {
                CrashReportSheet(reports: crashReports)
            }
    }
}
