import Photos
import SwiftUI
import UIKit

final class GalleryModel: NSObject, ObservableObject, PHPhotoLibraryChangeObserver {
    @Published var assets: [PHAsset] = []
    @Published var authorized = false
    @Published var onlyLumora = true
    let imageManager = PHCachingImageManager()
    private var fetchResult: PHFetchResult<PHAsset>?
    private var registered = false

    func start() {
        MediaSaver.requestAuthorization { _ in
            DispatchQueue.main.async {
                self.authorized = MediaSaver.canReadLibrary
                if self.authorized {
                    if !self.registered {
                        PHPhotoLibrary.shared().register(self)
                        self.registered = true
                    }
                    self.reload()
                }
            }
        }
    }

    func reload() {
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        let result: PHFetchResult<PHAsset>
        if onlyLumora, let album = MediaSaver.album() {
            result = PHAsset.fetchAssets(in: album, options: options)
        } else if onlyLumora {
            assets = []
            fetchResult = nil
            return
        } else {
            options.fetchLimit = 600
            result = PHAsset.fetchAssets(with: options)
        }
        fetchResult = result
        var list: [PHAsset] = []
        list.reserveCapacity(result.count)
        result.enumerateObjects { asset, _, _ in
            list.append(asset)
        }
        assets = list
    }

    func photoLibraryDidChange(_ changeInstance: PHChange) {
        DispatchQueue.main.async {
            self.reload()
        }
    }

    func delete(_ asset: PHAsset, completion: @escaping (Bool) -> Void) {
        PHPhotoLibrary.shared().performChanges({
            PHAssetChangeRequest.deleteAssets([asset] as NSArray)
        }, completionHandler: { success, _ in
            DispatchQueue.main.async {
                completion(success)
            }
        })
    }
}

struct AssetThumbnail: View {
    let asset: PHAsset
    let manager: PHCachingImageManager
    let side: CGFloat
    @State var image: UIImage? = nil
    @State var requestID: PHImageRequestID? = nil

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Rectangle()
                .fill(Color.white.opacity(0.06))
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
            }
            if asset.mediaType == .video {
                Text(Fmt.duration(asset.duration))
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(.white)
                    .padding(4)
                    .shadow(radius: 2)
            }
            if asset.mediaSubtypes.contains(.photoLive) {
                Image(systemName: "livephoto")
                    .font(.system(size: 10))
                    .foregroundStyle(.white)
                    .padding(4)
            }
        }
        .frame(width: side, height: side)
        .clipped()
        .onAppear {
            let options = PHImageRequestOptions()
            options.deliveryMode = .opportunistic
            options.isNetworkAccessAllowed = true
            let scale = UIScreen.main.scale
            requestID = manager.requestImage(for: asset, targetSize: CGSize(width: side * scale, height: side * scale), contentMode: .aspectFill, options: options) { result, _ in
                if let result {
                    image = result
                }
            }
        }
        .onDisappear {
            if let requestID {
                manager.cancelImageRequest(requestID)
            }
        }
    }
}

struct GalleryView: View {
    @EnvironmentObject var settings: SettingsStore
    @StateObject var model = GalleryModel()
    @State var selected: PHAsset? = nil

    let columns = [GridItem(.flexible(), spacing: 2), GridItem(.flexible(), spacing: 2), GridItem(.flexible(), spacing: 2), GridItem(.flexible(), spacing: 2)]

    var body: some View {
        NavigationStack {
            Group {
                if !model.authorized {
                    VStack(spacing: 14) {
                        Image(systemName: "photo.on.rectangle.angled")
                            .font(.system(size: 44))
                            .foregroundStyle(.white.opacity(0.6))
                        Text("Allow photo library access to browse, upscale and edit your captures.")
                            .multilineTextAlignment(.center)
                            .foregroundStyle(.white.opacity(0.8))
                        Button("Open Settings") {
                            if let url = URL(string: UIApplication.openSettingsURLString) {
                                UIApplication.shared.open(url)
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Palette.accent)
                    }
                    .padding(30)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if model.assets.isEmpty {
                    VStack(spacing: 10) {
                        Image(systemName: "camera.aperture")
                            .font(.system(size: 44))
                            .foregroundStyle(.white.opacity(0.5))
                        Text(model.onlyLumora ? "Nothing captured with Lumora yet." : "Your library is empty.")
                            .foregroundStyle(.white.opacity(0.7))
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    GeometryReader { geo in
                        let side = (geo.size.width - 6) / 4
                        ScrollView {
                            LazyVGrid(columns: columns, spacing: 2) {
                                ForEach(model.assets, id: \.localIdentifier) { asset in
                                    Button {
                                        selected = asset
                                    } label: {
                                        AssetThumbnail(asset: asset, manager: model.imageManager, side: side)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }
            }
            .background(Color.black)
            .navigationTitle(model.onlyLumora ? "Lumora Album" : "All Photos")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Picker("Source", selection: $model.onlyLumora) {
                        Text("Lumora").tag(true)
                        Text("All").tag(false)
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 180)
                }
            }
            .onChange(of: model.onlyLumora) { _, _ in
                model.reload()
            }
            .onAppear {
                model.start()
            }
            .fullScreenCover(item: Binding(get: { selected.map { IdentifiedAsset(asset: $0) } }, set: { selected = $0?.asset })) { item in
                AssetDetailView(asset: item.asset, onDelete: {
                    model.delete(item.asset) { _ in
                        selected = nil
                    }
                })
                .environmentObject(settings)
            }
        }
        .preferredColorScheme(.dark)
    }
}

struct IdentifiedAsset: Identifiable {
    let asset: PHAsset
    var id: String { asset.localIdentifier }
}
