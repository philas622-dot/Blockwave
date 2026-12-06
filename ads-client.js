// Browser side of the rewarded-ad flow. Grant the reward only when showRewarded() resolves true.
const providers = {
  // Native wrapper (Capacitor or Cordova AdMob plugin): pass the nonce as server-side-verification custom data.
  // The bridge name below is a placeholder; use your plugin's real call.
  admob: (nonce) => window.AdMobBridge.showRewarded({ customData: nonce }),
  // AdSense H5 Games Ads. It has no server callback, so views cannot be verified. Use low-value rewards only
  // and start the server with TRUST_CLIENT_ADS=1.
  adsense: (nonce) => new Promise((resolve) => {
    let viewed = false;
    window.adBreak({ type: 'reward', name: 'reward', beforeReward: (show) => show(), adViewed: () => (viewed = true),
      adDismissed: () => {}, adBreakDone: () => resolve(viewed) });
  }),
};

export async function showRewarded(kind, { api = '/api', provider = window.ADS_PROVIDER } = {}) {
  const post = (path, data) => fetch(api + path, { method: 'POST', credentials: 'include',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }).then((r) => r.json());
  const { nonce } = await post('/ads/nonce', { kind });
  if (!nonce || !(await providers[provider](nonce))) return false;
  for (let i = 0; i < 6; i++) { // the network callback can land a moment after the ad closes
    const r = await post('/ads/claim', { nonce, viewed: provider === 'adsense' });
    if (r.ok) return true;
    if (r.error !== 'not_ready') return false;
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  return false;
}
