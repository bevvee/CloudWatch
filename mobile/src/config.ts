export type Settings = { server: string; topic: string; token: string };
export const defaults: Settings = { server: 'https://ntfy.sh', topic: 'replace-with-long-private-topic', token: '' };
export function streamUrl(s: Settings) { return `${s.server.replace(/\/$/, '')}/${encodeURIComponent(s.topic)}/sse`; }
