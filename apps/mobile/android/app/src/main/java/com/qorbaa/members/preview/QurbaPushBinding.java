package com.qorbaa.members.preview;

final class QurbaPushBinding {
    private QurbaPushBinding() {}

    static boolean accepts(String active, String incoming, String route) {
        return active != null && !active.isEmpty() && active.equals(incoming)
            && ("test".equals(route) || "inbox".equals(route));
    }
}
