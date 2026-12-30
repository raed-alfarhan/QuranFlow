package app.sanad.quran.recitation

import ai.quranlab.tajweedformer.TajweedClient
import ai.quranlab.tajweedformer.TajweedError
import ai.quranlab.tajweedformer.TajweedEvent
import ai.quranlab.tajweedformer.TajweedSession
import ai.quranlab.tajweedformer.TajweedSessionOptions
import android.content.Context
import app.sanad.quran.BuildConfig
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Quran Lab TajweedFormer backend (ai.quranlab:tajweedformer, NPL-1.3).
 * Compiled only with `-Psanad.tajweedformer=true`; the key comes from the Gradle property
 * `sanad.tajweedformerKey` (issued per package id at https://sdk.quranlab.ai).
 *
 * Written against the SDK's published API (README / AGENTS.md of 4.1.x). Field names marked
 * VERIFY were not stated verbatim for Kotlin and follow the Swift API.
 */
class TajweedFormerBackend(private val context: Context) : RecitationBackend {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val client: TajweedClient? by lazy {
        if (BuildConfig.TAJWEEDFORMER_KEY.isBlank()) null else TajweedClient(context, BuildConfig.TAJWEEDFORMER_KEY)
    }
    @Volatile private var ready = false
    @Volatile private var session: TajweedSession? = null
    private var collectors: List<Job> = emptyList()
    /** Last cumulative decode, so finish() can return it even if the SDK's final chunk was dropped. */
    @Volatile private var last: JSObject = emptyDecoded()

    override fun status(): JSObject {
        if (client == null) return JSObject().put("state", "unavailable").put("reason", "no_key")
        return JSObject()
            .put("state", if (ready) "ready" else "needs_download")
            .put("modelMb", 57)
            .put("sdkVersion", BuildConfig.TAJWEEDFORMER_VERSION)
    }

    override fun prepare(onProgress: (Long, Long) -> Unit, onDone: (BackendError?) -> Unit) {
        val c = client ?: return onDone(BackendError("no_key", "No TajweedFormer key in this build"))
        scope.launch {
            try {
                c.prefetch { done: Long, total: Long -> onProgress(done, total) }
                c.model()
                ready = true
                onDone(null)
            } catch (e: TajweedError) {
                onDone(BackendError(e.code, e.message ?: e.code))
            }
        }
    }

    override fun start(opts: StartOptions, onChunk: (JSObject) -> Unit, onEvent: (JSObject) -> Unit, onStarted: (BackendError?) -> Unit) {
        val c = client ?: return onStarted(BackendError("no_key", "No TajweedFormer key in this build"))
        cancel()
        last = emptyDecoded()
        scope.launch {
            try {
                val model = c.model()
                ready = true
                val s = model.listen(TajweedSessionOptions(endOnSilenceMs = opts.endOnSilenceMs))
                session = s
                collectors = listOf(
                    launch { s.chunks.collect { chunk -> last = decodedToJs(chunk.decoded); onChunk(last) } },
                    launch { s.events.collect { ev -> eventToJs(ev)?.let(onEvent) } },
                )
                onStarted(null)
            } catch (e: TajweedError) {
                onStarted(BackendError(e.code, e.message ?: e.code))
            }
        }
    }

    override fun finish(onDone: (JSObject?, BackendError?) -> Unit) {
        val s = session ?: return onDone(last.put("isFinal", true), null)
        scope.launch {
            try {
                s.finish()
                collectors.forEach { it.join() }
                onDone(last.put("isFinal", true), null)
            } catch (e: TajweedError) {
                onDone(null, BackendError(e.code, e.message ?: e.code))
            } finally {
                session = null
            }
        }
    }

    override fun cancel() {
        val s = session ?: return
        session = null
        collectors.forEach { it.cancel() }
        scope.launch { runCatching { s.cancel() } }
    }

    private fun emptyDecoded() = JSObject().put("tokens", JSArray()).put("words", JSArray()).put("isFinal", false)

    private fun decodedToJs(d: ai.quranlab.tajweedformer.TajweedDecoded): JSObject {
        val tokens = JSArray()
        d.tokens.forEach { t ->
            tokens.put(
                JSObject().put("id", t.id).put("name", t.name).put("firstMs", t.firstMs).put("lastMs", t.lastMs)
                    .put("confidence", t.confidence ?: org.json.JSONObject.NULL),
            )
        }
        val words = JSArray()
        d.words.forEachIndexed { i, w -> words.put(JSObject().put("index", i).put("tokens", JSArray(w.tokens))) } // VERIFY: TajweedWord.tokens
        return JSObject().put("tokens", tokens).put("words", words).put("isFinal", d.isFinal)
    }

    private fun eventToJs(e: TajweedEvent): JSObject? = when (e) {
        is TajweedEvent.SpeechStarted -> JSObject().put("type", "speechStarted")
        is TajweedEvent.SpeechEnded -> JSObject().put("type", "speechEnded")
        is TajweedEvent.Interrupted -> JSObject().put("type", "interrupted")
        is TajweedEvent.Resumed -> JSObject().put("type", "resumed")
        is TajweedEvent.Ended -> JSObject().put("type", "ended").put("reason", e.reason.name.lowercase())
        else -> null
    }
}
