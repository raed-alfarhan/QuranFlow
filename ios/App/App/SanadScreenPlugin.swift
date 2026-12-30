import Capacitor
import UIKit

/// Keeps the screen on while the app asks (src/services/device.ts). The idle timer is the system's own
/// way to do it: no permission, and it only counts while the app is on the screen.
@objc(SanadScreenPlugin)
public class SanadScreenPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SanadScreenPlugin"
    public let jsName = "SanadScreen"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "keepAwake", returnType: CAPPluginReturnPromise),
    ]

    @objc func keepAwake(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = on
            call.resolve()
        }
    }
}
