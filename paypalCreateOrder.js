import { createClientFromRequest } from 'npm:@base44/sdk@0.8.4';

const API = Deno.env.get('PAYPAL_ENV') === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
async function ppToken() {
  const r = await fetch(`${API}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + btoa(`${Deno.env.get('PAYPAL_CLIENT_ID')}:${Deno.env.get('PAYPAL_SECRET')}`), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  const j = await r.json();
  if (!r.ok) throw new Error('PayPal auth failed');
  return j.access_token;
}

// Prices live ONLY here. The browser sends a bundle id, never an amount.
const BUNDLES = {
  starter: { name: 'Starter bundle', cents: 199, coins: 500, gems: 20 },
  pro: { name: 'Wave pack', cents: 799, coins: 2500, gems: 120 },
  noads: { name: 'Remove ads', cents: 399, coins: 0, gems: 0, remove_ads: true },
};

Deno.serve(async (req) => {
  try {
    const b44 = createClientFromRequest(req);
    const user = await b44.auth.me();
    if (!user) return Response.json({ error: 'Sign in first' }, { status: 401 });
    const { bundle_id } = await req.json();
    const b = BUNDLES[bundle_id];
    if (!b) return Response.json({ error: 'Unknown bundle' }, { status: 400 });
    const db = b44.asServiceRole.entities;
    const [profile] = await db.PlayerProfile.filter({ user_id: user.id });
    if (!profile) return Response.json({ error: 'Create your profile first' }, { status: 400 });
    if (b.remove_ads && profile.remove_ads_unlocked) return Response.json({ error: 'Already owned' }, { status: 409 });

    const r = await fetch(`${API}/v2/checkout/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await ppToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{ reference_id: bundle_id, custom_id: user.id, description: b.name,
          amount: { currency_code: 'USD', value: (b.cents / 100).toFixed(2) } }],
      }),
    });
    const order = await r.json();
    if (!r.ok) { console.error(order); return Response.json({ error: 'PayPal could not start the order' }, { status: 502 }); }

    await db.PendingCheckout.create({
      checkout_id: order.id, bundle_id, bundle_name: b.name, buyer_user_id: user.id, buyer_email: user.email,
      profile_id: profile.id, amount_cents: b.cents, currency: 'usd', coins: b.coins, gems: b.gems, remove_ads: !!b.remove_ads,
    });
    return Response.json({ order_id: order.id });
  } catch (e) { console.error(e); return Response.json({ error: 'Server error' }, { status: 500 }); }
});
