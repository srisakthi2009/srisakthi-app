package com.srisakthi.storesv3.dev;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StoresFilePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
