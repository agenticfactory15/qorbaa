#!/usr/bin/env python3
"""Strict output scrubbing and deployment failure classification for Qorbaa SRE control plane.

No raw logs, personal data, credentials, tokens, connection strings, IP addresses, or Arabic
free text may leave the Oracle host (D-056, AGENT-OPS.md §3.1).
"""
import hashlib
import re

MAX_LINE_LENGTH = 220
DEFAULT_MAX_LINES = 25
DEFAULT_MAX_CHARS = 2000

_ANSI_RE = re.compile(r'\x1b\[[0-9;]*[A-Za-z]')
_CTRL_RE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]')
_PEM_RE = re.compile(r'-----BEGIN [A-Z0-9 ]+-----.*?-----END [A-Z0-9 ]+-----', re.DOTALL)
_CONN_RE = re.compile(r'\b(?:postgres(?:ql)?|mysql|redis|amqps?|mongodb(?:\+srv)?|https?)://[^\s\'"<>]+:[^\s\'"<>@]+@[^\s\'"<>]+', re.IGNORECASE)
_SECRET_KV_RE = re.compile(
    r'(?i)\b('
    r'NOTES_KEY|DATABASE_URL|POSTHOG_KEY|ANALYTICS_SALT|ORACLE_DEPLOY_KEY|'
    r'VAPID_PRIVATE_KEY|VAPID_PUBLIC_KEY|GOOGLE_CLIENT_SECRET|GOOGLE_CLIENT_ID|'
    r'SMTP_PASS(?:WORD)?|MAIL_PASS(?:WORD)?|PGPASSWORD|POSTGRES_PASSWORD|'
    r'DB_PASSWORD|API_KEY|SECRET_KEY|ACCESS_TOKEN|REFRESH_TOKEN|PRIVATE_KEY|'
    r'PASSWORD|PASSWD|SECRET|TOKEN|COOKIE|SET-COOKIE|AUTHORIZATION'
    r')\b(\s*[:=]\s*)([^\s,;]+(?:\s+[^\s,;]+)?)'
)
_AUTH_HEADER_RE = re.compile(r'(?i)\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}')
_KNOWN_TOKEN_RE = re.compile(r'\b(?:phc_[A-Za-z0-9]{12,}|phx_[A-Za-z0-9]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|sk_[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})\b')
_EMAIL_RE = re.compile(r'\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b')
_PHONE_RE = re.compile(r'(?<!\w)(?:\+\d{1,3}[\s.-]?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}|05\d[\s.-]?\d{3}[\s.-]?\d{4}|9665\d{8})(?!\w)')
_IPV4_RE = re.compile(r'\b(?:\d{1,3}\.){3}\d{1,3}\b')
_IPV6_RE = re.compile(r'(?<![A-Za-z0-9:])(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{0,4}(?![A-Za-z0-9:])|(?<![A-Za-z0-9:])(?:[0-9a-fA-F]{1,4}:){1,6}:(?:[0-9a-fA-F]{1,4}:){0,5}[0-9a-fA-F]{1,4}(?![A-Za-z0-9:])|(?<![A-Za-z0-9:])::(?:[0-9a-fA-F]{1,4}:){0,5}[0-9a-fA-F]{1,4}(?![A-Za-z0-9:])')
_UUID_RE = re.compile(r'\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b')
_ARABIC_RE = re.compile(r'[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+(?:\s+[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+)*')
_SQL_DATA_RE = re.compile(r'(?i)^\s*(?:INSERT\s+INTO\s+\S+.*VALUES\s*\(|COPY\s+\S+.*FROM\s+stdin).*$')
_PG_ROLE_QUOTED_RE = re.compile(r'(?i)\brole\s+"[^"\n]+"')
_PG_GRANT_TO_RE = re.compile(r'(?i)\b(GRANT\s+[^;\n]*?\s+TO|REVOKE\s+[^;\n]*?\s+FROM|OWNER\s+TO)\s+("?[^\s;,"]+"?)')
_BASE64_KEY_RE = re.compile(r'(?<![A-Za-z0-9/_-])[A-Za-z0-9+/]{40,}={1,2}(?![A-Za-z0-9/_-])')


def _pseudonym(value, salt):
    digest = hashlib.sha256((salt + ':' + value.lower()).encode('utf-8')).hexdigest()[:8]
    return 'id-' + digest


def scrub_line(line, salt='qorbaa-sre'):
    """Scrub a single line so no PII, secrets, raw SQL rows, or Arabic text survive."""
    if not isinstance(line, str):
        line = str(line)
    text = _ANSI_RE.sub('', line)
    text = _CTRL_RE.sub(' ', text).strip()
    if not text:
        return ''
    if _SQL_DATA_RE.match(text):
        return '[REDACTED_SQL_DATA]'
    text = _PEM_RE.sub('[REDACTED_KEY]', text)
    if 'BEGIN ' in text and 'PRIVATE KEY' in text or 'END ' in text and 'PRIVATE KEY' in text:
        return '[REDACTED_KEY]'
    text = _CONN_RE.sub('[REDACTED_URL]', text)
    text = _AUTH_HEADER_RE.sub(lambda m: m.group(1) + ' [REDACTED_TOKEN]', text)
    text = _SECRET_KV_RE.sub(lambda m: m.group(1) + m.group(2) + '[REDACTED]', text)
    text = _KNOWN_TOKEN_RE.sub('[REDACTED_TOKEN]', text)
    text = _BASE64_KEY_RE.sub('[REDACTED_SECRET]', text)
    text = _EMAIL_RE.sub('[REDACTED_EMAIL]', text)
    text = _PHONE_RE.sub('[REDACTED_PHONE]', text)
    text = _UUID_RE.sub(lambda m: _pseudonym(m.group(0), salt), text)
    text = _IPV4_RE.sub('[REDACTED_IP]', text)
    text = _IPV6_RE.sub('[REDACTED_IP]', text)
    text = _PG_ROLE_QUOTED_RE.sub('role "[REDACTED_ROLE]"', text)
    text = _PG_GRANT_TO_RE.sub(lambda m: m.group(1) + ' [REDACTED_ROLE]', text)
    text = _ARABIC_RE.sub('[REDACTED_ARABIC]', text)
    if len(text) > MAX_LINE_LENGTH:
        text = text[:MAX_LINE_LENGTH - 3] + '...'
    return text


def scrub_lines(lines, max_lines=DEFAULT_MAX_LINES, max_chars=DEFAULT_MAX_CHARS, salt='qorbaa-sre'):
    """Scrub and bound a list of log lines."""
    result = []
    total = 0
    for raw in lines:
        cleaned = scrub_line(raw, salt=salt)
        if not cleaned:
            continue
        if len(result) >= max_lines or total + len(cleaned) > max_chars:
            break
        result.append(cleaned)
        total += len(cleaned)
    return result


_SIGNAL_RE = re.compile(
    r'(?i)(?:\berror\b|\bfail(?:ed|ure)?\b|\bexception\b|pg_restore:|psql:|'
    r'STAGE:|RUN:|PASS:|UPGRADE STOPPED:|WARNING:|AssertionError|RuntimeError|'
    r'CalledProcessError|PermissionError|Insufficient space|does not exist|exit code)'
)


def extract_relevant_lines(raw_text, max_lines=20, max_chars=DEFAULT_MAX_CHARS, salt='qorbaa-sre'):
    """Select the highest-signal diagnostic lines from a log and scrub every one."""
    if not raw_text:
        return []
    raw_text = _PEM_RE.sub('[REDACTED_KEY]', raw_text)
    all_lines = [ln for ln in raw_text.splitlines() if ln.strip()]
    if not all_lines:
        return []
    picked = []
    seen = set()
    for ln in all_lines:
        if _SIGNAL_RE.search(ln):
            if ln not in seen:
                picked.append(ln)
                seen.add(ln)
    # Always include the last few lines for context if space remains.
    tail = all_lines[-6:]
    for ln in tail:
        if ln not in seen:
            picked.append(ln)
            seen.add(ln)
    # Keep the most recent relevant lines if there are too many.
    if len(picked) > max_lines:
        picked = picked[-max_lines:]
    return scrub_lines(picked, max_lines=max_lines, max_chars=max_chars, salt=salt)


def classify_deploy_failure(stage, exception_name, stage_log_text='', job_log_text=''):
    """Deterministically classify a deployment failure stage and error class."""
    stage = (stage or '').strip() or 'unknown'
    exception_name = (exception_name or '').strip() or 'UnknownError'
    combined = (stage_log_text or '') + '\n' + (job_log_text or '')
    low = combined.lower()

    if stage == 'isolated-restore' or 'pg_restore:' in low:
        if re.search(r'role\s+"[^"]+"\s+does not exist', combined, re.IGNORECASE) or (
            ('grant ' in low or 'revoke ' in low or 'acl' in low) and 'does not exist' in low
        ):
            return {
                'stage': stage if stage != 'unknown' else 'isolated-restore',
                'error_class': 'pg_restore_missing_role',
                'summary': 'Isolated database restore failed because archive privilege/ACL statements reference a PostgreSQL role absent in the isolated container.',
                'remediation_hint': 'Inspect isolated pg_restore flags (such as --no-privileges) and prepare a reviewed PR; production database was not modified.',
                'owner_approval_required': False,
            }
        return {
            'stage': stage if stage != 'unknown' else 'isolated-restore',
            'error_class': 'pg_restore_error',
            'summary': 'Isolated database restore failed while restoring the pre-upgrade dump into the disposable PostgreSQL container.',
            'remediation_hint': 'Inspect scrubbed excerpt and verify backup archive compatibility before retrying deployment.',
            'owner_approval_required': False,
        }

    if stage == 'storage-preflight' or 'insufficient space for deployment' in low:
        return {
            'stage': stage if stage != 'unknown' else 'storage-preflight',
            'error_class': 'storage_insufficient',
            'summary': 'Deployment stopped at storage preflight due to insufficient free disk space.',
            'remediation_hint': 'Check storage-status and review retained images or VM disk capacity with the owner.',
            'owner_approval_required': True,
        }

    if stage == 'rollback-images' or 'no rollback image' in low:
        return {
            'stage': stage if stage != 'unknown' else 'rollback-images',
            'error_class': 'rollback_image_missing',
            'summary': 'Deployment stopped before building because the live rollback image pair is missing or unverified.',
            'remediation_hint': 'Owner must run review-rollback on Oracle to record a verified rollback pair.',
            'owner_approval_required': True,
        }

    if stage.startswith('build-'):
        return {
            'stage': stage,
            'error_class': 'docker_build_error',
            'summary': f'ARM64 container image build failed during stage {stage}.',
            'remediation_hint': 'Review scrubbed build excerpt and fix Dockerfile/code via PR.',
            'owner_approval_required': False,
        }

    if stage in ('restore-migrate-to-016', 'browser-migrate', 'live-migrations'):
        return {
            'stage': stage,
            'error_class': 'migration_error',
            'summary': f'Database migration step failed during stage {stage}.',
            'remediation_hint': 'Review scrubbed migration excerpt; live migration failures require owner coordination.',
            'owner_approval_required': stage == 'live-migrations',
        }

    if stage in ('all-workspace-tests', 'founding-100000', 'real-browser'):
        return {
            'stage': stage,
            'error_class': 'test_failure',
            'summary': f'Isolated verification failed during stage {stage}.',
            'remediation_hint': 'Review scrubbed test output and fix failing tests via PR.',
            'owner_approval_required': False,
        }

    if stage == 'old-image-compatibility':
        return {
            'stage': stage,
            'error_class': 'rollback_compatibility_failed',
            'summary': 'Pinned previous API image failed compatibility readiness check against the upgraded schema.',
            'remediation_hint': 'Ensure new migrations remain backwards-compatible with the currently running API image.',
            'owner_approval_required': False,
        }

    if stage in ('isolated-database', 'browser-api'):
        return {
            'stage': stage,
            'error_class': 'isolated_readiness_failed',
            'summary': f'Disposable verification environment failed readiness during stage {stage}.',
            'remediation_hint': 'Inspect scrubbed excerpt for container startup or readiness timeout details.',
            'owner_approval_required': False,
        }

    if stage == 'smoke':
        return {
            'stage': stage,
            'error_class': 'smoke_check_failed',
            'summary': 'Post-switch direct/edge smoke verification failed; automatic rollback was triggered.',
            'remediation_hint': 'Check service-status and scrubbed excerpt to diagnose endpoint or readiness regression.',
            'owner_approval_required': False,
        }

    if stage == 'switch':
        return {
            'stage': stage,
            'error_class': 'switch_failed',
            'summary': 'Live container or Caddy switch failed; automatic rollback was triggered.',
            'remediation_hint': 'Check service-status and coordinate with the owner before retrying deployment.',
            'owner_approval_required': True,
        }

    if exception_name == 'BlockingIOError' or 'lock' in low and 'busy' in low:
        return {
            'stage': stage,
            'error_class': 'deploy_lock_busy',
            'summary': 'Another deployment or storage maintenance lock was active on Oracle.',
            'remediation_hint': 'Wait for the active operation to complete and check status before retrying.',
            'owner_approval_required': False,
        }

    return {
        'stage': stage,
        'error_class': 'unknown_failure',
        'summary': f'Deployment failed at stage {stage} ({exception_name}).',
        'remediation_hint': 'Inspect scrubbed excerpt and escalate to owner if root cause is unclear.',
        'owner_approval_required': True,
    }
