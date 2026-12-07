package com.qorbaa.members.preview;

import org.junit.Test;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import static com.qorbaa.members.preview.QurbaSessionPublicationProof.Event.*;
import static com.qorbaa.members.preview.QurbaSessionPublicationProof.Outcome.*;
import static org.junit.Assert.*;

public class QurbaSessionPublicationProofTest {
    private static final String APPROVED = "https://qorbaa.com";
    private static final String COOKIE = "qurba_session";
    private final QurbaSessionPublicationProof model = new QurbaSessionPublicationProof(true);
    private final List<String> observed = new ArrayList<>();
    private final Runnable clear = () -> { observed.add("invalidate"); observed.add("clear"); observed.add("cancel"); };
    private final Runnable publish = () -> observed.add("publish");

    private QurbaSessionPublicationProof.Intent start() {
        var intent = new QurbaSessionPublicationProof.Intent();
        model.beginAuth(intent);
        return intent;
    }

    @Test public void newerIntentWinsRegardlessOfResponseArrival() {
        var a = start();
        var b = start();
        assertEquals(STALE, model.cookieEvent(APPROVED, COOKIE, a, NEW_SESSION, clear, publish));
        assertNull(model.stamp());
        assertEquals(ACCEPTED, model.cookieEvent(APPROVED, COOKIE, b, NEW_SESSION, clear, publish));
        var current = model.stamp();
        assertNotNull(current);
        assertEquals(STALE, model.cookieEvent(APPROVED, COOKIE, a, AMBIGUOUS, clear, publish));
        assertEquals(STALE, model.cookieEvent(APPROVED, COOKIE, b, NEW_SESSION, clear, publish));
        assertSame(current, model.stamp());
        assertEquals(List.of("invalidate", "clear", "cancel", "publish"), observed);
    }

    @Test public void sameSessionUnrelatedCookieOtherOriginAndFailedAuthDoNotClear() {
        var same = start();
        assertEquals(IGNORED, model.cookieEvent(APPROVED, "other_cookie", same, NEW_SESSION, clear, publish));
        assertEquals(IGNORED, model.cookieEvent("https://qorbaa.com:443", COOKIE, same, NEW_SESSION, clear, publish));
        assertEquals(IGNORED, model.cookieEvent("https://qorbaa.com.example", COOKIE, same, NEW_SESSION, clear, publish));
        assertNull(model.stamp());
        assertEquals(ACCEPTED, model.cookieEvent(APPROVED, COOKIE, same, SAME_SESSION, clear, publish));
        var failed = start();
        model.settleWithoutMutation(failed);
        assertNotNull(model.stamp());
        assertEquals(List.of("publish"), observed);
    }

    @Test public void ambiguousOrUnboundEventQuarantinesUntilProvenNewSession() {
        assertEquals(QUARANTINED, model.cookieEvent(APPROVED, COOKIE, null, NEW_SESSION, clear, publish));
        assertNull(model.stamp());
        var same = start();
        assertEquals(ACCEPTED, model.cookieEvent(APPROVED, COOKIE, same, SAME_SESSION, clear, publish));
        assertNull(model.stamp());
        var ambiguous = start();
        assertEquals(QUARANTINED, model.cookieEvent(APPROVED, COOKIE, ambiguous, AMBIGUOUS, clear, publish));
        assertNull(model.stamp());
        assertEquals(List.of("invalidate", "clear", "cancel", "publish"), observed);
        var proven = start();
        assertEquals(ACCEPTED, model.cookieEvent(APPROVED, COOKIE, proven, NEW_SESSION, clear, publish));
        assertNotNull(model.stamp());
    }

    @Test public void staleDetached401AndTokenCannotTouchNewSession() {
        var old = model.stamp();
        var auth = start();
        assertFalse(model.publishBinding(old, publish, clear));
        assertFalse(model.unauthorized(APPROVED, old, clear));
        assertEquals(ACCEPTED, model.cookieEvent(APPROVED, COOKIE, auth, NEW_SESSION, clear, publish));
        var current = model.stamp();
        assertFalse(model.unauthorized(APPROVED, old, clear));
        assertFalse(model.unauthorized(APPROVED, null, clear));
        assertFalse(model.publishBinding(old, publish, clear));
        assertSame(current, model.stamp());
        assertTrue(model.publishBinding(current, () -> observed.add("binding"), clear));
        assertEquals(List.of("invalidate", "clear", "cancel", "publish", "binding"), observed);
        assertTrue(model.unauthorized(APPROVED, current, clear));
        assertNull(model.stamp());
    }

    @Test public void acceptedLogoutClearsBeforePublishingAndLeavesPushClosed() {
        var old = model.stamp();
        var logout = start();
        assertEquals(ACCEPTED, model.cookieEvent(APPROVED, COOKIE, logout, SESSION_REMOVED, clear, publish));
        assertNull(model.stamp());
        assertFalse(model.publishBinding(old, publish, clear));
        assertFalse(model.unauthorized(APPROVED, old, clear));
        assertThrows(IllegalArgumentException.class, () -> model.beginAuth(logout));
        assertEquals(List.of("invalidate", "clear", "cancel", "publish"), observed);
    }

    @Test public void clearFailureNeverPublishesAndFailedCommitStaysClosed() {
        var auth = start();
        assertThrows(IllegalStateException.class, () -> model.cookieEvent(APPROVED, COOKIE, auth,
            SESSION_REMOVED, () -> { throw new IllegalStateException(); }, publish));
        assertTrue(observed.isEmpty());
        assertNull(model.stamp());
        var next = start();
        assertThrows(IllegalStateException.class, () -> model.cookieEvent(APPROVED, COOKIE, next,
            NEW_SESSION, clear, () -> { throw new IllegalStateException(); }));
        assertNull(model.stamp());
        assertEquals(List.of("invalidate", "clear", "cancel"), observed);
    }

    @Test public void partiallyAppliedBindingStaysQuarantinedEvenIfCleanupFails() {
        var old = model.stamp();
        var partial = new AtomicBoolean(false);
        var publicationFailure = new IllegalStateException("partially applied");
        var cleanupFailure = new IllegalStateException("cleanup not completed");
        assertSame(publicationFailure, assertThrows(IllegalStateException.class, () ->
            model.publishBinding(old, () -> { partial.set(true); throw publicationFailure; },
                () -> { assertTrue(partial.get()); throw cleanupFailure; })));
        assertArrayEquals(new Throwable[]{cleanupFailure}, publicationFailure.getSuppressed());
        assertTrue(partial.get()); // No claim of persistent cleanup.
        assertNull(model.stamp());
        assertFalse(model.publishBinding(old, publish, clear));
        assertFalse(model.unauthorized(APPROVED, old, clear));
        assertTrue(observed.isEmpty());
    }

    @Test public void concurrentOldBindingCannotRunBetweenClearAndCommit() throws Exception {
        var old = model.stamp();
        var auth = start();
        var bindingAttempted = new CountDownLatch(1);
        var bindingRan = new AtomicBoolean(false);
        var peer = new Thread(() -> {
            bindingAttempted.countDown();
            model.publishBinding(old, () -> bindingRan.set(true), clear);
        });
        try {
            assertEquals(ACCEPTED, model.cookieEvent(APPROVED, COOKIE, auth, NEW_SESSION, () -> {
                clear.run();
                peer.start();
                try { assertTrue(bindingAttempted.await(2, TimeUnit.SECONDS)); }
                catch (InterruptedException failure) { throw new AssertionError(failure); }
                assertThrows(IllegalStateException.class, model::stamp);
            }, publish));
        } finally {
            peer.join(2000);
        }
        assertFalse(peer.isAlive());
        assertFalse(bindingRan.get());
        assertEquals(List.of("invalidate", "clear", "cancel", "publish"), observed);
    }
}
