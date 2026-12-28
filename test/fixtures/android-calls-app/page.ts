// The page of the calls fixture's site: which page is open, and what the phone answers, in words the check reads.
import { askForMissedCallNotifications, canRing, openRingingSetting, ringingDevice, ringingPermissions, startCalls } from '../../../tauri/calls';

const line = (id: string) => {
  const found = document.getElementById(id) ?? document.body.appendChild(Object.assign(document.createElement('p'), { id }));
  return (text: string) => void (found.textContent = text);
};
const button = (words: string, press: () => unknown) =>
  document.body.appendChild(Object.assign(document.createElement('button'), { textContent: words, onclick: press }));

const page = line('page');
const allowed = line('allowed');
const device = line('device');
page('Page ' + location.pathname);

const readAllowed = async () => {
  const now = await ringingPermissions();
  allowed(`Notifications ${now?.notifications}, full screen ${now?.fullScreen}, rings ${await canRing()}`);
};
document.addEventListener('visibilitychange', () => void readAllowed());
button('Ask for notifications', async () => (await askForMissedCallNotifications(), await readAllowed()));
button('Notifications setting', () => openRingingSetting('notifications'));
button('Full screen setting', () => openRingingSetting('fullScreen'));

startCalls({ open: (address) => page('Page ' + address) });
void readAllowed();
void ringingDevice().then((phone) => device('Device ' + JSON.stringify(phone)));
