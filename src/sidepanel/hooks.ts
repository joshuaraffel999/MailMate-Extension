import { useEffect, useState } from 'react';
import { STATUS_STALE_MS, type ActivityEntry, type Campaign, type ConnectionStatus, type ControlResponse, type Message, type ZohoStatus } from '../types';
import { getActivity, getCampaign, getSendHistory, getZohoStatus, watchKey } from '../storage/local-storage';

export interface EffectiveStatus {
  connection: ConnectionStatus;
  raw: ZohoStatus | null;
}

/** Live Zoho status with staleness applied (closed or frozen tab => not detected). */
export function useZohoStatus(): EffectiveStatus {
  const [raw, setRaw] = useState<ZohoStatus | null>(null);
  const now = useNow(2_000);
  useEffect(() => {
    void getZohoStatus().then(setRaw);
    return watchKey<ZohoStatus>('session', 'zohoStatus', (v) => setRaw(v ?? null));
  }, []);
  // A hidden Zoho tab reports itself only about once a minute, so ask the worker to check it directly.
  useEffect(() => {
    const probe = () => chrome.runtime.sendMessage({ type: 'panel:probe' } satisfies Message).catch(() => {});
    void probe();
    const t = setInterval(probe, 20_000);
    return () => clearInterval(t);
  }, []);
  if (!raw) return { connection: 'not_detected', raw: null };
  if (raw.connection !== 'session_expired' && now - raw.updatedAt > STATUS_STALE_MS) return { connection: 'not_detected', raw };
  return { connection: raw.connection, raw };
}

export function useNow(stepMs = 1_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(t);
  }, [stepMs]);
  return now;
}

/** Live campaign from storage. */
export function useCampaign(): Campaign | null {
  const [c, setC] = useState<Campaign | null>(null);
  useEffect(() => {
    void getCampaign().then(setC);
    return watchKey<Campaign>('local', 'campaign', () => void getCampaign().then(setC));
  }, []);
  return c;
}

export function useActivity(): ActivityEntry[] {
  const [a, setA] = useState<ActivityEntry[]>([]);
  useEffect(() => {
    void getActivity().then(setA);
    return watchKey<ActivityEntry[]>('local', 'activity', (v) => setA(v ?? []));
  }, []);
  return a;
}

export function useSendHistory(): number[] {
  const [h, setH] = useState<number[]>([]);
  useEffect(() => {
    void getSendHistory().then(setH);
    return watchKey<number[]>('local', 'sendHistory', (v) => setH(v ?? []));
  }, []);
  return h;
}

export async function control(type: 'panel:start' | 'panel:pause' | 'panel:resume' | 'panel:stop'): Promise<ControlResponse> {
  try {
    const msg: Message = { type };
    return ((await chrome.runtime.sendMessage(msg)) as ControlResponse) ?? { ok: false, error: 'No response.' };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

/** Sends any panel request to the worker and returns its answer. */
export async function request(msg: Message): Promise<ControlResponse> {
  try {
    return ((await chrome.runtime.sendMessage(msg)) as ControlResponse) ?? { ok: false, error: 'No response.' };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

/** Minutes with at most 2 decimals, no trailing zeros: 150 -> "2.5". */
export function fmtMinutes(sec: number): string {
  return String(Math.round((sec / 60) * 100) / 100);
}

export function formatInterval(sec: number): string {
  const m = fmtMinutes(sec);
  return `${m} minute${m === '1' ? '' : 's'}`;
}
