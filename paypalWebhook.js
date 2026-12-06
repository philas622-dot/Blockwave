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
    const raw = await req.text();
    const h = (n) => req.headers.get(n);
    const v = await fetch(`${API}/v1/notifications/verify-webhook-signature`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await ppToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        auth_algo: h('paypal-auth-algo'), cert_url: h('paypal-cert-url'), transmission_id: h('paypal-transmission-id'),
        transmission_sig: h('paypal-transmission-sig'), transmission_time: h('paypal-transmission-time'),
        webhook_id: Deno.env.get('PAYPAL_WEBHOOK_ID'), webhook_event: JSON.parse(raw),
      }),
    });
    if ((await v.json()).verification_status !== 'SUCCESS') return new Response('bad signature', { status: 400 });

    const ev = JSON.parse(raw);
    const db = createClientFromRequest(req).asServiceRole.entities;

    if (ev.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
      const orderId = ev.resource?.supplementary_data?.related_ids?.order_id;
      const [pending] = await db.PendingCheckout.filter({ checkout_id: orderId });
      if (pending && ev.resource.amount?.value === (pending.amount_cents / 100).toFixed(2) && ev.resource.amount?.currency_code === 'USD')
        await credit(db, pending, ev.resource.id);
    }

    if (ev.event_type === 'PAYMENT.CAPTURE.REFUNDED') {
      const capId = ev.resource?.links?.find((l) => l.rel === 'up')?.href?.split('/').pop();
      const [purchase] = capId ? await db.Purchase.filter({ payment_id: capId }) : [];
      if (purchase && purchase.status !== 'refunded') {
        await db.Purchase.update(purchase.id, { status: 'refunded' });
        const p = await db.PlayerProfile.get(purchase.profile_id);
        await db.PlayerProfile.update(p.id, { coins: Math.max(0, (p.coins || 0) - purchase.coins_granted), gems: Math.max(0, (p.gems || 0) - purchase.gems_granted) });
      }
    }
    return new Response('ok');
  } catch (e) { console.error(e); return new Response('error', { status: 500 }); } // PayPal retries on non-2xx
});
