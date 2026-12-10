package ru.pocket622.wifi;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PocketNetworkPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
