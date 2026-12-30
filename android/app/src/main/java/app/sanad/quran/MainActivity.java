package app.sanad.quran;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import app.sanad.quran.recitation.SanadRecitationPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // the app's own native plugin (on-device recitation engine)
        registerPlugin(SanadRecitationPlugin.class);
        // keeps the screen on while reading, reciting or listening
        registerPlugin(ScreenPlugin.class);
        // the recitation check's speech model, run natively on several cores
        registerPlugin(app.sanad.quran.asr.AsrPlugin.class);
        super.onCreate(savedInstanceState);
        // pages served cross-origin isolated: the speech model runs on several cores (see the class)
        bridge.setWebViewClient(new IsolatedWebViewClient(bridge));
        EdgeToEdge.enable(this);
    }
}
