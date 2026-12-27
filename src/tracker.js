// Location sources: native background service (Android), browser geolocation, or simulator.
import { Capacitor, registerPlugin } from '@capacitor/core';
import config from './config.js';

const BG = registerPlugin('BackgroundGeolocation');
let watchId = null, webId = null;

export const isNative = () => Capacitor.isNativePlatform();

export async function start(onPoint, onError, opts = {}) {
  if (isNative()) {
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      await LocalNotifications.requestPermissions(); // Android 13+: needed for the tracking notification
    } catch (e) { /* not fatal */ }
    watchId = await BG.addWatcher({
      backgroundTitle: `${config.name} is recording your trips`,
      backgroundMessage: 'Tap to open your travel diary. Pause anytime in the app.',
      requestPermissions: true, stale: false, distanceFilter: opts.distanceFilter ?? 15,
    }, (loc, err) => {
      if (err) {
        if (err.code === 'NOT_AUTHORIZED') onError?.('permission');
        else onError?.(err.message || String(err));
        return;
      }
      onPoint({ t: loc.time || Date.now(), lat: loc.latitude, lon: loc.longitude, acc: loc.accuracy, spd: loc.speed });
    });
    return 'native';
  }
  if ('geolocation' in navigator) {
    return new Promise(res => {
      webId = navigator.geolocation.watchPosition(
        p => { onPoint({ t: p.timestamp, lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, spd: p.coords.speed }); res('web'); },
        e => { onError?.(e.code === 1 ? 'permission' : e.message); res(null); },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    });
  }
  onError?.('unsupported');
  return null;
}

export async function stop() {
  if (watchId != null) { await BG.removeWatcher({ id: watchId }); watchId = null; }
  if (webId != null) { navigator.geolocation.clearWatch(webId); webId = null; }
}

export const openSettings = () => isNative() && BG.openSettings();
export const copyText = t => navigator.clipboard.writeText(t);
