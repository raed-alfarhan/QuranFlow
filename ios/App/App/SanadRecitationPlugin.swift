import AVFoundation
import Capacitor
import Foundation

/// On-device phoneme recognition for the recitation check (src/features/tasmee/engine/recognizer.ts).
///
/// With the Quran Lab TajweedFormer Swift package added to the Xcode project
/// (https://github.com/Quran-Lab/tajweedformer-apple, product "TajweedFormer", NPL-1.3) and a key in
/// Info.plist (`TajweedFormerKey`, issued per bundle id at https://sdk.quranlab.ai), the TajweedFormer
/// backend is compiled in. Without it the plugin reports `unavailable` and the app uses its
/// built-in word-level engine. Audio never leaves the device.
@objc(SanadRecitationPlugin)
public class SanadRecitationPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SanadRecitationPlugin"
    public let jsName = "SanadRecitation"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "prepare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
    ]

    #if canImport(TajweedFormer)
    private lazy var backend = TajweedFormerBackend(key: Bundle.main.object(forInfoDictionaryKey: "TajweedFormerKey") as? String ?? "")
    #endif

    @objc func status(_ call: CAPPluginCall) {
        #if canImport(TajweedFormer)
        call.resolve(backend.status())
        #else
        call.resolve(["state": "unavailable", "reason": "not_installed"])
        #endif
    }

    @objc func prepare(_ call: CAPPluginCall) {
        #if canImport(TajweedFormer)
        Task {
            do {
                try await backend.prepare { done, total in self.notifyListeners("progress", data: ["done": done, "total": total]) }
                call.resolve()
            } catch { call.reject(error.localizedDescription, Self.code(error)) }
        }
        #else
        call.reject("The on-device phoneme model is not included in this build", "not_installed")
        #endif
    }

    @objc func start(_ call: CAPPluginCall) {
        AVAudioApplication.requestRecordPermission { granted in
            guard granted else { return call.reject("Microphone permission denied", "microphone_denied") }
            #if canImport(TajweedFormer)
            guard let surah = call.getInt("surah") else { return call.reject("surah required", "invalid_argument") }
            let endOnSilence = min(60000, max(500, call.getInt("endOnSilenceMs") ?? 4000))
            Task {
                do {
                    try await self.backend.start(
                        surah: surah, ayahFrom: call.getInt("ayahFrom") ?? 1, ayahTo: call.getInt("ayahTo") ?? 1, endOnSilenceMs: endOnSilence,
                        onChunk: { self.notifyListeners("chunk", data: $0) },
                        onEvent: { self.notifyListeners("event", data: $0) })
                    call.resolve()
                } catch { call.reject(error.localizedDescription, Self.code(error)) }
            }
            #else
            call.reject("The on-device phoneme model is not included in this build", "not_installed")
            #endif
        }
    }

    @objc func finish(_ call: CAPPluginCall) {
        #if canImport(TajweedFormer)
        Task {
            do { call.resolve(try await backend.finish()) } catch { call.reject(error.localizedDescription, Self.code(error)) }
        }
        #else
        call.resolve(["tokens": [], "words": [], "isFinal": true])
        #endif
    }

    @objc func cancel(_ call: CAPPluginCall) {
        #if canImport(TajweedFormer)
        Task { await backend.cancel(); call.resolve() }
        #else
        call.resolve()
        #endif
    }

    private static func code(_ error: Error) -> String {
        #if canImport(TajweedFormer)
        if let e = error as? TajweedFormerBackend.Failure { return e.code }
        #endif
        return "error"
    }
}
