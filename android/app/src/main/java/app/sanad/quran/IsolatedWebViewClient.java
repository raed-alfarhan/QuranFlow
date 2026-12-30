package app.sanad.quran;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.util.HashMap;
import java.util.Map;

/**
 * Serves the app's own pages "cross-origin isolated" (COOP same-origin + COEP credentialless), which is
 * what lets WebAssembly use threads (SharedArrayBuffer): the on-device recitation check then runs the
 * speech model on several cores instead of one. credentialless keeps every cross-origin load working as
 * before (reciter audio, translations, the model download): they are only sent without cookies.
 */
public class IsolatedWebViewClient extends BridgeWebViewClient {

    public IsolatedWebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        WebResourceResponse res = super.shouldInterceptRequest(view, request);
        if (res != null) {
            Map<String, String> headers = res.getResponseHeaders() != null ? new HashMap<>(res.getResponseHeaders()) : new HashMap<>();
            headers.put("Cross-Origin-Opener-Policy", "same-origin");
            headers.put("Cross-Origin-Embedder-Policy", "credentialless");
            res.setResponseHeaders(headers);
        }
        return res;
    }
}
