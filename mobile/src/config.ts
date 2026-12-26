export function apiBase(): string {
  const url = (process.env.EXPO_PUBLIC_API_URL ?? '')
    .trim()
    .replace(/\/+$/, '');

  if (!/^https?:\/\/[^\s/]+(?:\/[^\s]*)?$/.test(url)) {
    throw new Error(
      'Configurez EXPO_PUBLIC_API_URL avec une URL HTTP ou HTTPS valide.'
    );
  }

  return url;
}