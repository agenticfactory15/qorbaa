package com.qorbaa.members.preview;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;

final class QurbaTemplatePolicy {
    static final String MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    static final String NAME = "قالب-شجرة-قربى.xlsx";
    static final String PATH = "/api/imports/template.xlsx";
    private static final int LIMIT = 512 * 1024;

    private QurbaTemplatePolicy() {}

    static URI endpoint(String configuredOrigin) {
        URI origin = URI.create(configuredOrigin);
        String path = origin.getRawPath();
        if (!"https".equals(origin.getScheme()) || origin.getHost() == null || origin.getRawUserInfo() != null
            || origin.getPort() != -1 || origin.getRawQuery() != null || origin.getRawFragment() != null
            || (path != null && !path.isEmpty() && !"/".equals(path))) throw new IllegalArgumentException("Invalid origin");
        return origin.resolve(PATH);
    }

    static byte[] sessionFingerprint(String header) {
        if (header == null) return null;
        String found = null;
        for (String pair : header.split(";")) {
            String p = pair.trim();
            if (!p.startsWith("qurba_session=")) continue;
            if (found != null) return null; // Ambiguous authentication must not authorize a save.
            found = p.substring("qurba_session=".length()).trim();
        }
        if (found == null || found.isEmpty()) return null;
        try { return MessageDigest.getInstance("SHA-256").digest(found.getBytes(StandardCharsets.UTF_8)); }
        catch (Exception failure) { throw new IllegalStateException("No session verification", failure); }
    }

    static boolean sessionStillCurrent(long expectedEpoch, long currentEpoch, int activeMutations,
        byte[] expectedSession, byte[] currentSession) {
        return expectedEpoch == currentEpoch && activeMutations == 0
            && expectedSession != null && Arrays.equals(expectedSession, currentSession);
    }

    static boolean changesSession(String method, String path) {
        return ((!"GET".equals(method) && !"HEAD".equals(method)) && path.startsWith("/api/auth/"))
            || ("POST".equals(method) && (path.startsWith("/api/join/") || path.startsWith("/api/invites/")))
            || path.equals("/api/auth/google/callback");
    }

    static byte[] workbook(int status, String type, long length, InputStream input) throws IOException {
        try (InputStream stream = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            if (status != 200 || type == null || !MIME.equals(type.split(";", 2)[0].trim().toLowerCase(Locale.ROOT))
                || length > LIMIT || stream == null) throw new IOException("Unexpected template response");
            byte[] buffer = new byte[8192];
            int n;
            while ((n = stream.read(buffer)) != -1) {
                if (out.size() + n > LIMIT) throw new IOException("Template exceeds file limit");
                out.write(buffer, 0, n);
            }
            byte[] bytes = out.toByteArray();
            if ((length >= 0 && bytes.length != length) || bytes.length < 4 || bytes[0] != 'P'
                || bytes[1] != 'K' || bytes[2] != 3 || bytes[3] != 4) throw new IOException("Invalid workbook");
            return bytes;
        }
    }
}
