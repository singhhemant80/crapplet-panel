"use client";
import { useEffect } from "react";

declare global {
  interface Window {
    crappletTrackPurchase?: (id: string, value: number, currency: string) => void;
  }
}

const SRC = "/tracking.js?v=1"; // public-site/tracking.js
const key = (invoiceId: string) => `ads-new-order:${invoiceId}`;

function load(): Promise<void> {
  if (window.crappletTrackPurchase) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.onload = () => res();
    s.onerror = () => rej(new Error("tracking blocked"));
    document.head.appendChild(s);
  });
}

/** Google tag on the order pages. Not used on sign-in / password pages. */
export function AdsTag() {
  useEffect(() => { load().catch(() => {}); }, []);
  return null;
}

/** Checkout calls this: only new orders are counted, never renewals or wallet top-ups. */
export function markNewOrder(invoiceId: string) {
  try { localStorage.setItem(key(invoiceId), "1"); } catch { /* storage blocked */ }
}

/** Counts the order once its invoice is paid (amounts are in paise / cents). */
export function trackPaidOrder(invoiceId: string, totalMinor: number, currency: string) {
  try {
    if (!localStorage.getItem(key(invoiceId))) return;
    localStorage.removeItem(key(invoiceId));
  } catch { return; }
  load().then(() => window.crappletTrackPurchase?.(invoiceId, totalMinor / 100, currency)).catch(() => {});
}
