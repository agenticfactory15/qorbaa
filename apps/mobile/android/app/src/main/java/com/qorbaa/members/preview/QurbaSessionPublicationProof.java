package com.qorbaa.members.preview;

import java.util.Objects;
import java.util.concurrent.atomic.AtomicReference;

/** Inert ordering model. Only a trusted transport may classify an observed session event. */
final class QurbaSessionPublicationProof {
    private static final String ORIGIN = "https://qorbaa.com";
    private static final String SESSION_COOKIE = "qurba_session";

    enum Event { SAME_SESSION, NEW_SESSION, SESSION_REMOVED, AMBIGUOUS }
    enum Outcome { IGNORED, STALE, ACCEPTED, QUARANTINED }

    /** New opaque object per auth intent, supplied by the trusted transport. Never reuse. */
    static final class Intent {
        private final AtomicReference<QurbaSessionPublicationProof> owner = new AtomicReference<>();
    }

    /** Detached request stamp. Captured before dispatch; never reconstructed on the response. */
    static final class Stamp {
        private Stamp() {}
    }

    private Intent pending;
    private Stamp generation = new Stamp();
    private boolean active;
    private boolean quarantined;
    private boolean effectRunning;

    QurbaSessionPublicationProof(boolean initialSessionActive) {
        active = initialSessionActive;
    }

    synchronized void beginAuth(Intent intent) {
        noReentry();
        Objects.requireNonNull(intent);
        if (!intent.owner.compareAndSet(null, this)) throw new IllegalArgumentException("Intent already used");
        pending = intent;
        generation = new Stamp();
    }

    /** Includes failed auth or a settled response that makes no session-cookie change. */
    synchronized void settleWithoutMutation(Intent intent) {
        noReentry();
        if (intent != null && intent == pending) pending = null;
    }

    synchronized Stamp stamp() {
        noReentry();
        return usable() ? generation : null;
    }

    /** Final guard for synchronous binding/token publication, never for awaiting transport. */
    synchronized boolean publishBinding(Stamp expected, Runnable bindingPublication, Runnable clearAndCancel) {
        noReentry();
        if (!matches(expected)) return false;
        try {
            effect(bindingPublication);
            return true;
        } catch (RuntimeException | Error failure) {
            // The callback may have installed part of a binding. Disable its generation
            // before trying cleanup; a failed cleanup cannot reopen the receive/activation gate.
            try { quarantine(clearAndCancel); }
            catch (RuntimeException | Error cleanupFailure) {
                if (cleanupFailure != failure) failure.addSuppressed(cleanupFailure);
            }
            throw failure;
        }
    }

    /**
     * Only the exact origin/name can publish. Unknown intent or ambiguous observation
     * quarantines Push and withholds publication; no ordering is inferred from arrival.
     * The publication callback must synchronously publish through the real cookie store
     * while this lock is held. It must never run I/O, schedule work or call back here.
     */
    synchronized Outcome cookieEvent(String origin, String name, Intent intent, Event event,
            Runnable clearAndCancel, Runnable publishSession) {
        noReentry();
        if (!ORIGIN.equals(origin) || !SESSION_COOKIE.equals(name)) return Outcome.IGNORED;
        if (intent != null && intent.owner.get() == this && intent != pending) return Outcome.STALE;
        if (intent == null || intent != pending || event == null || event == Event.AMBIGUOUS) {
            quarantine(clearAndCancel);
            return Outcome.QUARANTINED;
        }
        if (event == Event.SAME_SESSION) {
            try {
                effect(publishSession);
                pending = null;
                return Outcome.ACCEPTED;
            } catch (RuntimeException | Error failure) {
                quarantine(clearAndCancel);
                throw failure;
            }
        }
        // Invalidate before any delegated side effect. A thrown clear or commit stays closed.
        pending = null;
        generation = new Stamp();
        active = false;
        quarantined = true;
        effect(clearAndCancel);
        effect(publishSession);
        quarantined = false;
        active = event == Event.NEW_SESSION;
        return Outcome.ACCEPTED;
    }

    /** An uncorrelated failure or a 401 from a superseded generation does not revoke B. */
    synchronized boolean unauthorized(String origin, Stamp dispatched, Runnable clearAndCancel) {
        noReentry();
        if (!ORIGIN.equals(origin) || !matches(dispatched)) return false;
        quarantine(clearAndCancel);
        return true;
    }

    private boolean matches(Stamp expected) { return expected == generation && usable(); }

    private boolean usable() { return pending == null && active && !quarantined; }

    private void quarantine(Runnable clearAndCancel) {
        boolean newlyQuarantined = !quarantined;
        pending = null;
        generation = new Stamp();
        quarantined = true;
        active = false;
        if (newlyQuarantined) effect(clearAndCancel);
    }

    private void effect(Runnable action) {
        effectRunning = true;
        try { action.run(); }
        finally { effectRunning = false; }
    }

    private void noReentry() {
        if (effectRunning) throw new IllegalStateException("Reentrant publication");
    }
}
