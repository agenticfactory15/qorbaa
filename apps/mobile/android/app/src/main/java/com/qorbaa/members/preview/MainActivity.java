package com.qorbaa.members.preview;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(QurbaApiPlugin.class);
        registerPlugin(QurbaPushPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
