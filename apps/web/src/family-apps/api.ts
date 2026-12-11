import { ApiError } from '../auth/api';

export interface FamilyAppBranding {
  name: string;
  shortName: string;
  description: string;
  themeColor: string;
  backgroundColor: string;
  secondaryColor?: string;
  theme: number | string;
  logoMode: 'name' | 'symbol' | 'upload';
  symbol?: number;
  logoDataUrl?: string | null;
  welcome?: string;
  inviteText?: string;
  inviteMessage?: string;
  notifName?: string;
  cover?: number;
}

export interface FamilyAppPublic {
  id: string;
  subdomainLabel: string;
  coBranded: boolean;
  mandatoryPush: boolean;
  branding: FamilyAppBranding;
  hiddenModules?: string[];
}

export interface FamilyAppDraft {
  id: string;
  kinGroupId: string;
  subdomainLabel: string;
  addressLocked: boolean;
  status: 'draft' | 'published' | 'suspended' | 'retired';
  coBranded: boolean;
  mandatoryPush: boolean;
  branding: FamilyAppBranding;
  hiddenModules: string[];
  entitlementState: string;
  publishedRevisionId: string | null;
  hasUnpublishedDraft: boolean;
}

export interface FamilyAppRevision {
  id: string;
  version: number;
  snapshot: {
    branding?: FamilyAppBranding;
    coBranded?: boolean;
    mandatoryPush?: boolean;
    hiddenModules?: string[];
  };
  createdAt: string;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string }).error ?? 'unknown');
  return body as T;
}

export async function getHostApp(): Promise<FamilyAppPublic | null> {
  try {
    return await req<FamilyAppPublic>('/api/family-apps/by-host');
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return null;
    return null;
  }
}

export const getDraft = (groupId: string) =>
  req<FamilyAppDraft | null>(`/api/family-apps/${encodeURIComponent(groupId)}/draft`);

export const saveDraft = (groupId: string, body: Record<string, unknown>) =>
  req<FamilyAppDraft>(`/api/family-apps/${encodeURIComponent(groupId)}/draft`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });

export const publishApp = (groupId: string) =>
  req<{ appId: string; version: number; revisionId: string }>(
    `/api/family-apps/${encodeURIComponent(groupId)}/publish`,
    { method: 'POST' },
  );

export const getRevisions = (groupId: string) =>
  req<FamilyAppRevision[]>(`/api/family-apps/${encodeURIComponent(groupId)}/revisions`);

export const rollbackRevision = (groupId: string, version: number) =>
  req<FamilyAppDraft>(
    `/api/family-apps/${encodeURIComponent(groupId)}/rollback/${version}`,
    { method: 'POST' },
  );

export interface FamilyAnnouncementDto {
  id: string;
  body: string;
  recipientCount: number;
  createdAt: string;
}

export const getAnnouncements = (groupId: string) =>
  req<FamilyAnnouncementDto[]>(`/api/family-apps/${encodeURIComponent(groupId)}/announcements`);

export const createAnnouncement = (groupId: string, body: string) =>
  req<FamilyAnnouncementDto>(`/api/family-apps/${encodeURIComponent(groupId)}/announcements`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });

export const recordAppSignal = (
  appId: string,
  signal: 'install_accepted' | 'appinstalled' | 'standalone_launch' | 'member_exposure',
) =>
  req<{ firstInstallAt: string | null; firstExposedAt: string | null }>(
    `/api/family-apps/${encodeURIComponent(appId)}/signal`,
    { method: 'POST', body: JSON.stringify({ signal }) },
  );

export interface SuppressedMetric {
  suppressed: boolean;
  value: number | null;
}

export interface FamilyAppAnalyticsDto {
  windowDays: number;
  inviteOpens: SuppressedMetric;
  installs: SuppressedMetric;
  onboardingComplete: SuppressedMetric;
}

export const getAppAnalytics = (groupId: string) =>
  req<FamilyAppAnalyticsDto>(`/api/family-apps/${encodeURIComponent(groupId)}/analytics`);

export const recordAppMetric = (appId: string, kind: 'invite_open' | 'install' | 'onboarding_complete') =>
  req<{ ok: boolean }>(`/api/family-apps/${encodeURIComponent(appId)}/metric`, {
    method: 'POST',
    body: JSON.stringify({ kind }),
  });
