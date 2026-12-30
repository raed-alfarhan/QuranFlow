package app.sanad.quran.asr

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.nio.FloatBuffer
import java.nio.LongBuffer
import kotlin.math.ceil
import kotlin.math.exp
import kotlin.math.min

/**
 * The Quran speech recogniser's two halves (Whisper encoder and decoder, ONNX) run natively on
 * several cores: the same work as src/features/tasmee/engine/asrDecode.ts, which the WebView can only
 * run on one. The model files are the app's own lightened copies (modelPatch.ts: the encoder takes
 * only the phrase, the decoder scores only the Arabic tokens), written by the app before loading.
 *
 * One decode = the encoder once, the prompt and the draft (an earlier reading of the same phrase) in
 * one pass, then greedy decoding one token at a time, stopping early when the reading starts going
 * round. It returns, per token, the token, its probability and the runner-up; the app turns them
 * into words (same code as on the web).
 */
class AsrEngine(
    encoderPath: String,
    decoderPath: String,
    /** logit k of the decoder is token vocab[k] */
    private val vocab: IntArray,
    /** tokens whose text starts a new word (a leading space) */
    private val wordStarts: Set<Int>,
    private val eos: Int,
    private val prompt: IntArray,
    private val suppressFirst: Set<Int>,
    val threads: Int,
) : AutoCloseable {
    private val env = OrtEnvironment.getEnvironment()
    private val opts = OrtSession.SessionOptions().apply {
        setIntraOpNumThreads(threads)
        setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
    }
    private val encoder = env.createSession(encoderPath, opts)
    private val decoder = env.createSession(decoderPath, opts)
    private val layers = decoder.inputNames.count { Regex("""^past_key_values\.\d+\.decoder\.key$""").matches(it) }

    class Step(val token: Int, val p: Float, val alt: Int)
    class Result(val steps: List<Step>, val encoderMs: Long, val decoderMs: Long)

    private fun floats(data: FloatArray, vararg shape: Long) = OnnxTensor.createTensor(env, FloatBuffer.wrap(data), shape)
    private fun longs(data: LongArray, vararg shape: Long) = OnnxTensor.createTensor(env, LongBuffer.wrap(data), shape)
    private fun flag(v: Boolean) = OnnxTensor.createTensor(env, booleanArrayOf(v))

    /** features: log-mel [80, frames], row-major; secs: the audio's length (without the silence after it) */
    fun decode(features: FloatArray, frames: Int, secs: Double, draft: IntArray): Result {
        val t0 = System.nanoTime()
        // --- encoder, then only the positions of the audio and 1 s after it
        val ehs: OnnxTensor
        var n: Int
        val dModel: Int
        floats(features, 1, 80, frames.toLong()).use { input ->
            encoder.run(mapOf("input_features" to input)).use { out ->
                val t = out.get(0) as OnnxTensor
                val shape = t.info.shape
                val positions = shape[1].toInt()
                dModel = shape[2].toInt()
                n = min(positions, ceil(secs / 0.02).toInt() + 50)
                val all = t.floatBuffer
                val kept = FloatArray(n * dModel)
                all.get(kept, 0, kept.size)
                ehs = floats(kept, 1, n.toLong(), dModel.toLong())
            }
        }
        val t1 = System.nanoTime()

        val budget = min(440, maxOf(24, ceil(secs * 20).toInt() + 16))
        val maxWords = ceil(secs * 3).toInt() + 2
        val steps = ArrayList<Step>()
        val opened = ArrayList<AutoCloseable>()
        opened += ehs
        try {
            // --- one pass over the prompt and the draft
            val prefill = prompt + draft.copyOf(min(draft.size, budget))
            val P = prompt.size
            val heads = decoder.inputInfo["past_key_values.0.decoder.key"]!!.info.let { (it as ai.onnxruntime.TensorInfo).shape[1] }
            val headDim = dModel / heads
            val feeds = HashMap<String, OnnxTensor>()
            feeds["input_ids"] = longs(prefill.map { it.toLong() }.toLongArray(), 1, prefill.size.toLong())
            feeds["encoder_hidden_states"] = ehs
            feeds["use_cache_branch"] = flag(false)
            // the cache is not read on this pass (use_cache_branch false): a one-position placeholder, which
            // gives the same output as an empty one (checked on this model) and is safe for every ORT version
            for (l in 0 until layers) for (k in listOf("decoder", "encoder")) for (kv in listOf("key", "value"))
                feeds["past_key_values.$l.$k.$kv"] = floats(FloatArray((heads * headDim).toInt()), 1, heads, 1, headDim.toLong())
            val first = decoder.run(feeds)
            opened += first
            feeds.forEach { (k, v) -> if (k != "encoder_hidden_states") v.close() }
            val logits0 = first.get("logits").get() as OnnxTensor
            val V = logits0.info.shape[2].toInt()
            val data0 = logits0.floatBuffer.let { b -> FloatArray(b.remaining()).also { b.get(it) } }
            val cross = HashMap<String, OnnxTensor>()
            for (l in 0 until layers) for (kv in listOf("key", "value"))
                cross["$l.$kv"] = first.get("present.$l.encoder.$kv").get() as OnnxTensor

            var next = choose(data0, (P - 1) * V, V, true)
            var kept = 0
            while (kept < prefill.size - P && next.token == prefill[P + kept]) {
                steps += next
                kept++
                next = choose(data0, (P - 1 + kept) * V, V, false)
            }
            // the self-attention cache of the prompt and the accepted draft only
            val keep = P + kept
            var past = HashMap<String, OnnxTensor>()
            for (l in 0 until layers) for (kv in listOf("key", "value")) {
                val t = first.get("present.$l.decoder.$kv").get() as OnnxTensor
                val s = t.info.shape
                val len = s[2].toInt()
                val h = s[1].toInt()
                val d = s[3].toInt()
                val src = t.floatBuffer.let { b -> FloatArray(b.remaining()).also { b.get(it) } }
                val dst = FloatArray(h * keep * d)
                for (i in 0 until h) System.arraycopy(src, i * len * d, dst, i * keep * d, keep * d)
                past["$l.$kv"] = floats(dst, 1, h.toLong(), keep.toLong(), d.toLong()).also { opened += it }
            }

            // --- greedy decoding, one token at a time
            val words = ArrayList<MutableList<Int>>() // tokens of each word so far
            for (st in steps) addToken(words, st.token)
            var prev: OrtSession.Result? = null
            while (next.token != eos && next.token >= 0 && steps.size < budget) {
                if (words.isNotEmpty() && next.token in wordStarts) {
                    if (words.size >= maxWords) break
                    val cut = loopAt(words, secs)
                    if (cut >= 0) {
                        val drop = words.subList(cut, words.size).sumOf { it.size }
                        repeat(drop) { steps.removeAt(steps.size - 1) }
                        break
                    }
                }
                addToken(words, next.token)
                steps += next
                val step = HashMap<String, OnnxTensor>()
                step["input_ids"] = longs(longArrayOf(next.token.toLong()), 1, 1)
                step["encoder_hidden_states"] = ehs
                step["use_cache_branch"] = flag(true)
                for (l in 0 until layers) for (kv in listOf("key", "value")) {
                    step["past_key_values.$l.decoder.$kv"] = past["$l.$kv"]!!
                    step["past_key_values.$l.encoder.$kv"] = cross["$l.$kv"]!!
                }
                val out = decoder.run(step)
                step["input_ids"]!!.close()
                step["use_cache_branch"]!!.close()
                prev?.close() // the cache it held is replaced by this step's
                prev = out
                past = HashMap()
                for (l in 0 until layers) for (kv in listOf("key", "value")) past["$l.$kv"] = out.get("present.$l.decoder.$kv").get() as OnnxTensor
                val lg = out.get("logits").get() as OnnxTensor
                val rows = lg.info.shape[1].toInt()
                val data = lg.floatBuffer.let { b -> FloatArray(b.remaining()).also { b.get(it) } }
                next = choose(data, (rows - 1) * V, V, false)
            }
            prev?.close()
        } finally {
            opened.forEach { runCatching { it.close() } }
        }
        val t2 = System.nanoTime()
        return Result(steps, (t1 - t0) / 1_000_000, (t2 - t1) / 1_000_000)
    }

    private fun addToken(words: ArrayList<MutableList<Int>>, token: Int) {
        if (words.isEmpty() || token in wordStarts) words += mutableListOf(token) else words.last() += token
    }

    /** The chosen token at one position of the logits, its probability and the runner-up. */
    private fun choose(data: FloatArray, off: Int, V: Int, first: Boolean): Step {
        var top = -1; var alt = -1
        var max = Float.NEGATIVE_INFINITY; var second = Float.NEGATIVE_INFINITY
        for (k in 0 until V) {
            val v = if (V == vocab.size) vocab[k] else k
            if (v > eos || (first && v in suppressFirst)) continue
            val x = data[off + k]
            if (x > max) { second = max; alt = top; max = x; top = v }
            else if (x > second) { second = x; alt = v }
        }
        var sum = 0.0
        for (k in 0 until V) {
            val v = if (V == vocab.size) vocab[k] else k
            if (v <= eos && (!first || v !in suppressFirst)) sum += exp((data[off + k] - max).toDouble())
        }
        val pAlt = exp((second - max).toDouble()) / sum
        return Step(top, (1.0 / sum).toFloat(), if (pAlt > 0) alt else -1)
    }

    /** Same rule as asrDecode.ts loopAt, on the words' tokens. */
    private fun loopAt(words: List<List<Int>>, secs: Double): Int {
        val n = words.size
        val crowded = n > secs * 2 + 1
        var L = 1
        while (L * 2 <= n) {
            var twice = true
            for (k in 0 until L) if (words[n - L + k] != words[n - 2 * L + k]) { twice = false; break }
            if (twice) {
                var thrice = L * 3 <= n
                if (thrice) for (k in 0 until L) if (words[n - 3 * L + k] != words[n - L + k]) { thrice = false; break }
                if (thrice) return n - 2 * L
                if (L >= (if (crowded) 2 else 3)) return n - L
            }
            L++
        }
        return -1
    }

    override fun close() {
        runCatching { encoder.close() }
        runCatching { decoder.close() }
        runCatching { opts.close() }
    }
}
