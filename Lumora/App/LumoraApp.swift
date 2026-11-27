import SwiftUI
import UIKit

final class AppModel: ObservableObject {
    let settings: SettingsStore
    let compose: ComposeController
    let motion: MotionMonitor
    let engine: CameraEngine

    init() {
        let settings = SettingsStore()
        let compose = ComposeController()
        let motion = MotionMonitor()
        self.settings = settings
        self.compose = compose
        self.motion = motion
        self.engine = CameraEngine(settings: settings, compose: compose, motion: motion)
    }
}

@main
struct LumoraApp: App {
    @StateObject var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model.settings)
                .environmentObject(model.compose)
                .environmentObject(model.motion)
                .environmentObject(model.engine)
                .preferredColorScheme(.dark)
                .statusBarHidden(true)
        }
    }
}

enum RootTab {
    case camera
    case gallery
    case mine
}

struct RootView: View {
    @EnvironmentObject var engine: CameraEngine
    @EnvironmentObject var settings: SettingsStore
    @Environment(\.scenePhase) var scenePhase
    @State var tab: RootTab = .camera
    @State var started = false

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                switch tab {
                case .camera:
                    cameraContent
                case .gallery:
                    GalleryView()
                case .mine:
                    MineView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            bottomBar
        }
        .background(Color.black.ignoresSafeArea())
        .onAppear {
            if !started {
                started = true
                engine.start()
            }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                if tab == .camera {
                    engine.resume()
                }
            case .background:
                engine.stop()
            default:
                break
            }
        }
        .onChange(of: tab) { _, newTab in
            if newTab == .camera {
                engine.resume()
            } else if !engine.isRecording {
                engine.stop()
            }
        }
    }

    @ViewBuilder
    var cameraContent: some View {
        switch engine.authorization {
        case .denied:
            VStack(spacing: 16) {
                Image(systemName: "camera.fill")
                    .font(.system(size: 48))
                    .foregroundStyle(.white.opacity(0.6))
                Text("Lumora needs camera access")
                    .font(.system(size: 20, weight: .semibold))
                Text("Turn on Camera (and Microphone for video) for Lumora in Settings.")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.white.opacity(0.7))
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                }
                .buttonStyle(.borderedProminent)
                .tint(Palette.accent)
            }
            .padding(32)
            .foregroundStyle(.white)
        case .unknown, .authorized:
            CameraScreen()
        }
    }

    var bottomBar: some View {
        HStack(spacing: 0) {
            tabButton(title: "Camera", active: tab == .camera) {
                tab = .camera
            }
            Button {
                tab = .gallery
                Haptics.click()
            } label: {
                ZStack {
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(Color.white.opacity(0.12))
                    if let thumbnail = engine.lastThumbnail {
                        Image(uiImage: thumbnail)
                            .resizable()
                            .scaledToFill()
                    } else {
                        Image(systemName: "photo.on.rectangle")
                            .foregroundStyle(.white.opacity(0.7))
                    }
                }
                .frame(width: 36, height: 36)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(tab == .gallery ? Palette.accent : Color.white.opacity(0.3), lineWidth: tab == .gallery ? 2 : 1))
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.plain)
            tabButton(title: "Mine", active: tab == .mine) {
                tab = .mine
            }
        }
        .padding(5)
        .background(Capsule().fill(Color.white.opacity(0.08)))
        .padding(.horizontal, 60)
        .padding(.top, 6)
        .padding(.bottom, 4)
        .background(Color.black)
    }

    func tabButton(title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button {
            action()
            Haptics.click()
        } label: {
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(active ? Color.white : Color.white.opacity(0.6))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 9)
                .background(Capsule().fill(active ? Color.white.opacity(0.16) : Color.clear))
        }
        .buttonStyle(.plain)
    }
}
