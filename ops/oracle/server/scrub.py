#!/usr/bin/env python3
"""Structured failure classification and defense-in-depth scrubbing for Qorbaa SRE (D-056).

Diagnostic responses use predefined, allow-listed stages, error classes, signal codes, and
static summaries rather than free-form log excerpts, so personal data and secrets are excluded
by construction rather than relying on regex scrubbing alone.
"""
import hashlib
import re

MAX_LINE_LENGTH = 220

ALLOWED_STAGES = frozenset({
    'initialization',
    'rollback-images',
    'storage-preflight',
    'build-check',
    'build-api',
    'build-web',
    'build-browser',
    'isolated-database',
    'isolated-restore',
    'restore-migrate-to-016',
    'all-workspace-tests',
    'founding-100000',
    'old-image-compatibility',
    'browser-migrate',
    'browser-api',
    'real-browser',
    'live-migrations',
    'switch',
    'smoke',
    'storage-after-deploy',
    'review-rollback',
    'complete',
    'in-progress',
    'unknown',
})

ALLOWED_ERROR_CLASSES = frozenset({
    'none',
    'pg_restore_missing_role',
    'pg_restore_error',
    'storage_insufficient',
    'rollback_image_missing',
    'docker_build_error',
    'migration_error',
    'test_failure',
    'rollback_compatibility_failed',
    'isolated_readiness_failed',
    'smoke_check_failed',
    'switch_failed',
    'deploy_lock_busy',
    'worker_crashed',
    'backup_retry_failed',
    'service_restart_failed',
    'unknown_failure',
})

ALLOWED_EXCEPTIONS = frozenset({
    'CalledProcessError',
    'RuntimeError',
    'AssertionError',
    'BlockingIOError',
    'PermissionError',
    'FileNotFoundError',
    'TimeoutExpired',
    'OSError',
    'ValueError',
    'UnknownError',
})

_ANSI_RE = re.compile(r'\x1b\[[0-9;]*[A-Za-z]')
_CTRL_RE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]')
_PEM_RE = re.compile(r'-----BEGIN [A-Z0-9 ]+-----.*?-----END [A-Z0-9 ]+-----', re.DOTALL)
_CONN_RE = re.compile(r'\b(?:postgres(?:ql)?|mysql|redis|amqps?|mongodb(?:\+srv)?|https?)://[^\s\'"<>]+:[^\s\'"<>@]+@[^\s\'"<>]+', re.IGNORECASE)
_SECRET_KV_RE = re.compile(
    r'(?i)\b('
    r'NOTES_KEY|DATABASE_URL|POSTHOG_KEY|ANALYTICS_SALT|ORACLE_DEPLOY_KEY|ORACLE_SRE_KEY|'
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


def normalize_stage(stage):
    value = (stage or '').strip()
    return value if value in ALLOWED_STAGES else 'unknown'


def normalize_exception(exception_name):
    value = (exception_name or '').strip()
    return value if value in ALLOWED_EXCEPTIONS else 'UnknownError'


def scrub_line(line, salt='qorbaa-sre'):
    """Defense-in-depth scrubber for internal audit strings (never used to export raw logs)."""
    if not isinstance(line, str):
        line = str(line)
    text = _ANSI_RE.sub('', line)
    text = _CTRL_RE.sub(' ', text).strip()
    if not text:
        return ''
    if _SQL_DATA_RE.match(text):
        return '[REDACTED_SQL_DATA]'
    text = _PEM_RE.sub('[REDACTED_KEY]', text)
    if ('BEGIN ' in text and 'PRIVATE KEY' in text) or ('END ' in text and 'PRIVATE KEY' in text):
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


_SIGNAL_PATTERNS = (
    ('pg_restore_error', re.compile(r'pg_restore:', re.IGNORECASE)),
    ('missing_role_acl', re.compile(r'role\s+"[^"]+"\s+does not exist', re.IGNORECASE)),
    ('grant_or_revoke_statement', re.compile(r'\b(?:GRANT|REVOKE)\b', re.IGNORECASE)),
    ('insufficient_disk_space', re.compile(r'insufficient space for deployment|no space left on device', re.IGNORECASE)),
    ('missing_rollback_image', re.compile(r'no rollback image|rollback .* image .* not present', re.IGNORECASE)),
    ('readiness_timeout', re.compile(r'did not become ready|readiness failed', re.IGNORECASE)),
    ('migration_failed', re.compile(r'migrate-cli\.js|schema_migration', re.IGNORECASE)),
    ('assertion_failed', re.compile(r'AssertionError', re.IGNORECASE)),
    ('lock_contention', re.compile(r'BlockingIOError|already has an active operation', re.IGNORECASE)),
    ('docker_build_failed', re.compile(r'ERROR:\s+failed to solve|build-(?:check|api|web|browser)', re.IGNORECASE)),
    ('caddy_validation_failed', re.compile(r'caddy\s+(?:adapt|validate)|Unbalanced host Caddy config', re.IGNORECASE)),
)


def extract_error_signals(stage_log_text='', job_log_text=''):
    """Return ONLY predefined enum signal codes detected in host logs (zero raw text copied)."""
    combined = (stage_log_text or '') + '\n' + (job_log_text or '')
    if not combined.strip():
        return []
    return [code for code, pattern in _SIGNAL_PATTERNS if pattern.search(combined)]


_CLASS_DETAILS = {
    'pg_restore_missing_role': (
        'Isolated database restore failed because archive privilege/ACL statements reference a PostgreSQL role absent in the isolated container.',
        'Inspect isolated pg_restore flags (such as --no-privileges) and prepare a reviewed PR; production database was not modified.',
        False,
    ),
    'pg_restore_error': (
        'Isolated database restore failed while restoring the pre-upgrade dump into the disposable PostgreSQL container.',
        'Verify backup archive compatibility and isolated restore flags via PR; production database was not modified.',
        False,
    ),
    'storage_insufficient': (
        'Deployment stopped at storage preflight due to insufficient free disk space.',
        'Check storage-status and review retained images or VM disk capacity with the owner.',
        True,
    ),
    'rollback_image_missing': (
        'Deployment stopped before building because the live rollback image pair is missing or unverified.',
        'Owner must run review-rollback on Oracle to record a verified rollback pair.',
        True,
    ),
    'docker_build_error': (
        'ARM64 container image build failed during the named build stage.',
        'Reproduce the failing build stage in CI and submit a reviewed PR.',
        False,
    ),
    'migration_error': (
        'Database migration step failed during the named migration stage.',
        'Review migration SQL ordering and compatibility; live migration failures require owner coordination.',
        False,
    ),
    'test_failure': (
        'Isolated verification failed during the named test stage.',
        'Reproduce the failing workspace, founding, or browser suite in CI and submit a reviewed PR.',
        False,
    ),
    'rollback_compatibility_failed': (
        'Pinned previous API image failed compatibility readiness check against the upgraded schema.',
        'Ensure new migrations remain backwards-compatible with the currently running API image.',
        False,
    ),
    'isolated_readiness_failed': (
        'Disposable verification environment failed readiness during the named stage.',
        'Inspect startup/readiness conditions in CI and submit a reviewed PR.',
        False,
    ),
    'smoke_check_failed': (
        'Post-switch direct/edge smoke verification failed; automatic rollback was triggered.',
        'Check service-status and reproduce endpoint/readiness regression before retrying deployment.',
        False,
    ),
    'switch_failed': (
        'Live container or Caddy switch failed; automatic rollback was triggered.',
        'Check service-status and coordinate with the owner before retrying deployment.',
        True,
    ),
    'deploy_lock_busy': (
        'Another deployment or storage maintenance lock was active on Oracle.',
        'Wait for the active operation to complete and check status before retrying.',
        False,
    ),
    'unknown_failure': (
        'Deployment failed with an unclassified host error.',
        'Verify service-status and escalate to the owner for protected host log inspection.',
        True,
    ),
}


def classify_deploy_failure(stage, exception_name, stage_log_text='', job_log_text=''):
    """Deterministically classify a deployment failure using only predefined enums and static text."""
    norm_stage = normalize_stage(stage)
    norm_exc = normalize_exception(exception_name)
    signals = extract_error_signals(stage_log_text, job_log_text)
    signal_set = set(signals)

    if norm_stage == 'isolated-restore' or 'pg_restore_error' in signal_set:
        resolved_stage = norm_stage if norm_stage != 'unknown' else 'isolated-restore'
        if 'missing_role_acl' in signal_set or ('grant_or_revoke_statement' in signal_set and 'pg_restore_error' in signal_set):
            error_class = 'pg_restore_missing_role'
        else:
            error_class = 'pg_restore_error'
    elif norm_stage == 'storage-preflight' or 'insufficient_disk_space' in signal_set:
        resolved_stage = norm_stage if norm_stage != 'unknown' else 'storage-preflight'
        error_class = 'storage_insufficient'
    elif norm_stage == 'rollback-images' or 'missing_rollback_image' in signal_set:
        resolved_stage = norm_stage if norm_stage != 'unknown' else 'rollback-images'
        error_class = 'rollback_image_missing'
    elif norm_stage.startswith('build-'):
        resolved_stage = norm_stage
        error_class = 'docker_build_error'
    elif norm_stage in ('restore-migrate-to-016', 'browser-migrate', 'live-migrations'):
        resolved_stage = norm_stage
        error_class = 'migration_error'
    elif norm_stage in ('all-workspace-tests', 'founding-100000', 'real-browser'):
        resolved_stage = norm_stage
        error_class = 'test_failure'
    elif norm_stage == 'old-image-compatibility':
        resolved_stage = norm_stage
        error_class = 'rollback_compatibility_failed'
    elif norm_stage in ('isolated-database', 'browser-api'):
        resolved_stage = norm_stage
        error_class = 'isolated_readiness_failed'
    elif norm_stage == 'smoke':
        resolved_stage = norm_stage
        error_class = 'smoke_check_failed'
    elif norm_stage == 'switch':
        resolved_stage = norm_stage
        error_class = 'switch_failed'
    elif norm_exc == 'BlockingIOError' or 'lock_contention' in signal_set:
        resolved_stage = norm_stage
        error_class = 'deploy_lock_busy'
    else:
        resolved_stage = norm_stage
        error_class = 'unknown_failure'

    summary, hint, owner_req = _CLASS_DETAILS[error_class]
    if resolved_stage == 'live-migrations':
        owner_req = True

    return {
        'stage': resolved_stage,
        'error_class': error_class,
        'exception': norm_exc,
        'error_signals': signals,
        'summary': summary,
        'remediation_hint': hint,
        'owner_approval_required': owner_req,
    }
