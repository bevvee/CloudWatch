import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { api } from './api';
import { installationId } from './session';

export const CHANNEL_ID = 'coldwatch-alerts-v1';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true,
      shouldPlaySound: true, shouldSetBadge: false,
    }),
  });
}

function canNotify(permissions: Notifications.NotificationPermissionsStatus) {
  if (Platform.OS === 'ios') {
    return permissions.ios?.status === Notifications.IosAuthorizationStatus.AUTHORIZED
      && permissions.ios?.allowsSound !== false
      && permissions.ios?.allowsAlert !== false;
  }
  return permissions.granted;
}

function timeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Service de notifications indisponible. Réessayez.')), ms);
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}

export async function registerPushDevice(
  token: string,
  askPermission: boolean,
  stillActive: () => boolean,
): Promise<'registered' | 'denied' | 'unsupported'> {
  if (Platform.OS === 'web') return 'unsupported';
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Alertes ColdWatch',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'alarm.wav',
      vibrationPattern: [0, 500, 300, 500],
    });
  }
  const id = await installationId();
  let permissions = await Notifications.getPermissionsAsync();
  if (!canNotify(permissions) && askPermission && permissions.canAskAgain) {
    permissions = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: true, allowBadge: true },
    });
  }
  if (!stillActive()) return 'unsupported';
  if (!canNotify(permissions)) {
    // Don't leave a previously registered device linked when permission is denied.
    await api('/api/mobile/push-device/unregister', token, { installation_id: id });
    return 'denied';
  }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (typeof projectId !== 'string' || !projectId) throw new Error('Projet Expo EAS non configuré.');
  const pushToken = (await timeout(Notifications.getExpoPushTokenAsync({ projectId }), 20000)).data;
  if (!stillActive()) return 'unsupported';
  await api('/api/mobile/push-device', token, { push_token: pushToken, installation_id: id });
  return 'registered';
}

export async function clearDeliveredNotifications() {
  if (Platform.OS === 'web') return;
  await Promise.allSettled([
    Notifications.dismissAllNotificationsAsync(),
    Notifications.clearLastNotificationResponseAsync(),
  ]);
}
