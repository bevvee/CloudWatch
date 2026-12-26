import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';

const tokenKey = 'coldwatch.session.token.v1';
const installKey = 'coldwatch.installation.v1';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export async function readSessionToken(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  return SecureStore.getItemAsync(tokenKey, options);
}

export async function saveSessionToken(token: string): Promise<void> {
  if (Platform.OS === 'web') return;
  await SecureStore.setItemAsync(tokenKey, token, options);
}

export async function clearSessionToken(): Promise<void> {
  if (Platform.OS === 'web') return;
  await SecureStore.deleteItemAsync(tokenKey, options);
}

let installationPromise: Promise<string> | null = null;
export function installationId(): Promise<string> {
  if (!installationPromise) {
    installationPromise = (async () => {
      const stored = await SecureStore.getItemAsync(installKey, options);
      if (stored) return stored;
      const id = randomUUID();
      await SecureStore.setItemAsync(installKey, id, options);
      return id;
    })().catch(error => { installationPromise = null; throw error; });
  }
  return installationPromise;
}
