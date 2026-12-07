package com.qorbaa.members.preview;

import android.content.Context;
import android.os.Build;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import java.util.regex.Pattern;
import org.junit.Test;

import static org.junit.Assert.*;

public class NotificationDeviceTest {
    private final Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final UiDevice device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());

    private UiObject2 permissionButton(String name, long timeout) {
        return device.wait(Until.findObject(By.res(Pattern.compile(
                "(?:com\\.android|com\\.google\\.android)\\.permissioncontroller:id/" + name))), timeout);
    }

    @Test public void firstVisibleLaunchShowsSystemPermissionBeforeSignIn() throws Exception {
        assertEquals("com.qorbaa.members.preview", app.getPackageName());
        device.pressHome();
        device.executeShellCommand("am start -n " + app.getPackageName() + "/" + MainActivity.class.getName());
        UiObject2 allow = permissionButton("permission_allow_button", 12_000);
        if (Build.VERSION.SDK_INT < 33) {
            assertNull(allow);
            assertEquals(app.getPackageName(), device.getCurrentPackageName());
            return;
        }
        assertNotNull("Expected the actual Android permission controller", allow);
        device.executeShellCommand("screencap -p /sdcard/Download/qorbaa-permission.png");
        String response = InstrumentationRegistry.getArguments().getString("permissionResponse", "allow");
        if ("deny".equals(response)) {
            UiObject2 deny = permissionButton("permission_deny_button", 3_000);
            assertNotNull(deny);
            deny.click();
        } else if ("dismiss".equals(response)) {
            assertTrue(device.pressBack());
        } else {
            allow.click();
        }
        assertNull(permissionButton("permission_allow_button", 4_000));
        if (!"allow".equals(response)) {
            UiObject2 settings = device.wait(Until.findObject(By.text("إعدادات الإشعارات")), 5_000);
            assertNotNull("Expected the app's explicit settings option", settings);
            settings.click();
            assertTrue(device.wait(Until.hasObject(By.pkg("com.android.settings").depth(0)), 8_000));
            device.pressBack();
        }
        device.pressHome();
        device.executeShellCommand("am start -n " + app.getPackageName() + "/" + MainActivity.class.getName());
        assertNull("Permission dialog must not repeat on resume", permissionButton("permission_allow_button", 4_000));
        assertEquals(app.getPackageName(), device.getCurrentPackageName());
        assertTrue("Member WebView should recover after returning to the app",
                device.wait(Until.hasObject(By.clazz("android.webkit.WebView")), 12_000));
        assertEquals("allow".equals(response), app.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                == android.content.pm.PackageManager.PERMISSION_GRANTED);
    }
}
