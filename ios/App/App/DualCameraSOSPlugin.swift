import AVFoundation
import Capacitor
import UIKit

@objc(DualCameraSOSPlugin)
public final class DualCameraSOSPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DualCameraSOSPlugin"
    public let jsName = "DualCameraSOS"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isSupported", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "refreshPreview", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSelfieVisible", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "mergeAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]

    private let sessionQueue = DispatchQueue(label: "com.redcarpet.sos.multicam.session")
    private let outputQueue = DispatchQueue(label: "com.redcarpet.sos.multicam.output")
    private var session: AVCaptureMultiCamSession?
    private var rearOutput: AVCaptureVideoDataOutput?
    private var frontOutput: AVCaptureVideoDataOutput?
    private var rearLayer: AVCaptureVideoPreviewLayer?
    private var frontLayer: AVCaptureVideoPreviewLayer?
    private var previewContainer: UIView?
    private weak var selfieContainer: UIView?
    private var writers: [ObjectIdentifier: ClipWriter] = [:]
    private var recording = false
    private var rearFrameSeen = false
    private var frontFrameSeen = false
    private var pendingStartCall: CAPPluginCall?
    private var startTimeout: DispatchWorkItem?
    private var previousWebViewOpaque = true
    private var previousWebViewBackground: UIColor?
    private var previousScrollBackground: UIColor?
    private var previousUnderPageBackground: UIColor?

    // Mux existing evidence without recapturing it or recompressing video.
    @objc func mergeAudio(_ call: CAPPluginCall) {
        guard let videoPath = call.getString("videoPath"),
              let audioPath = call.getString("audioPath") else {
            call.reject("Missing video/audio path")
            return
        }
        func localURL(_ path: String) -> URL {
            path.hasPrefix("file://") ? URL(string: path)! : URL(fileURLWithPath: path)
        }
        let videoURL = localURL(videoPath)
        let audioURL = localURL(audioPath)
        guard videoURL.isFileURL, audioURL.isFileURL else {
            call.reject("Only local evidence files are supported")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let video = AVURLAsset(url: videoURL)
                let audio = AVURLAsset(url: audioURL)
                let composition = AVMutableComposition()
                guard let sourceVideo = video.tracks(withMediaType: .video).first,
                      let sourceAudio = audio.tracks(withMediaType: .audio).first,
                      let videoTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid),
                      let audioTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
                    throw NSError(domain: "SOSMedia", code: 1, userInfo: [NSLocalizedDescriptionKey: "Missing recorded audio or video track"])
                }
                let duration = sourceVideo.timeRange.duration
                try videoTrack.insertTimeRange(sourceVideo.timeRange, of: sourceVideo, at: .zero)
                videoTrack.preferredTransform = sourceVideo.preferredTransform
                let offset = CMTime(seconds: max(0, call.getDouble("audioOffsetSeconds") ?? 0), preferredTimescale: 600)
                let audioDuration = CMTimeMinimum(sourceAudio.timeRange.duration, CMTimeSubtract(duration, offset))
                guard CMTimeCompare(audioDuration, .zero) > 0 else {
                    throw NSError(domain: "SOSMedia", code: 2, userInfo: [NSLocalizedDescriptionKey: "Audio does not overlap the video"])
                }
                try audioTrack.insertTimeRange(CMTimeRange(start: sourceAudio.timeRange.start, duration: audioDuration), of: sourceAudio, at: offset)
                guard let exporter = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough) else {
                    throw NSError(domain: "SOSMedia", code: 3)
                }
                let output = FileManager.default.temporaryDirectory.appendingPathComponent("sos_withaudio_\(UUID().uuidString).mp4")
                exporter.outputURL = output
                exporter.outputFileType = .mp4
                exporter.shouldOptimizeForNetworkUse = true
                let timeout = DispatchWorkItem { exporter.cancelExport() }
                DispatchQueue.global().asyncAfter(deadline: .now() + 20, execute: timeout)
                exporter.exportAsynchronously {
                    timeout.cancel()
                    if exporter.status == .completed {
                        call.resolve(["path": output.absoluteString])
                    } else {
                        try? FileManager.default.removeItem(at: output)
                        call.reject("Could not attach SOS audio", nil, exporter.error)
                    }
                }
            } catch { call.reject("Could not attach SOS audio", nil, error) }
        }
    }

    @objc func isSupported(_ call: CAPPluginCall) {
        call.resolve(["supported": AVCaptureMultiCamSession.isMultiCamSupported])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard AVCaptureMultiCamSession.isMultiCamSupported else {
            call.reject("MULTICAM_UNSUPPORTED")
            return
        }
        let selfieVisible = call.getBool("selfieVisible") ?? true
        sessionQueue.async { [weak self] in
            guard let self else { return }
            do {
                let configured = try self.configureSession()
                DispatchQueue.main.async {
                    self.installPreview(rearConnection: configured.rear, frontConnection: configured.front, selfieVisible: selfieVisible)
                    self.rearFrameSeen = false
                    self.frontFrameSeen = false
                    self.pendingStartCall = call
                    let timeout = DispatchWorkItem { [weak self] in
                        guard let self, let pending = self.pendingStartCall else { return }
                        self.pendingStartCall = nil
                        let failedSession = self.session
                        self.sessionQueue.async { failedSession?.stopRunning() }
                        self.previewContainer?.removeFromSuperview()
                        self.selfieContainer?.removeFromSuperview()
                        self.previewContainer = nil
                        self.selfieContainer = nil
                        self.restoreWebViewAppearance()
                        self.cleanup()
                        pending.reject("MULTICAM_NO_FRAMES")
                    }
                    self.startTimeout = timeout
                    DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: timeout)
                    self.sessionQueue.async { self.session?.startRunning() }
                }
            } catch {
                self.cleanup()
                call.reject("No se pudo iniciar la multicámara", nil, error)
            }
        }
    }

    @objc func startRecording(_ call: CAPPluginCall) {
        outputQueue.async { [weak self] in
            guard let self, self.session?.isRunning == true else {
                call.reject("MULTICAM_NOT_RUNNING")
                return
            }
            self.writers.removeAll()
            self.recording = true
            call.resolve()
        }
    }

    @objc func refreshPreview(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self,
                  let webView = self.bridge?.webView,
                  let parent = webView.superview,
                  let container = self.previewContainer,
                  let selfie = self.selfieContainer,
                  let rear = self.rearLayer,
                  let front = self.frontLayer else {
                call.resolve(["frontVisible": false])
                return
            }

            webView.isOpaque = false
            webView.backgroundColor = .clear
            webView.scrollView.backgroundColor = .clear
            webView.underPageBackgroundColor = .clear

            container.frame = parent.bounds
            rear.frame = container.bounds
            let insetWidth: CGFloat = min(112, parent.bounds.width * 0.29)
            let insetHeight = insetWidth * 1.38
            let insetY = min(parent.bounds.height - insetHeight - 120, parent.bounds.height * 0.58)
            selfie.frame = CGRect(x: parent.bounds.width - insetWidth - 16, y: insetY, width: insetWidth, height: insetHeight)
            front.frame = selfie.bounds
            parent.insertSubview(container, belowSubview: webView)
            parent.bringSubviewToFront(selfie)
            call.resolve(["frontVisible": true])
        }
    }

    @objc func setSelfieVisible(_ call: CAPPluginCall) {
        let visible = call.getBool("visible") ?? true
        DispatchQueue.main.async { [weak self] in
            self?.selfieContainer?.isHidden = !visible
            call.resolve()
        }
    }

    @objc func stopRecording(_ call: CAPPluginCall) {
        outputQueue.async { [weak self] in
            guard let self else { return }
            self.recording = false
            let current = Array(self.writers.values)
            self.writers.removeAll()
            guard !current.isEmpty else {
                call.resolve(["rearPath": NSNull(), "frontPath": NSNull()])
                return
            }
            let group = DispatchGroup()
            var paths: [String: String] = [:]
            let lock = NSLock()
            for writer in current {
                group.enter()
                writer.finish { url in
                    if let url {
                        lock.lock(); paths[writer.label] = url.absoluteString; lock.unlock()
                    }
                    group.leave()
                }
            }
            group.notify(queue: .main) {
                call.resolve([
                    "rearPath": paths["rear"] ?? NSNull(),
                    "frontPath": paths["front"] ?? NSNull()
                ])
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        sessionQueue.async { [weak self] in
            let preview = self?.previewContainer
            let selfie = self?.selfieContainer
            self?.session?.stopRunning()
            self?.cleanup()
            DispatchQueue.main.async {
                preview?.removeFromSuperview()
                selfie?.removeFromSuperview()
                self?.previewContainer = nil
                self?.restoreWebViewAppearance()
                call.resolve()
            }
        }
    }

    private func configureSession() throws -> (rear: AVCaptureConnection, front: AVCaptureConnection) {
        if let rearLayer, let frontLayer,
           let rear = rearLayer.connection, let front = frontLayer.connection {
            return (rear, front)
        }
        let multi = AVCaptureMultiCamSession()
        multi.beginConfiguration()
        defer { multi.commitConfiguration() }

        func addCamera(_ position: AVCaptureDevice.Position) throws -> (AVCaptureVideoDataOutput, AVCaptureConnection) {
            guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position) else {
                throw NSError(domain: "DualCameraSOS", code: 1, userInfo: [NSLocalizedDescriptionKey: "Camera unavailable"])
            }
            let input = try AVCaptureDeviceInput(device: device)
            // Multicamera can exceed the hardware budget at each camera's default
            // resolution. Pick a supported <=720p format before wiring the graph.
            if let format = device.formats
                .filter({ $0.isMultiCamSupported })
                .filter({
                    let d = CMVideoFormatDescriptionGetDimensions($0.formatDescription)
                    return d.width <= 1280 && d.height <= 1280
                })
                .max(by: {
                    let a = CMVideoFormatDescriptionGetDimensions($0.formatDescription)
                    let b = CMVideoFormatDescriptionGetDimensions($1.formatDescription)
                    return Int(a.width) * Int(a.height) < Int(b.width) * Int(b.height)
                }) {
                try device.lockForConfiguration()
                device.activeFormat = format
                device.activeVideoMinFrameDuration = CMTime(value: 1, timescale: 24)
                device.activeVideoMaxFrameDuration = CMTime(value: 1, timescale: 24)
                device.unlockForConfiguration()
            }
            guard multi.canAddInput(input) else { throw NSError(domain: "DualCameraSOS", code: 2) }
            multi.addInputWithNoConnections(input)

            let output = AVCaptureVideoDataOutput()
            output.alwaysDiscardsLateVideoFrames = true
            output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
            output.setSampleBufferDelegate(self, queue: outputQueue)
            guard multi.canAddOutput(output) else { throw NSError(domain: "DualCameraSOS", code: 3) }
            multi.addOutputWithNoConnections(output)

            guard let port = input.ports.first(where: { $0.mediaType == .video }) else { throw NSError(domain: "DualCameraSOS", code: 4) }
            let connection = AVCaptureConnection(inputPorts: [port], output: output)
            guard multi.canAddConnection(connection) else { throw NSError(domain: "DualCameraSOS", code: 5) }
            multi.addConnection(connection)
            if position == .front && connection.isVideoMirroringSupported {
                connection.automaticallyAdjustsVideoMirroring = false
                connection.isVideoMirrored = true
            }
            return (output, connection)
        }

        let rear = try addCamera(.back)
        let front = try addCamera(.front)
        rearOutput = rear.0
        frontOutput = front.0
        session = multi
        return (rear.1, front.1)
    }

    private func installPreview(rearConnection: AVCaptureConnection, frontConnection: AVCaptureConnection, selfieVisible: Bool) {
        guard let webView = bridge?.webView, let parent = webView.superview else { return }
        // CSS transparency is not enough: WKWebView has its own opaque backing
        // surface. Make that surface clear while the camera lives underneath.
        previousWebViewOpaque = webView.isOpaque
        previousWebViewBackground = webView.backgroundColor
        previousScrollBackground = webView.scrollView.backgroundColor
        previousUnderPageBackground = webView.underPageBackgroundColor
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.underPageBackgroundColor = .clear
        session?.beginConfiguration()
        defer { session?.commitConfiguration() }
        let container = UIView(frame: parent.bounds)
        container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        container.backgroundColor = .black
        parent.insertSubview(container, belowSubview: webView)

        let rear = AVCaptureVideoPreviewLayer(sessionWithNoConnection: session!)
        rear.videoGravity = .resizeAspectFill
        let rearPreviewConnection = AVCaptureConnection(inputPort: rearConnection.inputPorts[0], videoPreviewLayer: rear)
        if session!.canAddConnection(rearPreviewConnection) { session!.addConnection(rearPreviewConnection) }
        rear.frame = container.bounds
        container.layer.addSublayer(rear)

        // The rear preview stays under WKWebView. The selfie picture-in-picture
        // deliberately lives above it so WebKit can never occlude the native
        // preview or its red border during a route transition.
        let insetWidth: CGFloat = min(112, parent.bounds.width * 0.29)
        let insetHeight = insetWidth * 1.38
        let insetY = min(parent.bounds.height - insetHeight - 120, parent.bounds.height * 0.58)
        let inset = UIView(frame: CGRect(x: parent.bounds.width - insetWidth - 16, y: insetY, width: insetWidth, height: insetHeight))
        inset.autoresizingMask = [.flexibleLeftMargin, .flexibleTopMargin, .flexibleBottomMargin]
        inset.isUserInteractionEnabled = false
        inset.isHidden = !selfieVisible
        inset.backgroundColor = .black
        inset.layer.cornerRadius = 22
        inset.layer.borderWidth = 3
        inset.layer.borderColor = UIColor(red: 1, green: 0.19, blue: 0.19, alpha: 1).cgColor
        inset.layer.masksToBounds = true
        parent.insertSubview(inset, aboveSubview: webView)
        selfieContainer = inset
        let front = AVCaptureVideoPreviewLayer(sessionWithNoConnection: session!)
        front.videoGravity = .resizeAspectFill
        let frontPreviewConnection = AVCaptureConnection(inputPort: frontConnection.inputPorts[0], videoPreviewLayer: front)
        if session!.canAddConnection(frontPreviewConnection) { session!.addConnection(frontPreviewConnection) }
        frontPreviewConnection.automaticallyAdjustsVideoMirroring = false
        frontPreviewConnection.isVideoMirrored = true
        front.frame = inset.bounds
        inset.layer.addSublayer(front)

        previewContainer = container
        rearLayer = rear
        frontLayer = front
    }

    private func restoreWebViewAppearance() {
        guard let webView = bridge?.webView else { return }
        webView.isOpaque = previousWebViewOpaque
        // Never restore UIKit's default white backing surface. The app shell is
        // dark and a white WKWebView frame is especially visible when a camera
        // session is cancelled or stopped during a route transition.
        let appBackground = UIColor(red: 7.0 / 255.0, green: 7.0 / 255.0, blue: 7.0 / 255.0, alpha: 1)
        webView.backgroundColor = appBackground
        webView.scrollView.backgroundColor = appBackground
        webView.underPageBackgroundColor = appBackground
    }

    private func cleanup() {
        startTimeout?.cancel(); startTimeout = nil; pendingStartCall = nil
        session = nil; rearOutput = nil; frontOutput = nil
        rearLayer = nil; frontLayer = nil; selfieContainer = nil
        writers.removeAll(); recording = false
    }
}

extension DualCameraSOSPlugin: AVCaptureVideoDataOutputSampleBufferDelegate {
    public func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        if output === rearOutput { rearFrameSeen = true }
        if output === frontOutput { frontFrameSeen = true }
        if rearFrameSeen && frontFrameSeen, let call = pendingStartCall {
            pendingStartCall = nil
            startTimeout?.cancel()
            startTimeout = nil
            DispatchQueue.main.async { call.resolve(["supported": true]) }
        }
        guard recording else { return }
        let key = ObjectIdentifier(output)
        let label = output === rearOutput ? "rear" : "front"
        if writers[key] == nil { writers[key] = try? ClipWriter(label: label, firstBuffer: sampleBuffer) }
        writers[key]?.append(sampleBuffer)
    }
}

private final class ClipWriter {
    let label: String
    private let writer: AVAssetWriter
    private let input: AVAssetWriterInput
    private var started = false

    init(label: String, firstBuffer: CMSampleBuffer) throws {
        self.label = label
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("sos_\(label)_\(UUID().uuidString).mp4")
        writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        guard let format = CMSampleBufferGetFormatDescription(firstBuffer) else { throw NSError(domain: "DualCameraSOS", code: 10) }
        let size = CMVideoFormatDescriptionGetDimensions(format)
        input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: Int(size.width),
            AVVideoHeightKey: Int(size.height),
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 1_500_000]
        ])
        // The app records locked in portrait while camera sensor buffers arrive
        // landscape. Store the preferred transform so every standard player
        // presents both tracks upright.
        input.transform = CGAffineTransform(rotationAngle: label == "front" ? -.pi / 2 : .pi / 2)
        input.expectsMediaDataInRealTime = true
        guard writer.canAdd(input) else {
            throw NSError(
                domain: "DualCameraSOS",
                code: 11,
                userInfo: [NSLocalizedDescriptionKey: "No se pudo configurar el codificador de vídeo"]
            )
        }
        writer.add(input)
    }

    func append(_ buffer: CMSampleBuffer) {
        guard writer.status != .failed && writer.status != .cancelled else { return }
        if !started {
            guard writer.startWriting() else { return }
            writer.startSession(atSourceTime: CMSampleBufferGetPresentationTimeStamp(buffer))
            started = true
        }
        if input.isReadyForMoreMediaData { input.append(buffer) }
    }

    func finish(_ completion: @escaping (URL?) -> Void) {
        guard started else { completion(nil); return }
        input.markAsFinished()
        writer.finishWriting { [writer] in
            if writer.status != .completed {
                try? FileManager.default.removeItem(at: writer.outputURL)
            }
            completion(writer.status == .completed ? writer.outputURL : nil)
        }
    }
}
