package com.qorbaa.members.preview;

import java.io.IOException;
import java.io.InputStream;
import org.junit.Test;
import static org.junit.Assert.*;

public class QurbaImportStreamTest {
    private static final int MAX = 51_000_000;
    private static final int BLOCK = 16 * 1024;
    private static final long UNKNOWN = -1;

    private static class Generated extends InputStream {
        int remain;
        int reads;
        int position;
        boolean eof, closed;
        Runnable atRead = () -> {};
        Runnable atClose = () -> {};
        Generated(int size) { remain = size; }
        @Override public int read(byte[] bytes, int start, int size) {
            assertTrue(size > 0 && size <= BLOCK);
            reads++;
            atRead.run();
            if (remain == 0) { eof = true; return -1; }
            int n = Math.min(size, remain);
            for (int i = 0; i < n; i++) bytes[start + i] = (byte) (position + i);
            position += n;
            remain -= n;
            return n;
        }
        @Override public int read() {
            reads++;
            atRead.run();
            if (remain == 0) { eof = true; return -1; }
            remain--;
            return position++ & 255;
        }
        @Override public void close() throws IOException { closed = true; atClose.run(); }
    }

    private static class Attempt implements QurbaImportStream.Sink, QurbaImportStream.Gate {
        final Generated source;
        int bytes, prefixes, finals, aborts;
        boolean allowed = true;
        Attempt(Generated source) { this.source = source; }
        @Override public void whileCurrent(QurbaImportStream.IoAction action) throws IOException {
            if (!allowed) throw new IOException("authorization lost");
            action.run();
        }
        private void verify(byte[] data, int size) {
            assertTrue(allowed);
            assertTrue(size > 0 && size <= BLOCK);
            for (int i = 0; i < size; i++) assertEquals((byte) (bytes + i), data[i]);
            bytes += size;
        }
        @Override public void writePrefix(byte[] data, int size) throws IOException {
            assertFalse(source.eof);
            prefixes++;
            verify(data, size);
        }
        @Override public void finish(byte[] data, int size) throws IOException {
            assertTrue(source.eof && source.closed);
            finals++;
            verify(data, size);
        }
        @Override public void abort() { aborts++; }
        void run(long length) throws IOException { QurbaImportStream.copy(source, length, this, this); }
        void rejects(long length) {
            assertThrows(IOException.class, () -> run(length));
            assertEquals(0, finals);
            assertEquals(1, aborts);
            assertTrue(source.closed);
        }
    }

    @Test public void validExactBoundaryKnownAndUnknownAndWholeBlocks() throws IOException {
        for (int size : new int[]{1, BLOCK, 2 * BLOCK, MAX}) {
            for (long declared : new long[]{size, UNKNOWN}) {
                Attempt attempt = new Attempt(new Generated(size));
                attempt.run(declared);
                assertEquals(size, attempt.bytes);
                assertEquals(1, attempt.finals);
                assertEquals(0, attempt.aborts);
            }
        }
    }

    @Test public void knownOversizeAndInvalidMetadataNeverReadOrWrite() {
        for (long invalid : new long[]{0, -2, MAX + 1, Long.MAX_VALUE}) {
            Attempt attempt = new Attempt(new Generated(10));
            attempt.rejects(invalid);
            assertEquals(0, attempt.source.reads);
            assertEquals(0, attempt.bytes);
        }
    }

    @Test public void rejectsLyingTruncatedEmptyAndUnknownOversizeWithoutTerminating() {
        int[][] cases = {{MAX + 1, -1}, {MAX + 1, MAX}, {BLOCK + 1, BLOCK}, {BLOCK, BLOCK + 1},
                         {1, 2}, {0, -1}, {0, 1}, {2 * BLOCK + 1, 2 * BLOCK}};
        for (int[] example : cases) {
            Attempt attempt = new Attempt(new Generated(example[0]));
            attempt.rejects(example[1]);
            assertTrue(attempt.bytes < example[0] || example[0] == 0);
            if (example[1] > 0) assertTrue(attempt.bytes < example[1]);
        }
    }

    @Test public void oldSessionOrRevokedPickerNeverStartsAnotherWrite() {
        Attempt before = new Attempt(new Generated(100));
        before.allowed = false;
        before.rejects(100);
        assertEquals(0, before.source.reads);
        assertEquals(0, before.bytes);

        Attempt whileReading = new Attempt(new Generated(3 * BLOCK));
        whileReading.source.atRead = () -> { if (whileReading.source.reads == 3) whileReading.allowed = false; };
        whileReading.rejects(UNKNOWN);
        assertEquals(BLOCK, whileReading.bytes);

        Attempt afterEof = new Attempt(new Generated(100));
        afterEof.source.atClose = () -> afterEof.allowed = false;
        afterEof.rejects(100);
        assertEquals(0, afterEof.bytes);
    }

    @Test public void sourceCloseFailureAndTransportFailureDoNotRetry() {
        Generated source = new Generated(BLOCK) {
            @Override public void close() throws IOException { super.close(); throw new IOException("provider closed"); }
        };
        Attempt closeFailure = new Attempt(source);
        closeFailure.rejects(BLOCK);
        assertEquals(0, closeFailure.bytes);

        Attempt offline = new Attempt(new Generated(3 * BLOCK)) {
            @Override public void writePrefix(byte[] data, int size) throws IOException {
                prefixes++;
                throw new IOException("disconnected");
            }
        };
        offline.rejects(UNKNOWN);
        assertEquals(1, offline.prefixes);
    }
}
