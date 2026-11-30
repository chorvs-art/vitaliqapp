/**
 * "Export what your account stores" (FR-19, NFR-13): everything the VITALIQ server holds about the
 * signed-in person, from GET /v1/me/export, saved as JSON and handed to the share sheet.
 *
 * The on-device CSV export (csv.ts) stays as it is: it works offline and matches the screen. This
 * one covers what only the server has (uploads, server findings, consents, sharing, audit). The
 * access token is read at call time and used only in the Authorization header. The file goes to
 * the cache directory and nothing reads it back.
 */
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { API_BASE_URL } from '@/api/config';
import { requireSupabase, supabaseConfigured } from '@/lib/supabase';

export type AccountExportResult =
  | { ok: true; uri: string; bytes: number }
  | { ok: false; reason: 'not_configured' | 'signed_out' | 'rejected' | 'rate_limited' | 'unavailable'; message: string };

const TIMEOUT_MS = 60_000;

export async function exportAccountData(): Promise<AccountExportResult> {
  if (!API_BASE_URL || !supabaseConfigured) {
    return { ok: false, reason: 'not_configured', message: 'This build is not connected to the VITALIQ server.' };
  }
  const session = (await requireSupabase().auth.getSession()).data.session;
  if (!session) return { ok: false, reason: 'signed_out', message: 'Sign in to export what your account stores.' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let body: string;
  try {
    const res = await fetch(`${API_BASE_URL}/v1/me/export`, {
      headers: { Authorization: `Bearer ${session.access_token}`, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (res.status === 401) return { ok: false, reason: 'rejected', message: 'Your sign-in has expired. Sign in again and retry.' };
    if (res.status === 429) {
      return { ok: false, reason: 'rate_limited', message: 'You can export 5 times a day. Try again tomorrow.' };
    }
    if (res.status !== 200) return { ok: false, reason: 'unavailable', message: 'The server could not prepare your export. Try again later.' };
    body = await res.text();
  } catch {
    return { ok: false, reason: 'unavailable', message: 'Could not reach the VITALIQ server. Check your connection.' };
  } finally {
    clearTimeout(timer);
  }

  try {
    const stamp = new Date().toISOString().slice(0, 10);
    const file = new File(Paths.cache, `vitaliq-account-${stamp}.json`);
    file.create({ overwrite: true });
    await file.write(body);
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(file.uri, {
        dialogTitle: 'Export what your VITALIQ account stores',
        mimeType: 'application/json',
        UTI: 'public.json',
      });
    }
    return { ok: true, uri: file.uri, bytes: body.length };
  } catch (e) {
    return { ok: false, reason: 'unavailable', message: e instanceof Error ? e.message : 'Saving the export failed.' };
  }
}
