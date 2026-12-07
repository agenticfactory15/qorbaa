package com.qorbaa.members.preview;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class QurbaImportDocumentAndroidTest {
    private static final Uri DOCUMENT = Uri.parse("content://invalid.qorbaa.qa/document/test");

    @Test public void requestsOneOpenableDocumentAndDoesNotRequestPersistedPermission() {
        Intent intent = QurbaImportDocument.picker();
        assertEquals(Intent.ACTION_OPEN_DOCUMENT, intent.getAction());
        assertTrue(intent.hasCategory(Intent.CATEGORY_OPENABLE));
        assertEquals("*/*", intent.getType());
        assertFalse(intent.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, true));
        assertEquals(0, intent.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
    }

    @Test public void rejectsAmbiguousClipAndNonContentUri() {
        Intent result = new Intent().setData(DOCUMENT);
        ClipData clip = ClipData.newRawUri("document", DOCUMENT);
        result.setClipData(clip);
        assertEquals(DOCUMENT, QurbaImportDocument.selectedUri(result));
        clip.addItem(new ClipData.Item(Uri.parse("content://invalid.qorbaa.qa/document/extra")));
        assertNull(QurbaImportDocument.selectedUri(result));
        assertNull(QurbaImportDocument.selectedUri(new Intent().setData(Uri.parse("file:///family.ged"))));
        assertNull(QurbaImportDocument.selectedUri(new Intent().setData(Uri.parse("content://u@p/document/f"))));
        assertNull(QurbaImportDocument.selectedUri(null));
    }

    @Test public void intentFlagDoesNotEstablishSystemReadPermission() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Intent result = new Intent().setData(DOCUMENT).setFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        assertFalse(QurbaImportDocument.hasReadGrant(context, QurbaImportDocument.selectedUri(result)));
    }
}
