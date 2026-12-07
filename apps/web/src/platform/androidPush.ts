import { Capacitor, registerPlugin } from '@capacitor/core';
import { isStoreBuild } from './buildTarget';
import { invalidateAndroidPushSession } from './androidPushSession';

type Permission = 'granted' | 'prompt' | 'denied';
type Registration = { permission: 'granted'; token: string; binding: string } | { permission: 'denied' };

export const androidPush = registerPlugin<{
  status(): Promise<{ configured: boolean; permission: Permission; binding: string }>;
  enable(): Promise<Registration>;
  refresh(): Promise<Registration>;
  activate(options: { binding: string }): Promise<void>;
  clear(): Promise<void>;
}>('QurbaPush');

export function hasAndroidPushBridge(): boolean {
  return isStoreBuild && Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('QurbaPush');
}

export async function clearAndroidPush(): Promise<void> {
  if (hasAndroidPushBridge()) {
    invalidateAndroidPushSession();
    await androidPush.clear().catch(() => undefined);
  }
}

export function androidPushDestination(input: string, origin: string): string | null {
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  const protocol = origin === 'https://qorbaa.com' ? 'qorbaa:' : 'qorbaa-preview:';
  if (url.protocol !== protocol || url.host !== 'push' || url.username || url.password || url.search || url.hash) return null;
  return url.pathname === '/inbox' ? '/inbox' : url.pathname === '/test' ? '/notifications' : null;
}
