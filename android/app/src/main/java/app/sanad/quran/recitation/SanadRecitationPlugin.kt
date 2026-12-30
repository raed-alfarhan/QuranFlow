package app.sanad.quran.recitation

import android.Manifest
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/**
 * On-device phoneme recognition for the recitation check (src/features/tasmee/engine/recognizer.ts).
 *
 * The acoustic engine is pluggable. The default build ships [UnavailableBackend]; building with
 * `-Psanad.tajweedformer=true` adds Quran Lab's TajweedFormer SDK (see app/build.gradle and
 * src/tajweedformer). Audio never leaves the device.
 */
@CapacitorPlugin(
    name = "SanadRecitation",
    permissions = [Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO])],
)
class SanadRecitationPlugin : Plugin() {
    private val backend: RecitationBackend by lazy { RecitationBackend.create(context) }

    @PluginMethod
    fun status(call: PluginCall) {
        call.resolve(backend.status())
    }

    @PluginMethod
    fun prepare(call: PluginCall) {
        backend.prepare(
            onProgress = { done, total -> notifyListeners("progress", JSObject().put("done", done).put("total", total)) },
            onDone = { error -> if (error == null) call.resolve() else call.reject(error.message, error.code) },
        )
    }

    @PluginMethod
    fun start(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "onMicrophonePermission")
            return
        }
        doStart(call)
    }

    @PermissionCallback
    private fun onMicrophonePermission(call: PluginCall) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) doStart(call)
        else call.reject("Microphone permission denied", "microphone_denied")
    }

    private fun doStart(call: PluginCall) {
        val opts = StartOptions(
            surah = call.getInt("surah") ?: return call.reject("surah required", "invalid_argument"),
            ayahFrom = call.getInt("ayahFrom") ?: 1,
            ayahTo = call.getInt("ayahTo") ?: 1,
            endOnSilenceMs = (call.getInt("endOnSilenceMs") ?: 4000).coerceIn(500, 60000),
        )
        backend.start(
            opts,
            onChunk = { decoded -> notifyListeners("chunk", decoded) },
            onEvent = { event -> notifyListeners("event", event) },
            onStarted = { error -> if (error == null) call.resolve() else call.reject(error.message, error.code) },
        )
    }

    @PluginMethod
    fun finish(call: PluginCall) {
        backend.finish { decoded, error -> if (error == null) call.resolve(decoded) else call.reject(error.message, error.code) }
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        backend.cancel()
        call.resolve()
    }

    override fun handleOnDestroy() {
        backend.cancel()
        super.handleOnDestroy()
    }
}

data class StartOptions(val surah: Int, val ayahFrom: Int, val ayahTo: Int, val endOnSilenceMs: Int)

data class BackendError(val code: String, override val message: String) : Exception(message)

/**
 * Contract between the plugin and an acoustic engine. All JSObjects follow the shapes in
 * recognizer.ts: chunk/finish → RawDecoded {tokens, words, isFinal} (cumulative, not deltas);
 * event → EngineEvent; status → EngineStatus.
 */
interface RecitationBackend {
    fun status(): JSObject
    fun prepare(onProgress: (Long, Long) -> Unit, onDone: (BackendError?) -> Unit)
    fun start(opts: StartOptions, onChunk: (JSObject) -> Unit, onEvent: (JSObject) -> Unit, onStarted: (BackendError?) -> Unit)
    fun finish(onDone: (JSObject?, BackendError?) -> Unit)
    fun cancel()

    companion object {
        /** Uses the TajweedFormer backend when it is compiled in, otherwise [UnavailableBackend]. */
        fun create(context: android.content.Context): RecitationBackend = try {
            Class.forName("app.sanad.quran.recitation.TajweedFormerBackend")
                .getConstructor(android.content.Context::class.java)
                .newInstance(context) as RecitationBackend
        } catch (_: ClassNotFoundException) {
            UnavailableBackend()
        }
    }
}

class UnavailableBackend : RecitationBackend {
    private val notInstalled = BackendError("not_installed", "The on-device phoneme model is not included in this build")
    override fun status(): JSObject = JSObject().put("state", "unavailable").put("reason", "not_installed")
    override fun prepare(onProgress: (Long, Long) -> Unit, onDone: (BackendError?) -> Unit) = onDone(notInstalled)
    override fun start(opts: StartOptions, onChunk: (JSObject) -> Unit, onEvent: (JSObject) -> Unit, onStarted: (BackendError?) -> Unit) = onStarted(notInstalled)
    override fun finish(onDone: (JSObject?, BackendError?) -> Unit) = onDone(null, notInstalled)
    override fun cancel() {}
}
