import Foundation
import AVFoundation
import Capacitor

// Puts the microphone back after the app has been in the background. iOS can hand the web view's microphone back
// dead after a trip away, most of all with Bluetooth headphones, and only disconnecting and reconnecting the headset
// revived it. reset() does on purpose what that reconnect does: it brings this app's audio session up for recording
// with Bluetooth headset mics allowed, asks for the headset's mic if one is connected (a route change, which makes the
// web view restart its capture), then lets the session go with notifyOthersOnDeactivation, which tells the web view's
// own audio session that an interruption it may still be waiting on is over. The page calls it before listening again.
@objc(MicPlugin)
public class MicPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MicPlugin"
    public let jsName = "HyperMic"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "reset", returnType: CAPPluginReturnPromise)
    ]

    @objc func reset(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let session = AVAudioSession.sharedInstance()
            var input = ""
            var problem = ""
            do {
                try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetooth, .defaultToSpeaker])
                try session.setActive(true)
                if let headset = session.availableInputs?.first(where: { $0.portType == .bluetoothHFP }) {
                    try session.setPreferredInput(headset)
                    input = headset.portName
                } else if let current = session.currentRoute.inputs.first {
                    input = current.portName
                }
                try session.setActive(false, options: .notifyOthersOnDeactivation)
            } catch {
                problem = error.localizedDescription
            }
            call.resolve(["input": input, "error": problem])
        }
    }
}
