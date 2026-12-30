#if canImport(TajweedFormer)
import Capacitor
import Foundation
import TajweedFormer

/// Quran Lab TajweedFormer backend (written against the SDK's published Swift API, 4.1.x).
/// Emits cumulative decodes in the shape of RawDecoded in recognizer.ts.
actor TajweedFormerBackend {
    struct Failure: Error, LocalizedError {
        let code: String
        let message: String
        var errorDescription: String? { message }
    }

    private let key: String
    private var client: TajweedClient?
    private var ready = false
    private var session: TajweedSession?
    private var tasks: [Task<Void, Never>] = []
    private var last: JSObject = ["tokens": [], "words": [], "isFinal": false]

    init(key: String) { self.key = key }

    nonisolated func status() -> JSObject {
        if key.isEmpty { return ["state": "unavailable", "reason": "no_key"] }
        return ["state": "needs_download", "modelMb": 57] // the JS side treats a loaded model as ready after prepare()
    }

    private func getClient() throws -> TajweedClient {
        if let c = client { return c }
        guard !key.isEmpty else { throw Failure(code: "no_key", message: "No TajweedFormer key in this build") }
        do {
            let c = try TajweedClient(key: key)
            client = c
            return c
        } catch let e as TajweedError { throw Failure(code: e.code, message: e.message) }
    }

    func prepare(onProgress: @escaping @Sendable (Int64, Int64) -> Void) async throws {
        let c = try getClient()
        do {
            try await c.prefetch(onProgress: onProgress)
            _ = try await c.model()
            ready = true
        } catch let e as TajweedError { throw Failure(code: e.code, message: e.message) }
    }

    func start(surah: Int, ayahFrom: Int, ayahTo: Int, endOnSilenceMs: Int,
               onChunk: @escaping @Sendable (JSObject) -> Void, onEvent: @escaping @Sendable (JSObject) -> Void) async throws {
        await cancel()
        let c = try getClient()
        do {
            let model = try await c.model()
            let s = try await model.listen(options: .init(endOnSilenceMs: endOnSilenceMs))
            session = s
            last = ["tokens": [], "words": [], "isFinal": false]
            tasks = [
                Task { for await chunk in s.chunks { let d = Self.decoded(chunk.decoded); await self.setLast(d); onChunk(d) } },
                Task { for await ev in s.events { if let e = Self.event(ev) { onEvent(e) } } },
            ]
        } catch let e as TajweedError { throw Failure(code: e.code, message: e.message) }
    }

    private func setLast(_ d: JSObject) { last = d }

    func finish() async throws -> JSObject {
        guard let s = session else { var d = last; d["isFinal"] = true; return d }
        do {
            _ = try await s.finish()
            for t in tasks { await t.value }
        } catch let e as TajweedError { throw Failure(code: e.code, message: e.message) }
        session = nil
        var d = last
        d["isFinal"] = true
        return d
    }

    func cancel() async {
        tasks.forEach { $0.cancel() }
        tasks = []
        if let s = session { await s.cancel() }
        session = nil
    }

    private static func decoded(_ d: TajweedDecoded) -> JSObject {
        let tokens: [JSValue] = d.tokens.map { t in
            var o: JSObject = ["id": t.id, "name": t.name, "firstMs": t.firstMs, "lastMs": t.lastMs]
            o["confidence"] = t.confidence.map { $0 as JSValue } ?? NSNull()
            return o
        }
        let words: [JSValue] = d.words.map { w in ["index": w.index, "tokens": w.tokens] as JSObject }
        return ["tokens": tokens, "words": words, "isFinal": d.isFinal]
    }

    private static func event(_ e: TajweedEvent) -> JSObject? {
        switch e {
        case .speechStarted: return ["type": "speechStarted"]
        case .speechEnded: return ["type": "speechEnded"]
        case .interrupted: return ["type": "interrupted"]
        case .resumed: return ["type": "resumed"]
        case .ended(let reason): return ["type": "ended", "reason": String(describing: reason)]
        default: return nil
        }
    }
}
#endif
