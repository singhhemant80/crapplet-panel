"use client";
/**
 * Colocation / dedicated servers: IPs + network, BMC (iDRAC / iLO / IPMI) login, live power draw,
 * hardware inventory and power control. `AdminServerMgmt` for staff, `ClientServerMgmt` for customers.
 */
import { useEffect, useRef, useState } from "react";
import { api, date } from "@/lib/api";
import { Button, Card, Copy, Field, Icon, Input, Modal, Select, Toggle, cx, toast } from "@/components/ui";

const BMC_TYPES: [string, string][] = [["idrac", "Dell iDRAC"], ["ilo", "HPE iLO"], ["supermicro", "Supermicro IPMI"], ["redfish", "Other (Redfish)"]];
const POWER_ACTIONS: { type: string; label: string; icon: string; tone: string; confirm?: string }[] = [
  { type: "On", label: "Power on", icon: "power_settings_new", tone: "text-emerald-700" },
  { type: "GracefulRestart", label: "Restart", icon: "restart_alt", tone: "text-sky-700", confirm: "Restart the server? The operating system is asked to restart cleanly." },
  { type: "GracefulShutdown", label: "Shut down", icon: "power_off", tone: "text-amber-700", confirm: "Shut down the server? The operating system is asked to shut down cleanly." },
  { type: "ForceRestart", label: "Force restart", icon: "bolt", tone: "text-rose-700", confirm: "Force-restart the server now? Like pressing reset — unsaved data is lost." },
  { type: "ForceOff", label: "Force off", icon: "power", tone: "text-rose-700", confirm: "Cut power to the server now? Like pulling the plug — unsaved data is lost." },
];

const TONES: Record<string, string> = { green: "bg-emerald-50 text-emerald-700 ring-emerald-200", slate: "bg-slate-100 text-slate-600 ring-slate-200", rose: "bg-rose-50 text-rose-700 ring-rose-200", amber: "bg-amber-50 text-amber-700 ring-amber-200", purple: "bg-primary-soft text-primary-dark ring-[#e6dcf8]" };
const Badge = ({ tone, children }: { tone: keyof typeof TONES; children: React.ReactNode }) => <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset", TONES[tone])}>{children}</span>;
const ok = (h?: string | null) => !h || h === "OK";
const w = (v?: number | null) => (v === null || v === undefined ? "—" : `${Math.round(v)} W`);

/** live power: polls every 10 s while the page is open */
export function PowerPanel({ path, actionPath, plannedW, canPower, title = "Live power" }: { path: string; actionPath?: string; plannedW?: number | null; canPower?: boolean; title?: string }) {
  const [p, setP] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [history, setHistory] = useState<number[]>([]);
  const alive = useRef(true);
  async function load() {
    try {
      const r = await api(path);
      if (!alive.current) return;
      setP(r.power);
      setErr(null);
      if (typeof r.power?.watts === "number") setHistory((h) => [...h.slice(-59), r.power.watts]);
    } catch (e: any) {
      if (alive.current) setErr(e.message);
    }
  }
  useEffect(() => {
    alive.current = true;
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 10_000);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(a: (typeof POWER_ACTIONS)[number]) {
    if (a.confirm && !confirm(a.confirm)) return;
    setBusy(a.type);
    try {
      await api(actionPath!, { body: { type: a.type } });
      toast.success(`${a.label} sent to the server`);
      setTimeout(load, 4000);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  const pct = plannedW && p?.watts ? Math.round((p.watts / plannedW) * 100) : null;
  const on = p?.powerState === "On";
  const max = Math.max(...history, 1);
  return (
    <Card title={title} action={p?.powerState ? <Badge tone={on ? "green" : "slate"}>{on ? "Powered on" : p.powerState === "Off" ? "Powered off" : p.powerState}</Badge> : undefined}>
      {err && !p ? (
        <p className="text-sm text-rose-600">{err}</p>
      ) : !p ? (
        <p className="text-sm text-mute">Reading the server…</p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-mute">Drawing now</div>
              <div className="text-4xl font-extrabold tabular-nums text-ink">{p.watts ?? "—"}<span className="ml-1 text-lg text-mute">W</span></div>
              {typeof p.watts === "number" && <div className="text-xs text-mute">≈ {((p.watts * 24 * 30) / 1000).toFixed(0)} kWh a month at this rate</div>}
            </div>
            {[["Average", p.averageWatts], ["Lowest", p.minWatts], ["Peak", p.maxWatts]].map(([l, v]) => (v !== null && v !== undefined ? (
              <div key={l as string}><div className="text-[11px] font-bold uppercase tracking-wider text-mute">{l}{p.intervalMin ? ` · ${p.intervalMin >= 60 ? `${p.intervalMin / 60} h` : `${p.intervalMin} min`}` : ""}</div><div className="text-xl font-extrabold tabular-nums text-ink">{w(v as number)}</div></div>
            ) : null))}
            {p.inletC != null && <div><div className="text-[11px] font-bold uppercase tracking-wider text-mute">Inlet temp</div><div className="text-xl font-extrabold tabular-nums text-ink">{p.inletC}°C</div></div>}
            {p.cpuMaxC != null && <div><div className="text-[11px] font-bold uppercase tracking-wider text-mute">Hottest CPU</div><div className={cx("text-xl font-extrabold tabular-nums", p.cpuMaxC >= 85 ? "text-rose-600" : "text-ink")}>{p.cpuMaxC}°C</div></div>}
          </div>
          {plannedW ? (
            <div>
              <div className="mb-1 flex justify-between text-xs"><span className="font-semibold text-slate-600">Of the {plannedW} W in the plan</span><span className={cx("font-bold", (pct ?? 0) > 100 ? "text-rose-600" : (pct ?? 0) > 85 ? "text-amber-600" : "text-emerald-700")}>{pct ?? 0}%</span></div>
              <div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><div className={cx("h-full rounded-full", (pct ?? 0) > 100 ? "bg-rose-500" : (pct ?? 0) > 85 ? "bg-amber-500" : "bg-emerald-500")} style={{ width: `${Math.min(100, pct ?? 0)}%` }} /></div>
              {(pct ?? 0) > 100 && <p className="mt-1 text-xs font-semibold text-rose-600">Over the power included in the plan.</p>}
            </div>
          ) : null}
          {history.length > 1 && (
            <div>
              <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-mute">Since this page opened</div>
              <div className="flex h-12 items-end gap-0.5">{history.map((v, i) => <div key={i} title={`${v} W`} className="flex-1 rounded-t bg-primary/70" style={{ height: `${Math.max(4, (v / max) * 100)}%` }} />)}</div>
            </div>
          )}
          {p.supplies?.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {p.supplies.map((s: any) => (
                <div key={s.name} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm">
                  <span className="flex items-center gap-2 font-semibold text-ink"><Icon name="electrical_services" className={cx("text-[18px]", ok(s.health) ? "text-emerald-600" : "text-rose-600")} />{s.name}{!ok(s.health) && <Badge tone="rose">{s.health}</Badge>}</span>
                  <span className="text-xs tabular-nums text-mute">{w(s.inputWatts ?? s.outputWatts)}{s.voltage ? ` · ${s.voltage} V` : ""}{s.capacityWatts ? ` · ${s.capacityWatts} W PSU` : ""}</span>
                </div>
              ))}
            </div>
          )}
          {err && <p className="text-xs text-amber-700">Last refresh failed: {err}</p>}
          <div className="text-[11px] text-mute">Updated {new Date(p.at).toLocaleTimeString("en-IN")} · refreshes every 10 s</div>
        </div>
      )}
      {canPower && actionPath && (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
          {POWER_ACTIONS.filter((a) => (on ? a.type !== "On" : a.type === "On" || !p)).map((a) => (
            <Button key={a.type} variant="outline" size="sm" icon={a.icon} loading={busy === a.type} onClick={() => act(a)} className={a.tone}>{a.label}</Button>
          ))}
        </div>
      )}
    </Card>
  );
}

/** what the BMC reported about the hardware */
export function HardwarePanel({ hw, onRefresh, refreshing }: { hw: any; onRefresh?: () => void; refreshing?: boolean }) {
  return (
    <Card title="Server hardware" action={onRefresh ? <Button size="sm" variant="outline" icon="sync" loading={refreshing} onClick={onRefresh}>{hw ? "Refresh" : "Fetch from BMC"}</Button> : undefined}>
      {!hw ? (
        <p className="text-sm text-mute">{onRefresh ? "Not read yet — fetch it from the server's BMC." : "Hardware details aren't available yet."}</p>
      ) : (
        <div className="space-y-4 text-sm">
          <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
            {[
              ["Server", [hw.manufacturer, hw.model].filter(Boolean).join(" ") || "—"],
              ["Service tag / serial", [hw.serviceTag, hw.serial].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ") || "—"],
              ["Processors", hw.cpu?.model ? `${hw.cpu.count ?? 1} × ${hw.cpu.model.replace(/\(R\)|\(TM\)|CPU /g, "").replace(/\s+/g, " ")}` : "—"],
              ["Cores / threads", hw.cpu?.cores ? `${hw.cpu.cores} cores · ${hw.cpu.threads ?? "—"} threads` : hw.cpu?.threads ? `${hw.cpu.threads} threads` : "—"],
              ["Memory", hw.memory?.totalGb ? `${hw.memory.totalGb} GB${hw.memory.modules?.length ? ` (${hw.memory.modules.length} × ${hw.memory.modules[0].sizeGb} GB ${hw.memory.modules[0].type ?? ""}${hw.memory.modules[0].speedMhz ? ` ${hw.memory.modules[0].speedMhz} MHz` : ""})` : ""}` : "—"],
              ["BIOS", hw.biosVersion ?? "—"],
              ["Health", hw.health ?? "—"],
              ["Remote management", hw.bmc ? `${hw.bmc.model ?? ""} firmware ${hw.bmc.firmware ?? "—"}`.trim() : "—"],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 border-b border-line/60 py-1.5"><span className="text-mute">{k}</span><span className={cx("text-right font-semibold", k === "Health" && !ok(v) ? "text-rose-600" : "text-ink")}>{v}</span></div>
            ))}
          </div>
          {hw.disks?.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-mute">Disks{hw.controllers?.[0]?.name ? ` · ${hw.controllers.map((c: any) => c.model ?? c.name).join(", ")}` : ""}</div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {hw.disks.map((d: any, i: number) => (
                  <div key={i} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5">
                    <span className="truncate"><b className="text-ink">{d.sizeGb >= 1000 ? `${(d.sizeGb / 1000).toFixed(d.sizeGb % 1000 ? 2 : 0)} TB` : `${d.sizeGb ?? "?"} GB`}</b> <span className="text-mute">{[d.media, d.protocol, d.model].filter(Boolean).join(" · ")}</span></span>
                    {!ok(d.health) && <Badge tone="rose">{d.health}</Badge>}
                  </div>
                ))}
              </div>
            </div>
          )}
          {hw.nics?.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-mute">Network ports</div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {hw.nics.map((n: any, i: number) => (
                  <div key={i} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-xs">
                    <span className="truncate font-semibold text-ink">{n.name}</span>
                    <span className="shrink-0 font-mono text-mute">{n.mac ?? ""}{n.speedMbps ? ` · ${n.speedMbps >= 1000 ? `${n.speedMbps / 1000} Gbps` : `${n.speedMbps} Mbps`}` : ""}{n.link ? ` · ${n.link === "LinkUp" ? "up" : "down"}` : ""}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="text-[11px] text-mute">Read from the BMC {date(hw.at, true)}</div>
        </div>
      )}
    </Card>
  );
}

function NetRows({ n }: { n: any }) {
  const rows = [["Gateway", n?.gateway], ["Netmask / prefix", n?.netmask], ["VLAN", n?.vlan], ["DNS", n?.dns], ["IPv6", n?.ipv6], ["IPv6 gateway", n?.ipv6Gateway]].filter(([, v]) => v);
  if (!rows.length && !n?.notes) return null;
  return (
    <div className="mt-3 grid gap-x-8 sm:grid-cols-2">
      {rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3 border-b border-line/60 py-1.5 text-sm"><span className="text-mute">{k}</span><span className="flex items-center gap-1 font-mono font-semibold text-ink">{v}<Copy text={v as string} /></span></div>)}
      {n?.notes && <p className="col-span-full mt-2 text-sm text-slate-600">{n.notes}</p>}
    </div>
  );
}

// ───────────────────────── staff ─────────────────────────

export function AdminServerMgmt({ s, onSaved }: { s: any; onSaved: () => void }) {
  const cfg = s.config ?? {};
  const b = cfg.bmc ?? {};
  const [bmc, setBmc] = useState<any>({ type: b.type ?? "idrac", address: b.address ?? "", port: b.port ?? "", username: b.username ?? "root", password: "", shareLogin: !!b.shareLogin, customerPower: !!b.customerPower });
  const [net, setNet] = useState<any>({ gateway: "", netmask: "", vlan: "", dns: "", ipv6: "", ipv6Gateway: "", notes: "", ...(cfg.network ?? {}) });
  const [newIp, setNewIp] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [hw, setHw] = useState<any>(cfg.hardware ?? null);
  const [login, setLogin] = useState<{ username: string; password: string | null } | null>(null);
  // the saved BMC / readings changed (saved, removed, re-read) → show what's saved now, not what this page first loaded
  useEffect(() => setHw(cfg.hardware ?? null), [cfg.hardware?.at, b.address, b.port, b.username, b.type]); // eslint-disable-line react-hooks/exhaustive-deps
  const bmcKey = `${b.address}|${b.port ?? ""}|${b.username}|${b.type}`;
  const plannedW = Number(s.product.moduleConfig?.colo?.powerW) || Number(cfg.equipment?.powerW) || null;
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const saveBmc = () => run("bmc", async () => {
    await api(`/admin/services/${s.id}/bmc`, { method: "PUT", body: { type: bmc.type, address: bmc.address.trim(), port: bmc.port ? Number(bmc.port) : null, username: bmc.username.trim(), ...(bmc.password ? { password: bmc.password } : {}), shareLogin: bmc.shareLogin, customerPower: bmc.customerPower } });
    setBmc({ ...bmc, password: "" });
    setHw(null);
    toast.success("BMC saved — click Fetch from BMC to read this server's hardware");
    onSaved();
  });
  const removeBmc = () => run("bmc", async () => {
    if (!confirm("Remove the BMC details from this service? Its hardware and power readings are cleared too.")) return;
    await api(`/admin/services/${s.id}/bmc`, { method: "PUT", body: { address: "", username: "", password: null, shareLogin: false, customerPower: false } });
    setBmc({ type: "idrac", address: "", port: "", username: "root", password: "", shareLogin: false, customerPower: false });
    setHw(null);
    toast.success("BMC removed");
    onSaved();
  });
  const test = () => run("test", async () => {
    const r = await api(`/admin/services/${s.id}/bmc/test`, { body: {} });
    toast.success(`Connected — ${r.model ?? "server"} · power ${String(r.powerState ?? "unknown").toLowerCase()}${r.redfish ? ` · Redfish ${r.redfish}` : ""}`);
  });
  const fetchHw = () => run("hw", async () => {
    const r = await api(`/admin/services/${s.id}/bmc/hardware`, { body: {} });
    setHw(r.hardware);
    toast.success("Hardware details updated");
  });
  const addIp = () => run("ip", async () => {
    await api(`/admin/services/${s.id}/ips`, { body: { address: newIp.trim() } });
    setNewIp("");
    toast.success("IP added");
    onSaved();
  });
  const ipAction = (ip: any, what: "primary" | "remove") => run(`ip-${ip.id}`, async () => {
    if (what === "remove" && !confirm(`Remove ${ip.address} from this service?${ip.subnetId ? " It goes back to IP Management (quarantined)." : ""}`)) return;
    await api(`/admin/services/${s.id}/ips/${ip.id}${what === "primary" ? "/primary" : ""}`, { method: what === "primary" ? "POST" : "DELETE", ...(what === "primary" ? { body: {} } : {}) });
    onSaved();
  });
  const saveNet = () => run("net", async () => {
    await api(`/admin/services/${s.id}/network`, { method: "PUT", body: net });
    toast.success("Network details saved");
    onSaved();
  });
  const showLogin = () => run("login", async () => setLogin(await api(`/admin/services/${s.id}/bmc/login`)));

  return (
    <div className="space-y-6">
      <Card title="IP addresses & network">
        <div className="space-y-2">
          {s.ips.length === 0 && <p className="text-sm text-mute">No IPs on this service yet.</p>}
          {s.ips.map((ip: any) => (
            <div key={ip.id ?? ip.address} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
              <span className="flex items-center gap-2 font-mono text-sm font-semibold text-ink">{ip.address}<Copy text={ip.address} />{ip.isPrimary && <Badge tone="purple">Primary</Badge>}{ip.stale && <Badge tone="amber">last known</Badge>}</span>
              {ip.id && !ip.stale && (
                <span className="flex gap-3 text-xs font-bold">
                  {!ip.isPrimary && <button className="text-primary-dark" disabled={!!busy} onClick={() => ipAction(ip, "primary")}>Make primary</button>}
                  <button className="text-rose-600" disabled={!!busy} onClick={() => ipAction(ip, "remove")}>Remove</button>
                </span>
              )}
            </div>
          ))}
          <div className="flex gap-2 pt-1">
            <Input value={newIp} onChange={(e) => setNewIp(e.target.value)} placeholder="Add an IP, e.g. 103.10.20.30" className="font-mono" onKeyDown={(e) => e.key === "Enter" && newIp.trim() && addIp()} />
            <Button icon="add" variant="outline" loading={busy === "ip"} disabled={!newIp.trim()} onClick={addIp}>Add</Button>
          </div>
          <p className="text-xs text-mute">A free IP from IP Management is allocated to this service; any other address is added as the customer's own.</p>
        </div>
        <div className="mt-5 grid gap-3 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Gateway"><Input className="font-mono" value={net.gateway} onChange={(e) => setNet({ ...net, gateway: e.target.value })} placeholder="103.10.20.1" /></Field>
          <Field label="Netmask / prefix"><Input className="font-mono" value={net.netmask} onChange={(e) => setNet({ ...net, netmask: e.target.value })} placeholder="255.255.255.0 or /24" /></Field>
          <Field label="VLAN"><Input value={net.vlan} onChange={(e) => setNet({ ...net, vlan: e.target.value })} placeholder="e.g. 120" /></Field>
          <Field label="DNS servers"><Input className="font-mono" value={net.dns} onChange={(e) => setNet({ ...net, dns: e.target.value })} placeholder="1.1.1.1, 8.8.8.8" /></Field>
          <Field label="IPv6 range"><Input className="font-mono" value={net.ipv6} onChange={(e) => setNet({ ...net, ipv6: e.target.value })} placeholder="2401:…::/64" /></Field>
          <Field label="IPv6 gateway"><Input className="font-mono" value={net.ipv6Gateway} onChange={(e) => setNet({ ...net, ipv6Gateway: e.target.value })} /></Field>
          <Field label="Notes for the customer" className="sm:col-span-2 lg:col-span-3"><Input value={net.notes} maxLength={500} onChange={(e) => setNet({ ...net, notes: e.target.value })} placeholder="e.g. Bond eth0+eth1 (LACP), MTU 1500" /></Field>
        </div>
        <div className="mt-3 flex justify-end"><Button icon="save" loading={busy === "net"} onClick={saveNet}>Save network details</Button></div>
      </Card>

      <Card title="Remote management (BMC)">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Type"><Select value={bmc.type} onChange={(e) => setBmc({ ...bmc, type: e.target.value })}>{BMC_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          <Field label="BMC IP / hostname"><Input className="font-mono" value={bmc.address} onChange={(e) => setBmc({ ...bmc, address: e.target.value })} placeholder="10.10.1.20" /></Field>
          <Field label="HTTPS port" hint="Leave empty for 443"><Input type="number" value={bmc.port} onChange={(e) => setBmc({ ...bmc, port: e.target.value })} placeholder="443" /></Field>
          <Field label="Username"><Input value={bmc.username} onChange={(e) => setBmc({ ...bmc, username: e.target.value })} placeholder="root" /></Field>
          <Field label="Password" hint={b.hasPassword ? "Saved — leave empty to keep it" : "Stored encrypted"}><Input type="password" value={bmc.password} onChange={(e) => setBmc({ ...bmc, password: e.target.value })} placeholder={b.hasPassword ? "••••••••" : ""} autoComplete="new-password" /></Field>
        </div>
        <div className="mt-3 flex flex-wrap gap-4">
            {b.address && <a href={`https://${b.address}${b.port && b.port !== 443 ? `:${b.port}` : ""}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-bold text-primary-dark hover:underline">Open console <Icon name="open_in_new" className="text-[16px]" /></a>}
            {b.hasPassword && <button className="text-sm font-bold text-primary-dark hover:underline" onClick={showLogin}>Show login</button>}
          </div>
        <div className="mt-3 space-y-2">
          <Toggle checked={bmc.shareLogin} onChange={(v) => setBmc({ ...bmc, shareLogin: v })} label="Show the BMC address and login to the customer" />
          <Toggle checked={bmc.customerPower} onChange={(v) => setBmc({ ...bmc, customerPower: v })} label="Let the customer power the server on / off / restart" />
        </div>
        <p className="mt-3 text-xs text-mute">Works with Redfish (iDRAC 8/9, iLO 4 2.30+ / 5 / 6, Supermicro X10+, Lenovo XCC). The panel server must be able to reach the BMC address — usually over the management network or a VPN.</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {b.address && <Button variant="ghost" icon="delete" className="!text-rose-600" disabled={!!busy} onClick={removeBmc}>Remove BMC</Button>}
          {b.address && <Button variant="outline" icon="lan" loading={busy === "test"} onClick={test}>Test connection</Button>}
          <Button icon="save" loading={busy === "bmc"} onClick={saveBmc}>Save BMC</Button>
        </div>
      </Card>

      {b.address && b.hasPassword && <PowerPanel key={bmcKey} path={`/admin/services/${s.id}/bmc/power`} actionPath={`/admin/services/${s.id}/bmc/power-action`} plannedW={plannedW} canPower />}
      {b.address && b.hasPassword && <HardwarePanel hw={hw} onRefresh={fetchHw} refreshing={busy === "hw"} />}

      <Modal open={!!login} onClose={() => setLogin(null)} title="BMC login">
        {login && (
          <div className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-mute">Username</span><span className="flex items-center gap-1 font-mono font-semibold">{login.username}<Copy text={login.username} /></span></div>
            <div className="flex justify-between"><span className="text-mute">Password</span><span className="flex items-center gap-1 font-mono font-semibold">{login.password ?? "—"}{login.password && <Copy text={login.password} />}</span></div>
            <p className="pt-2 text-xs text-mute">Viewing the password is recorded in the activity log.</p>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ───────────────────────── customer ─────────────────────────

export function ClientServerMgmt({ svc }: { svc: any }) {
  const m = svc.mgmt ?? {};
  const [login, setLogin] = useState<{ username: string; password: string | null } | null>(null);
  const active = svc.status === "ACTIVE";
  const plannedW = Number(svc.colo?.specs?.powerW) || null;
  if (!m.bmc && !m.hardware && !m.network) return null;
  return (
    <div className="space-y-6">
      {m.network && (
        <Card title="Network">
          <NetRows n={m.network} />
        </Card>
      )}
      {m.bmc && active && <PowerPanel title="Power" path={`/client/services/${svc.id}/bmc/power`} actionPath={`/client/services/${svc.id}/bmc/power-action`} plannedW={plannedW} canPower={m.bmc.customerPower} />}
      {m.bmc?.address && active && (
        <Card title={`Remote management · ${m.bmc.label}`}>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between gap-3"><span className="text-mute">Address</span><span className="flex items-center gap-1 font-mono font-semibold text-ink">{m.bmc.address}{m.bmc.port && m.bmc.port !== 443 ? `:${m.bmc.port}` : ""}<Copy text={m.bmc.address} /></span></div>
            <div className="flex justify-between gap-3"><span className="text-mute">Username</span><span className="flex items-center gap-1 font-mono font-semibold text-ink">{m.bmc.username}<Copy text={m.bmc.username} /></span></div>
            <div className="flex justify-between gap-3"><span className="text-mute">Password</span>{login ? <span className="flex items-center gap-1 font-mono font-semibold text-ink">{login.password ?? "—"}{login.password && <Copy text={login.password} />}</span> : <button className="font-bold text-primary-dark hover:underline" onClick={() => api(`/client/services/${svc.id}/bmc/login`).then(setLogin, (e) => toast.error(e.message))}>Show password</button>}</div>
            <p className="pt-1 text-xs text-mute">Reachable over the management network / VPN given by our team.</p>
          </div>
        </Card>
      )}
      {m.hardware && <HardwarePanel hw={m.hardware} />}
    </div>
  );
}
