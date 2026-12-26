import { apiBase } from './config';

export type Role = 'admin' | 'technician';
export type Session = { token: string; username: string; role: Role };
export type IncidentStatus = 'open' | 'acknowledged' | 'resolved';
export type Measurement = { id: number; temp: number; hum: number; created_at: string };
export type Incident = {
  id: number; title: string; status: IncidentStatus; reading: number;
  measurement: Measurement; created_at: string;
  acknowledged_at: string | null; acknowledged_by: string | null;
  resolved_at: string | null; resolved_by: string | null;
};
export type Comment = { id: number; username: string; text: string; created_at: string };
export type Event = { id: number; username: string | null; action: string; detail: string; created_at: string };
export type Detail = Incident & { comments: Comment[]; events: Event[] };
export type Notice = { id: number; incident: number; seen: boolean; created_at: string };
export type Action = 'acknowledge' | 'resolve' | 'comment';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, token?: string, body?: object): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(apiBase() + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: 'Token ' + token } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
    });
    if (response.status === 204) return undefined as T;
    let json: any;
    try { json = await response.json(); } catch { /* proxy response */ }
    if (!response.ok) throw new ApiError(response.status, json?.detail || 'Erreur HTTP ' + response.status);
    if (json === undefined) throw new Error('Réponse serveur invalide.');
    return json as T;
  } finally { clearTimeout(timer); }
}
