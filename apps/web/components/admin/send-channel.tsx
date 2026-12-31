"use client";
import { useState, type ReactNode } from "react";
import { Button, Icon, Modal, cx } from "@/components/ui";

export type Channel = "whatsapp" | "email" | "both";
const CHANNELS: [Channel, string, string, string][] = [
  ["whatsapp", "WhatsApp only", "chat", "No email is sent"],
  ["email", "Email only", "mail", "No WhatsApp is sent"],
  ["both", "WhatsApp and email", "forward_to_inbox", "Customers without a mobile number still get the email"],
];

/** Pick where a message goes. */
export function ChannelPicker({ value, onChange }: { value: Channel; onChange: (c: Channel) => void }) {
  return (
    <div className="space-y-2">
      {CHANNELS.map(([k, title, icon, text]) => (
        <label key={k} className={cx("flex cursor-pointer items-center gap-3 rounded-xl border p-3", value === k ? "border-primary bg-primary-tint" : "border-line")}>
          <input type="radio" name="channel" className="accent-primary" checked={value === k} onChange={() => onChange(k)} />
          <Icon name={icon} className="text-[20px] text-primary-dark" />
          <span><b className="text-sm">{title}</b><span className="block text-xs text-mute">{text}</span></span>
        </label>
      ))}
    </div>
  );
}

/** Asks "WhatsApp, email or both?" and then sends. */
export function SendChannelModal({ open, title, text, onClose, onSend }: { open: boolean; title: string; text?: ReactNode; onClose: () => void; onSend: (c: Channel) => Promise<void> }) {
  const [channel, setChannel] = useState<Channel>("whatsapp");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title={title}>
      {text && <p className="mb-3 text-sm text-mute">{text}</p>}
      <ChannelPicker value={channel} onChange={setChannel} />
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button icon="send" loading={busy} onClick={async () => { setBusy(true); try { await onSend(channel); } finally { setBusy(false); } }}>Send</Button>
      </div>
    </Modal>
  );
}

/** "WhatsApp: 78 · Email: 81 · WhatsApp skipped: 3 (No valid mobile number)" */
export function sentSummary(sent: { email: number; whatsapp: number; whatsappSkipped: Record<string, number> }) {
  const skipped = Object.entries(sent.whatsappSkipped ?? {});
  return [
    sent.whatsapp && `WhatsApp: ${sent.whatsapp}`,
    sent.email && `Email: ${sent.email}`,
    skipped.length && `WhatsApp skipped: ${skipped.map(([why, n]) => `${n} (${why})`).join(", ")}`,
  ].filter(Boolean).join(" · ") || "Nothing sent";
}
