package com.qorbaa.members.preview;

import java.util.Arrays;

final class QurbaPushBinding {
    private QurbaPushBinding() {}

    static boolean accepts(String active, String incoming, String route) {
        return active != null && !active.isEmpty() && active.equals(incoming)
            && ("test".equals(route) || "inbox".equals(route));
    }

    static boolean changesSession(String method, String path) {
        if ("DELETE".equals(method)) return path.matches("/api/auth/sessions/[^/]+");
        if ("GET".equals(method)) return path.equals("/api/auth/google/callback");
        if (!"POST".equals(method)) return false;
        switch (path) {
            case "/api/auth/login":
            case "/api/auth/logout":
            case "/api/auth/password/reset":
            case "/api/auth/google/android/redeem":
            case "/api/join/start":
            case "/api/join/answer":
                return true;
            default:
                return path.matches("/api/invites/[^/]+/verify");
        }
    }

    static boolean sameSession(byte[] expected, byte[] current) {
        return expected != null && expected.length == 32 && Arrays.equals(expected, current);
    }

    static boolean mayDisplay(String active, String incoming, String route, long started, long epoch,
        int mutations, byte[] boundSession, byte[] currentSession, boolean serverConfirmed) {
        return started == epoch && mutations == 0 && serverConfirmed && sameSession(boundSession, currentSession)
            && accepts(active, incoming, route);
    }
}
