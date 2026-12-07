package com.qorbaa.members.preview;
import java.net.URI;
import java.io.InputStream;
import java.io.IOException;
/** Release builds have no debug upload transport or dependency. */
final class QurbaImportQa {
    static boolean accepts(String origin) { return false; }
    static String cookie(URI endpoint) throws IOException { throw new IOException("Unavailable"); }
    static String upload(String cookie, String name, long length, InputStream source,
                         QurbaImportStream.Gate gate) throws IOException {
        source.close();
        throw new IOException("Unavailable");
    }
}
