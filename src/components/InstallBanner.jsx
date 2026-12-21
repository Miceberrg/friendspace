import { isNativeApp } from '../lib/native';
import { useEffect, useState } from 'react';
import { APP_NAME } from '../config';

// "Install Friendspace" banner on the home feed.
// Android / PC Chrome & Edge: a real Install button (the browser's install offer is caught early in main.jsx).
// iPhone / iPad Safari: there is no install button, so we explain Share → Add to Home Screen.
// Hidden once installed, or for 30 days after tapping "Not now".

const KEY = 'fs-install-dismissed';
const isInstalled = () => isNativeApp || window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export default function InstallBanner() {
  const [offer, setOffer] = useState(() => window.__installOffer ?? null);
  const [hidden, setHidden] = useState(() => isInstalled() || Date.now() < Number(localStorage.getItem(KEY) || 0));

  useEffect(() => {
    const onOffer = () => setOffer(window.__installOffer);
    const onInstalled = () => setHidden(true);
    window.addEventListener('fs-install-offer', onOffer);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('fs-install-offer', onOffer);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (hidden || (!offer && !isIos())) return null;

  const dismiss = () => {
    localStorage.setItem(KEY, String(Date.now() + 30 * 24 * 60 * 60 * 1000));
    setHidden(true);
  };
  const install = async () => {
    offer.prompt();
    const { outcome } = await offer.userChoice;
    window.__installOffer = null;
    setOffer(null);
    if (outcome === 'accepted') setHidden(true);
  };

  return (
    <div className="install-banner card">
      <img src="/icon-192.png" alt="" width="44" height="44" />
      <div className="install-text">
        <strong>Install {APP_NAME}</strong>
        {offer ? (
          <span className="muted small">Open it like a normal app, with notifications.</span>
        ) : (
          <span className="muted small">
            Tap <strong>Share</strong> <span aria-hidden="true">⬆️</span> then <strong>Add to Home Screen</strong>, and
            open {APP_NAME} from your home screen.
          </span>
        )}
      </div>
      <div className="install-actions">
        {offer && <button className="btn small primary" onClick={install}>Install</button>}
        <button className="btn small" onClick={dismiss}>Not now</button>
      </div>
    </div>
  );
}
