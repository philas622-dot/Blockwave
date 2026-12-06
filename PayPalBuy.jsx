import { useEffect, useRef, useState } from "react";
import { base44 } from "@/api/base44Client";

const CLIENT_ID = import.meta.env.VITE_PAYPAL_CLIENT_ID; // public client id only. Never put the secret here.

function loadSdk() {
  if (window.paypal) return Promise.resolve(window.paypal);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = `https://www.paypal.com/sdk/js?client-id=${CLIENT_ID}&currency=USD&intent=capture`;
    s.onload = () => resolve(window.paypal);
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

export default function PayPalBuy({ bundleId, onDone }) {
  const ref = useRef(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    let buttons, dead = false;
    loadSdk()
      .then((pp) => {
        if (dead || !ref.current) return;
        buttons = pp.Buttons({
          style: { layout: "horizontal", height: 36, tagline: false },
          createOrder: async () => (await base44.functions.invoke("paypalCreateOrder", { bundle_id: bundleId })).data.order_id,
          onApprove: async (data) => {
            try {
              await base44.functions.invoke("paypalCaptureOrder", { order_id: data.orderID });
              setMsg("Purchase complete.");
              onDone?.(); // refresh the profile here
            } catch {
              setMsg("Payment received. Your items can take a minute to appear.");
            }
          },
          onError: () => setMsg("The payment did not go through."),
        });
        buttons.render(ref.current);
      })
      .catch(() => setMsg("PayPal could not load."));
    return () => { dead = true; buttons?.close?.(); };
  }, [bundleId]);

  return (
    <div>
      <div ref={ref} />
      {msg && <p role="status" className="mt-1 text-xs text-white/60">{msg}</p>}
    </div>
  );
}
