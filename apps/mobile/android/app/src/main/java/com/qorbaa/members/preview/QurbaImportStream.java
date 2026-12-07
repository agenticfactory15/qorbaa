package com.qorbaa.members.preview;

import java.io.IOException;
import java.io.InputStream;

/** Pure upload framing policy. Not a transport and not on any app execution path. */
final class QurbaImportStream {
    static final int MAX_BYTES = 51_000_000;
    static final int BUFFER_BYTES = 16 * 1024;
    static final long UNKNOWN_SIZE = -1;
    private QurbaImportStream() {}

    @FunctionalInterface
    interface IoAction { void run() throws IOException; }

    /** Performs a synchronous action only while the original session/grant remain usable. */
    @FunctionalInterface
    interface Gate { void whileCurrent(IoAction action) throws IOException; }

    interface Sink {
        /** Consume synchronously; do not retain the array or complete the request. */
        void writePrefix(byte[] data, int size) throws IOException;
        /** Consume the validated last bytes and finish exactly once; never retry. */
        void finish(byte[] data, int size) throws IOException;
        /** Abandon the request, including framing. Must never send buffered bytes or EOF. */
        void abort();
    }

    /**
     * Owns and closes input. Unknown length is supported, but empty input, unreadable
     * input, or an inaccurate declared length never signal successful completion.
     */
    static void copy(InputStream source, long declaredSize, Gate gate, Sink sink) throws IOException {
        boolean finished = false;
        try {
            byte[] buffer = new byte[BUFFER_BYTES];
            int tail;
            try (InputStream input = source) {
                if (declaredSize < UNKNOWN_SIZE || declaredSize == 0 || declaredSize > MAX_BYTES) {
                    throw new IOException("Invalid upload length");
                }
                final long limit = declaredSize == UNKNOWN_SIZE ? MAX_BYTES : declaredSize;
                long seen = 0;
                int pending = 0;
                requireCurrent(gate);
                while (true) {
                    int n = input.read(buffer, pending, buffer.length - pending);
                    requireCurrent(gate);
                    if (n == -1) {
                        if (seen == 0 || (declaredSize != UNKNOWN_SIZE && seen != declaredSize)) {
                            throw new IOException("Unexpected upload length");
                        }
                        tail = pending;
                        break;
                    }
                    if (n <= 0 || n > buffer.length - pending || n > limit - seen) {
                        throw new IOException("Unexpected upload length");
                    }
                    seen += n;
                    pending += n;
                    if (pending < buffer.length) continue;
                    // Hold every complete block until we have proved there is more data.
                    // At the boundary an extra byte fails closed, and the last block is
                    // never sent before true EOF and a successful close of the source.
                    int next = input.read();
                    requireCurrent(gate);
                    if (next == -1) {
                        if (declaredSize != UNKNOWN_SIZE && seen != declaredSize) {
                            throw new IOException("Unexpected upload length");
                        }
                        tail = pending;
                        break;
                    }
                    if (next < 0 || next > 255 || seen == limit) {
                        throw new IOException("Unexpected upload length");
                    }
                    gate.whileCurrent(() -> sink.writePrefix(buffer, buffer.length));
                    buffer[0] = (byte) next;
                    seen++;
                    pending = 1;
                }
            }
            gate.whileCurrent(() -> sink.finish(buffer, tail));
            finished = true;
        } finally {
            if (!finished) sink.abort();
        }
    }

    private static void requireCurrent(Gate gate) throws IOException {
        gate.whileCurrent(() -> {});
    }
}
