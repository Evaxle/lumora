import CoreLocation
import Foundation
import Photos

enum MediaSaver {
    static let albumName = "Lumora"
    private static let queue = DispatchQueue(label: "lumora.saver")
    private static var cachedAlbumID: String?

    static func requestAuthorization(_ completion: @escaping (Bool) -> Void) {
        let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        switch status {
        case .authorized, .limited:
            completion(true)
        case .notDetermined:
            PHPhotoLibrary.requestAuthorization(for: .readWrite) { newStatus in
                completion(newStatus == .authorized || newStatus == .limited)
            }
        default:
            let addStatus = PHPhotoLibrary.authorizationStatus(for: .addOnly)
            if addStatus == .notDetermined {
                PHPhotoLibrary.requestAuthorization(for: .addOnly) { newStatus in
                    completion(newStatus == .authorized || newStatus == .limited)
                }
            } else {
                completion(addStatus == .authorized || addStatus == .limited)
            }
        }
    }

    static var canReadLibrary: Bool {
        let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        return status == .authorized || status == .limited
    }

    private static func existingAlbum() -> PHAssetCollection? {
        guard canReadLibrary else { return nil }
        if let id = cachedAlbumID {
            let result = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [id], options: nil)
            if let album = result.firstObject {
                return album
            }
        }
        let options = PHFetchOptions()
        options.predicate = NSPredicate(format: "title = %@", albumName)
        let result = PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: options)
        if let album = result.firstObject {
            cachedAlbumID = album.localIdentifier
            return album
        }
        return nil
    }

    static func album() -> PHAssetCollection? {
        existingAlbum()
    }

    static func savePhoto(data: Data, uti: String?, rawData: Data? = nil, livePhotoURL: URL? = nil, location: CLLocation?, useAlbum: Bool, completion: @escaping (Bool, Error?) -> Void) {
        queue.async {
            requestAuthorization { granted in
                guard granted else {
                    completion(false, nil)
                    return
                }
                let album = useAlbum ? existingAlbum() : nil
                let addToAlbum = useAlbum && canReadLibrary
                var createdAlbumPlaceholder: PHObjectPlaceholder?
                let semaphore = DispatchSemaphore(value: 0)
                PHPhotoLibrary.shared().performChanges({
                    let request = PHAssetCreationRequest.forAsset()
                    let options = PHAssetResourceCreationOptions()
                    if let uti {
                        options.uniformTypeIdentifier = uti
                    }
                    request.addResource(with: .photo, data: data, options: options)
                    if let rawData {
                        let rawOptions = PHAssetResourceCreationOptions()
                        rawOptions.uniformTypeIdentifier = "com.adobe.raw-image"
                        request.addResource(with: .alternatePhoto, data: rawData, options: rawOptions)
                    }
                    if let livePhotoURL {
                        let liveOptions = PHAssetResourceCreationOptions()
                        liveOptions.shouldMoveFile = true
                        request.addResource(with: .pairedVideo, fileURL: livePhotoURL, options: liveOptions)
                    }
                    request.location = location
                    request.creationDate = Date()
                    if addToAlbum, let placeholder = request.placeholderForCreatedAsset {
                        if let album, let change = PHAssetCollectionChangeRequest(for: album) {
                            change.addAssets([placeholder] as NSArray)
                        } else {
                            let creation = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: albumName)
                            creation.addAssets([placeholder] as NSArray)
                            createdAlbumPlaceholder = creation.placeholderForCreatedAssetCollection
                        }
                    }
                }, completionHandler: { success, error in
                    if let created = createdAlbumPlaceholder {
                        cachedAlbumID = created.localIdentifier
                    }
                    completion(success, error)
                    semaphore.signal()
                })
                semaphore.wait()
            }
        }
    }

    static func saveVideo(url: URL, location: CLLocation?, useAlbum: Bool, completion: @escaping (Bool, Error?) -> Void) {
        queue.async {
            requestAuthorization { granted in
                guard granted else {
                    completion(false, nil)
                    return
                }
                let album = useAlbum ? existingAlbum() : nil
                let addToAlbum = useAlbum && canReadLibrary
                var createdAlbumPlaceholder: PHObjectPlaceholder?
                let semaphore = DispatchSemaphore(value: 0)
                PHPhotoLibrary.shared().performChanges({
                    let request = PHAssetCreationRequest.forAsset()
                    let options = PHAssetResourceCreationOptions()
                    options.shouldMoveFile = false
                    request.addResource(with: .video, fileURL: url, options: options)
                    request.location = location
                    request.creationDate = Date()
                    if addToAlbum, let placeholder = request.placeholderForCreatedAsset {
                        if let album, let change = PHAssetCollectionChangeRequest(for: album) {
                            change.addAssets([placeholder] as NSArray)
                        } else {
                            let creation = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: albumName)
                            creation.addAssets([placeholder] as NSArray)
                            createdAlbumPlaceholder = creation.placeholderForCreatedAssetCollection
                        }
                    }
                }, completionHandler: { success, error in
                    if let created = createdAlbumPlaceholder {
                        cachedAlbumID = created.localIdentifier
                    }
                    completion(success, error)
                    semaphore.signal()
                })
                semaphore.wait()
            }
        }
    }
}
