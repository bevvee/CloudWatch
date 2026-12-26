// Only a public, nonsecret HTTPS API URL is embedded in the application.
export function apiBase(): string {
  const url = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[^\s/]+(?:\/[^\s]*)?$/.test(url)) {
    throw new Error('Configurez EXPO_PUBLIC_API_URL avec une URL HTTPS valide.');
  }
  return url;
}
