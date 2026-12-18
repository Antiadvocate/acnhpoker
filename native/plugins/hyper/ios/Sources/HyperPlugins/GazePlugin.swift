import Foundation
import AVFoundation
import ARKit
import Capacitor

// Where the eyes are while a mantra picture holds, from the Face ID (TrueDepth) camera. It works in a dim room because
// that camera lights the face with infrared. About ten times a second it sends the page a "gaze" event:
//   face: a face is being tracked
//   blink: [left, right] eyelid closure, 0 open to 1 shut (ARKit blend shapes)
//   hit: [x, y] in metres, where the line of sight crosses the plane of the screen, with the front camera at 0,0, in the
//        phone's own upright frame (x across the screen, y along it; the screen lies below the camera, at negative y);
//        empty when the eyes point away from that plane
//   dist: metres from the eyes to that plane
// Nothing is recorded or kept here: no images, only these numbers, and only while the page has asked for them.
@objc(GazePlugin)
public class GazePlugin: CAPPlugin, CAPBridgedPlugin, ARSessionDelegate {
    public let identifier = "GazePlugin"
    public let jsName = "Gaze"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]
    private var session: ARSession?
    private var lastSent: TimeInterval = 0
    private let queue = DispatchQueue(label: "app.hyper.gaze")

    private static func camera() -> String {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return "granted"
        case .denied, .restricted: return "denied"
        default: return "prompt"
        }
    }

    @objc func available(_ call: CAPPluginCall) {
        call.resolve(["available": ARFaceTrackingConfiguration.isSupported, "camera": GazePlugin.camera()])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard ARFaceTrackingConfiguration.isSupported else {
            call.resolve(["ok": false, "reason": "unsupported"])
            return
        }
        let go = {
            DispatchQueue.main.async {
                self.run()
                call.resolve(["ok": true])
            }
        }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            go()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { granted in
                if granted { go() } else { call.resolve(["ok": false, "reason": "denied"]) }
            }
        default:
            call.resolve(["ok": false, "reason": "denied"])
        }
    }

    private func run() {
        let config = ARFaceTrackingConfiguration()
        config.isLightEstimationEnabled = false
        config.maximumNumberOfTrackedFaces = 1
        // The slowest frame rate the camera offers: ten readings a second are plenty, and it keeps the phone cool.
        if let slow = ARFaceTrackingConfiguration.supportedVideoFormats.min(by: { $0.framesPerSecond < $1.framesPerSecond }) {
            config.videoFormat = slow
        }
        let s = session ?? ARSession()
        s.delegateQueue = queue
        s.delegate = self
        session = s
        queue.async { self.lastSent = 0 }
        s.run(config, options: [.resetTracking, .removeExistingAnchors])
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.session?.pause()
            call.resolve()
        }
    }

    public func session(_ session: ARSession, didUpdate frame: ARFrame) {
        let now = frame.timestamp
        if now - lastSent < 0.1 { return }
        lastSent = now
        var out: [String: Any] = ["face": false]
        if let face = frame.anchors.compactMap({ $0 as? ARFaceAnchor }).first, face.isTracked {
            let left = face.blendShapes[.eyeBlinkLeft]?.doubleValue ?? 0
            let right = face.blendShapes[.eyeBlinkRight]?.doubleValue ?? 0
            // Face space to the camera's space, upright for the phone (y toward its top, the camera looking along -z).
            let toView = frame.camera.viewMatrix(for: .portrait) * face.transform
            let eyes = (face.leftEyeTransform.columns.3 + face.rightEyeTransform.columns.3) * 0.5
            let from = toView * eyes
            let to = toView * SIMD4<Float>(face.lookAtPoint, 1)
            let dir = to - from
            var hit: [Double] = []
            if dir.z > 1e-5 {
                let k = -from.z / dir.z
                let x = from.x + k * dir.x, y = from.y + k * dir.y
                if k > 0 && x.isFinite && y.isFinite { hit = [Double(x), Double(y)] }
            }
            out = ["face": true, "blink": [left, right], "hit": hit, "dist": Double(-from.z)]
        }
        out["timeMs"] = now * 1000
        notifyListeners("gaze", data: out)
    }

    public func session(_ session: ARSession, didFailWithError error: Error) {
        notifyListeners("gaze", data: ["face": false, "error": error.localizedDescription])
    }
}
