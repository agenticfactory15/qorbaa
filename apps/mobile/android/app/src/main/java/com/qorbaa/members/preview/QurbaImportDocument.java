package com.qorbaa.members.preview;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.CancellationSignal;
import android.os.Process;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import java.util.Locale;

/** Android Storage Access Framework boundary for the existing tree import. */
final class QurbaImportDocument {
    private QurbaImportDocument() {}

    static Intent picker() {
        // Some providers label GEDCOM files as application/octet-stream or text/plain.
        // Filter by the actual returned metadata rather than guessing a MIME allowlist.
        return new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false);
    }

    static Uri selectedUri(Intent result) {
        if (result == null) return null;
        Uri doc = result.getData();
        if (doc == null || !"content".equals(doc.getScheme()) || doc.getAuthority() == null
            || doc.getAuthority().isEmpty() || doc.getUserInfo() != null || doc.getFragment() != null) return null;
        ClipData clip = result.getClipData();
        if (clip != null && (clip.getItemCount() != 1 || !doc.equals(clip.getItemAt(0).getUri()))) return null;
        return doc;
    }

    static boolean hasReadGrant(Context context, Uri doc) {
        return doc != null && DocumentsContract.isDocumentUri(context, doc)
            && context.checkUriPermission(doc, Process.myPid(), Process.myUid(),
                Intent.FLAG_GRANT_READ_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED;
    }

    static final class Metadata {
        final String name;
        final long length;
        Metadata(String name, long length) { this.name = name; this.length = length; }
    }

    /** Worker thread only; does not open, copy, retain or upload the document body. */
    static Metadata metadata(Context context, Uri doc, CancellationSignal cancellation) {
        if (!hasReadGrant(context, doc)) return null;
        try (Cursor cursor = context.getContentResolver().query(doc,
            new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null, cancellation)) {
            if (cursor == null || !cursor.moveToFirst()) return null;
            int name = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
            int size = cursor.getColumnIndex(OpenableColumns.SIZE);
            if (name < 0 || cursor.getType(name) != Cursor.FIELD_TYPE_STRING) return null;
            long length = QurbaImportStream.UNKNOWN_SIZE;
            if (size >= 0 && !cursor.isNull(size)) {
                if (cursor.getType(size) != Cursor.FIELD_TYPE_INTEGER) return null;
                length = cursor.getLong(size);
            }
            String file = cursor.getString(name);
            return admissible(file, length) && !cursor.moveToNext() && hasReadGrant(context, doc)
                ? new Metadata(file, length) : null;
        }
    }

    static boolean inspect(Context context, Uri doc, CancellationSignal cancellation) {
        return metadata(context, doc, cancellation) != null;
    }

    static boolean admissible(String name, long length) {
        if (name == null || name.trim().isEmpty() || name.length() > 255
            || name.indexOf('/') >= 0 || name.indexOf('\\') >= 0
            || length < QurbaImportStream.UNKNOWN_SIZE || length == 0 || length > QurbaImportStream.MAX_BYTES) {
            return false;
        }
        for (int i = 0; i < name.length(); i++) {
            if (Character.isISOControl(name.charAt(i))) return false;
        }
        int dot = name.lastIndexOf('.');
        if (dot < 1) return false;
        String extension = name.substring(dot + 1).trim().toLowerCase(Locale.ROOT);
        return "ged".equals(extension) || "txt".equals(extension)
            || "xlsx".equals(extension) || "csv".equals(extension);
    }
}
