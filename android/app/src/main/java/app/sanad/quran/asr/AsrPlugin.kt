package app.sanad.quran.asr

import android.util.Base64
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors

/**
 * The recitation check's speech recogniser, run natively (src/features/tasmee/engine/asrNative.ts).
 * Calls run one at a time on a background thread, so the UI never waits on them.
 */
@CapacitorPlugin(name = "SanadAsr")
class AsrPlugin : Plugin() {
    private val worker = Executors.newSingleThreadExecutor()
    private var engine: AsrEngine? = null

    /** cores for the model: the big ones on a typical phone (at most 4) */
    private fun threads(): Int = Runtime.getRuntime().availableProcessors().let { if (it >= 8) 4 else maxOf(1, it / 2) }

    @PluginMethod
    fun load(call: PluginCall) {
        // paths inside the app's files folder (Capacitor Filesystem Directory.Data), where the app wrote them
        val enc = call.getString("encoder")?.let { File(context.filesDir, it).path }
        val dec = call.getString("decoder")?.let { File(context.filesDir, it).path }
        if (enc == null || dec == null || !File(enc).isFile || !File(dec).isFile) return call.reject("model files missing", "missing")
        val vocab = call.getArray("vocab")?.toList<Any>()?.map { (it as Number).toInt() }?.toIntArray() ?: return call.reject("vocab required")
        val starts = call.getArray("wordStarts")?.toList<Any>()?.map { (it as Number).toInt() }?.toSet() ?: emptySet()
        val prompt = call.getArray("prompt")?.toList<Any>()?.map { (it as Number).toInt() }?.toIntArray() ?: return call.reject("prompt required")
        val suppress = call.getArray("suppressFirst")?.toList<Any>()?.map { (it as Number).toInt() }?.toSet() ?: emptySet()
        val eos = call.getInt("eos") ?: return call.reject("eos required")
        worker.execute {
            try {
                engine?.close()
                engine = AsrEngine(enc, dec, vocab, starts, eos, prompt, suppress, threads())
                call.resolve(JSObject().put("threads", engine!!.threads))
            } catch (e: Throwable) {
                engine = null
                call.reject(e.message ?: e.toString(), "load_failed")
            }
        }
    }

    /** features: base64 of float32 little-endian log-mel [80, frames] */
    @PluginMethod
    fun decode(call: PluginCall) {
        val b64 = call.getString("features") ?: return call.reject("features required")
        val frames = call.getInt("frames") ?: return call.reject("frames required")
        val secs = call.getDouble("secs") ?: return call.reject("secs required")
        val draft = call.getArray("draft")?.toList<Any>()?.map { (it as Number).toInt() }?.toIntArray() ?: IntArray(0)
        worker.execute {
            val e = engine ?: return@execute call.reject("not loaded", "not_loaded")
            try {
                val bytes = Base64.decode(b64, Base64.DEFAULT)
                val fb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer()
                val features = FloatArray(fb.remaining()).also { fb.get(it) }
                val t = System.nanoTime()
                val r = e.decode(features, frames, secs, draft)
                val out = JSObject()
                out.put("tokens", JSArray(r.steps.map { it.token }))
                out.put("p", JSArray(r.steps.map { it.p.toDouble() }))
                out.put("alt", JSArray(r.steps.map { it.alt }))
                out.put("ms", (System.nanoTime() - t) / 1_000_000)
                out.put("encoderMs", r.encoderMs)
                out.put("decoderMs", r.decoderMs)
                out.put("threads", e.threads)
                call.resolve(out)
            } catch (err: Throwable) {
                call.reject(err.message ?: err.toString(), "decode_failed")
            }
        }
    }

    @PluginMethod
    fun unload(call: PluginCall) {
        worker.execute {
            engine?.close()
            engine = null
            call.resolve()
        }
    }

    override fun handleOnDestroy() {
        worker.execute { engine?.close(); engine = null }
        worker.shutdown()
        super.handleOnDestroy()
    }
}
