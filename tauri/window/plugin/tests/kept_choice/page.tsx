// The page tests/kept_choice.rs opens in a real window, on the page half as an app's site has it: its title says it
// listens, then each menu item it heard, in order.
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useWindowMenu } from '../../../index';

const heard = (item: string) => {
  document.title += `, ${item}`;
};

function Page() {
  // Ahead of the menu's hooks, whose effects run after it.
  useEffect(() => {
    document.title = 'listening';
  }, []);
  useWindowMenu('settings', () => heard('settings'));
  useWindowMenu('sign-out', () => heard('sign-out'));
  return null;
}

createRoot(document.getElementById('root')!).render(<Page />);
