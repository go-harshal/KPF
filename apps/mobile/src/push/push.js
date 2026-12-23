// Push messages (Firebase). A build made without google-services.json has no Firebase project: every function here then does
// nothing. A push is only a nudge; the notice list in the app is the record, so a failure here is never shown to the customer.
import { PermissionsAndroid, Platform } from 'react-native';
import { getApps } from '@react-native-firebase/app';
import {
  deleteToken,
  getInitialNotification,
  getMessaging,
  getToken,
  onNotificationOpenedApp,
  onTokenRefresh,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';

export function pushAvailable() {
  try {
    return Platform.OS === 'android' && getApps().length > 0;
  } catch {
    return false;
  }
}

/** Android 13 and later ask the person; earlier versions allow notifications from the start. */
async function allowed() {
  if (Platform.Version < 33) return true;
  const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  return answer === PermissionsAndroid.RESULTS.GRANTED;
}

/** Tells the server this phone's push address, and again whenever Google replaces it. Returns what stops the watching. */
export function startPush({ api, locale, appVersion }) {
  if (!pushAvailable()) return () => {};
  let stopped = false;
  let unwatch = () => {};
  const send = async (pushToken) => {
    if (stopped || !pushToken) return;
    await api.post('/customers/me/devices', { platform: 'ANDROID', pushToken, appVersion, locale }, { auth: 'required' });
  };
  (async () => {
    if (!(await allowed()) || stopped) return;
    const messaging = getMessaging();
    unwatch = onTokenRefresh(messaging, (token) => send(token).catch(() => {}));
    await send(await getToken(messaging));
  })().catch(() => {}); // no Google services or no network: the next start of the app tries again
  return () => {
    stopped = true;
    unwatch();
  };
}

/** Calls `open` with the link of a push the customer tapped, whether the app was closed or in the background. */
export function watchPushTaps(open) {
  if (!pushAvailable()) return () => {};
  const messaging = getMessaging();
  const follow = (message) => {
    if (typeof message?.data?.link === 'string') open(message.data.link);
  };
  getInitialNotification(messaging)
    .then(follow)
    .catch(() => {});
  return onNotificationOpenedApp(messaging, follow);
}

/** On signing out: the old push address stops working, even if the server could not be told. */
export async function forgetPushToken() {
  if (!pushAvailable()) return;
  await deleteToken(getMessaging()).catch(() => {});
}

/** Android shows the message itself while the app is away; Firebase still wants a handler to be there. */
export function registerBackgroundHandler() {
  if (pushAvailable()) setBackgroundMessageHandler(getMessaging(), async () => {});
}
