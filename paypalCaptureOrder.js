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

// Grants a paid bundle once. Safe to call from both the capture call and the webhook.
async function credit(db, pending, captureId) {
  let [purchase] = await db.Purchase.filter({ checkout_id: pending.checkout_id });
  if (purchase?.credited) return false;
  purchase ??= await db.Purchase.create({
    provider: 'paypal', provider_ref: pending.checkout_id, checkout_id: pending.checkout_id, payment_id: captureId,
    buyer_user_id: pending.buyer_user_id, buyer_email: pending.buyer_email, bundle_id: pending.bundle_id,
    bundle_name: pending.bundle_name, amount: pending.amount_cents / 100, currency: 'usd', status: 'paid',
    credited: false, profile_id: pending.profile_id, coins_granted: pending.coins, gems_granted: pending.gems,
  });
  await db.Purchase.update(purchase.id, { credited: true, payment_id: captureId }); // claim first
  const p = await db.PlayerProfile.get(pending.profile_id);
  const patch = { coins: (p.coins || 0) + pending.coins, gems: (p.gems || 0) + pending.gems };
  if (pending.remove_ads) patch.remove_ads_unlocked = true;
  try {
    await db.PlayerProfile.update(p.id, patch);
  } catch (e) {
    await db.Purchase.update(purchase.id, { credited: false }); // nothing granted, so a retry may finish the job
    throw e;
  }
  for (const cur of ['coins', 'gems']) {
    if (pending[cur]) await db.CoinTransaction.create({ user_id: pending.buyer_user_id, type: 'bundle_purchase', currency: cur, amount: pending[cur], description: pending.bundle_name, balance_after: patch[cur] }).catch(console.error);
  }
  return true;
}

Deno.serve(async (req) => {
  try {
    const b44 = createClientFromRequest(req);
    const user = await b44.auth.me();
    if (!user) return Response.json({ error: 'Sign in first' }, { status: 401 });
    const { order_id } = await req.json();
    const db = b44.asServiceRole.entities;
    const [pending] = await db.PendingCheckout.filter({ checkout_id: order_id });
    if (!pending || pending.buyer_user_id !== user.id) return Response.json({ error: 'Order not found' }, { status: 404 });

    const auth = { Authorization: `Bearer ${await ppToken()}`, 'Content-Type': 'application/json' };
    await fetch(`${API}/v2/checkout/orders/${order_id}/capture`, { method: 'POST', headers: auth }); // ok if already captured
    const order = await (await fetch(`${API}/v2/checkout/orders/${order_id}`, { headers: auth })).json();
    const cap = order.purchase_units?.[0]?.payments?.captures?.[0];

    // Trust PayPal's record, never the browser: status, amount and currency must all match what we priced.
    const paid = order.status === 'COMPLETED' && cap?.status === 'COMPLETED'
      && cap.amount?.currency_code === 'USD' && cap.amount?.value === (pending.amount_cents / 100).toFixed(2);
    if (!paid) return Response.json({ error: 'Payment not completed' }, { status: 402 });

    await credit(db, pending, cap.id);
    return Response.json({ ok: true });
  } catch (e) { console.error(e); return Response.json({ error: 'Server error' }, { status: 500 }); }
});
