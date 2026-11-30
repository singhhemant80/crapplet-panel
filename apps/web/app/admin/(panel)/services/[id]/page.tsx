"use client";
import { VirtualizorSyncAll } from "@/components/admin/virtualizor-sync-all";
import { POWER_TONE } from "@/components/power-tones";
import { ReinstallModal } from "@/components/reinstall-modal";
import { ActionTracker, pingActivity } from "@/components/action-tracker";
import { ResetPasswordModal } from "@/components/reset-password-modal";
import { OsLogo } from "@/components/os-logo";
import { NodeSelect } from "@/components/admin/node-select";
import { HypervisorSelect } from "@/components/admin/hypervisor-select";
import { blockInfo, isIpBlockService, parseCidr, serviceBlock } from "@/lib/ip-block";
import { IpHistory } from "@/components/ip-history";
import { AdminServerMgmt } from "@/components/server-mgmt";
import { RenewalPromo } from "@/components/admin/renewal-promo";
import { ChangePlanButton } from "@/components/admin/change-plan";
import { VirtualizorCheck } from "@/components/admin/virtualizor-check";
import { ProvisioningTracker } from "@/components/provisioning-tracker";
import { FailureExplain } from "@/components/failure-explain";
import { LiveBadge } from "@/components/live-state";
import { PasswordField, generatePassword, passwordProblem } from "@/components/password-field";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, CYCLES, date, invNo, money } from "@/lib/api";
import { Alert, Badge, Button, Card, Copy, Field, Icon, Input, Loading, Modal, Select, Table, Td, Textarea, Toggle, cx, toast, useApi } from "@/components/ui";

export default function AdminService() {
  const { id } = useParams<{ id: string }>();
  const { data, loading, reload } = useApi(`/admin/services/${id}`);
  const os = useApi("/admin/os-templates");
  const [live, setLive] = useState<any>(null);
  const [resetPw, setResetPw] = useState(false);
  const [reinstall, setReinstall] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const [terminating, setTerminating] = useState(false);
  useEffect(() => {
    if (["ACTIVE", "SUSPENDED"].includes(data?.service?.status) && data.service.remoteId) api(`/admin/services/${id}/live`).then((r) => setLive(r.live)).catch(() => {});
    if (data?.service) setEdit({ registrationDate: localInput(data.service.registrationDate), nextDueDate: data.service.nextDueDate?.slice(0, 10) ?? "", recurringAmount: data.service.recurringAmount / 100, billingCycle: data.service.billingCycle, hostname: data.service.hostname ?? "", overrideAutoSuspend: data.service.overrideAutoSuspend, autoRenew: data.service.autoRenew !== false, osTemplateId: data.service.osTemplateId ?? "", notes: data.service.notes ?? "", node: data.service.node ?? "", serverId: data.service.serverId ?? data.service.server?.id ?? "", remoteId: data.service.remoteId ?? "", terminationDate: localInput(data.service.terminationDate) ?? "", terminationReason: data.service.terminationReason ?? "" });
  }, [data, id]);
  if (loading || !data || !edit) return <Loading />;
  const s = data.service;
  const act = (action: string, extra: Record<string, unknown> = {}) => api(`/admin/services/${id}/action`, { body: { action, ...extra } }).then(() => { toast.success(`${action.replace("_", " ")} queued — progress is shown on this page`); pingActivity(); setTimeout(reload, 3000); }).catch((e) => toast.error(e.message));
  const isVps = s.product.provisioner === "PROXMOX" || s.product.provisioner === "VIRTUALIZOR";
  const isHosting = s.product.provisioner === "CPANEL";
  const isColo = s.product.type === "COLOCATION";
  const isIp = !isColo && isIpBlockService(s.product);
  const block = isIp ? serviceBlock(s) : null;
  const ended = ["TERMINATED", "CANCELLED"].includes(s.status);
  const primary = s.ips.find((i: any) => i.isPrimary) ?? s.ips[0];
  const days = s.nextDueDate ? Math.ceil((new Date(s.nextDueDate).getTime() - Date.now()) / 86400_000) : null;
  const ok = live && !live.error;
  const running = ok && live.state === "running";
  const custName = [s.user.firstName, s.user.lastName].filter(Boolean).join(" ") || s.user.email;
  const refreshLive = () => api(`/admin/services/${id}/live`).then((x) => setLive(x.live)).catch(() => {});
  const P = s.product;
  const facts: [string, React.ReactNode, string?][] = [
    ["Purchased", date(s.registrationDate, true), s.order ? `order ${s.order.number}` : undefined],
    ...(s.status === "SUSPENDED" ? [["Suspended", date(s.suspendedAt, true), s.suspendReason ?? undefined] as [string, React.ReactNode, string?]] : []),
    ...(["TERMINATED", "CANCELLED"].includes(s.status) ? [[s.status === "CANCELLED" ? "Cancelled" : "Terminated", date(s.terminationDate, true), s.terminationReason ?? undefined] as [string, React.ReactNode, string?]] : []),
    ["Next due", s.nextDueDate ? date(s.nextDueDate) : "—", days == null ? undefined : days < 0 ? `${-days} days overdue` : days === 0 ? "due today" : `in ${days} days`],
    ["Billing cycle", CYCLES[s.billingCycle] ?? s.billingCycle],
    ["Recurring", money(s.recurringAmount, s.currency), s.currency === "INR" ? "+ GST" : undefined],
    ["First payment", money(s.firstAmount, s.currency)],
    ["Service age", (() => { const d = Math.max(0, Math.floor((Date.now() - new Date(s.registrationDate).getTime()) / 86400_000)); return `${d} day${d === 1 ? "" : "s"}`; })(), s.terminationDate ? `ended ${date(s.terminationDate, true)}` : undefined],
  ];
  return (
    <>
      <Link href="/admin/services" className="mb-3 inline-flex items-center gap-1 text-sm font-bold text-primary-dark hover:underline"><Icon name="arrow_back" className="text-[18px]" />All services</Link>

      {/* ── header ── */}
      <section className="mb-6 overflow-hidden rounded-2xl border border-line bg-white shadow-card">
        <div className="relative bg-gradient-to-br from-[#1e0b4b] via-[#3b0f7a] to-[#6d28d9] px-4 py-5 text-white sm:px-6 sm:py-6">
          <div className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(white_1px,transparent_1px),linear-gradient(90deg,white_1px,transparent_1px)] [background-size:28px_28px]" />
          <div className="relative flex flex-wrap items-start gap-4 sm:gap-5">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-white shadow-lg sm:h-16 sm:w-16 sm:rounded-2xl [&_img]:max-h-8 sm:[&_img]:max-h-10">
              {s.osTemplate ? <OsLogo os={s.osTemplate} size={40} /> : <Icon name={isHosting ? "language" : isColo ? "shelves" : isIp ? "lan" : "dns"} className="text-[32px] text-primary-dark" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="min-w-0 break-all text-xl font-extrabold tracking-tight sm:text-2xl">{block ?? (s.hostname || P.name)}</h1>
                <span className="rounded-lg bg-white/95 px-1 py-0.5"><Badge status={s.status} /></span>
                {s.overrideAutoSuspend && <span className="rounded-md bg-amber-400/20 px-2 py-0.5 text-[11px] font-bold text-amber-200 ring-1 ring-amber-300/40">Auto-suspend off</span>}
                {s.autoRenew === false && <span className="rounded-md bg-amber-400/20 px-2 py-0.5 text-[11px] font-bold text-amber-200 ring-1 ring-amber-300/40">Auto-renew off</span>}
              </div>
              <div className="mt-1 text-sm text-white/75">{P.name}{P.group?.name ? ` · ${P.group.name}` : ""}{s.reseller ? ` · via reseller ${s.reseller.brandName}` : ""}</div>
              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] [&>*]:whitespace-nowrap">
                {primary && <span className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1 font-mono font-semibold ring-1 ring-white/15"><Icon name="lan" className="text-[16px] text-white/70" />{primary.address}<span className="[&_button]:text-white/80"><Copy text={primary.address} /></span></span>}
                <Link href={`/admin/clients/${s.user.id}`} className="inline-flex items-center gap-1.5 font-semibold hover:underline"><Icon name="person" className="text-[16px] text-white/70" />{custName}</Link>
                {s.order && <Link href={`/admin/orders/${s.order.id}`} className="inline-flex items-center gap-1.5 font-semibold hover:underline"><Icon name="shopping_bag" className="text-[16px] text-white/70" />{s.order.number}</Link>}
                {s.server && <span className="inline-flex items-center gap-1.5 text-white/80"><Icon name="dns" className="text-[16px] text-white/60" />{s.server.name}{s.nodeName || s.node ? ` · ${s.nodeName ?? s.node}` : ""}{s.remoteId ? ` · #${s.remoteId}` : ""}</span>}
              </div>
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 border-t border-white/10 pt-3 sm:w-auto sm:flex-col sm:items-end sm:border-0 sm:pt-0">
              {s.remoteId && !ended && (live ? (live.error ? <span className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-xs font-bold text-rose-100 ring-1 ring-rose-300/40">{live.error}</span> : <span className="rounded-lg bg-white/95 px-1.5 py-1"><LiveBadge state={live.state} reason={live.reason} /></span>) : <span className="rounded-lg bg-white/95 px-1.5 py-1"><LiveBadge loading /></span>)}
              {ok && live.uptimeSec > 0 && <span className="text-xs text-white/70">Up {uptime(live.uptimeSec)}</span>}
              <span className="flex-1 sm:hidden" />
              {s.product.provisioner === "VIRTUALIZOR" && s.remoteId && ["ACTIVE", "SUSPENDED"].includes(s.status) && <Link href={`/admin/services/${id}/console`} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3.5 text-[13px] font-extrabold text-primary-dark shadow-lg transition hover:bg-primary-soft"><Icon name="terminal" className="text-[18px]" />Open console</Link>}
            </div>
          </div>
        </div>
        <dl className="grid grid-cols-2 divide-line sm:grid-cols-3 xl:grid-cols-6 xl:divide-x">
          {facts.map(([l, v, sub]) => (
            <div key={l} className="border-b border-line px-5 py-4 xl:border-b-0">
              <dt className="text-[11px] font-bold uppercase tracking-wider text-mute">{l}</dt>
              <dd className="mt-1 text-[15px] font-extrabold text-ink">{v}</dd>
              {sub && <dd className={cx("text-xs", l === "Next due" && days != null && days < 0 ? "font-bold text-rose-600" : l === "Next due" && days != null && days <= 7 ? "font-bold text-amber-600" : "text-mute")}>{sub}</dd>}
            </div>
          ))}
        </dl>
      </section>

      {(isVps || isHosting) && !ended && (["PENDING", "PROVISIONING", "FAILED"].includes(s.status) || Date.now() - new Date(s.createdAt).getTime() < 86400_000) && (
        <ProvisioningTracker path={`/admin/services/${id}/provisioning`} audience="admin" hideExplain={s.status === "FAILED"} onChange={() => reload()} onRetry={() => act("create")} />
      )}
      {s.status === "FAILED" && <FailurePanel s={s} />}
      {s.status === "SUSPENDED" && <Alert tone="warn" className="mb-6"><b>Suspended</b>{s.suspendReason ? ` — ${s.suspendReason}` : ""}</Alert>}
      {["TERMINATED", "CANCELLED"].includes(s.status) && <Alert tone="info" className="mb-6"><b>{s.status === "CANCELLED" ? "Cancelled" : "Terminated"}{s.terminationDate ? ` on ${date(s.terminationDate, true)}` : ""}</b>{s.terminationReason ? ` — ${s.terminationReason}` : " — no reason recorded (add one under Billing & overrides)"}</Alert>}
      {terminating && <TerminateModal hosting={isHosting} username={s.username} onClose={() => setTerminating(false)} onConfirm={(reason) => { setTerminating(false); act("terminate", { reason }); }} />}
      {isVps && ended && <RecreatePanel s={s} onDone={reload} />}
      {(ended || (!isVps && !isHosting && ["FAILED"].includes(s.status))) && <ReactivatePanel s={s} automated={isVps || isHosting} onDone={reload} />}

      {/* ── actions ── */}
      {!ended && (
        <section className="mb-6 rounded-2xl border border-line bg-white p-4 shadow-card">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
            {(s.status === "PENDING" || s.status === "FAILED" || s.status === "PROVISIONING") && (
              <Group label={isVps || isHosting ? "Provisioning" : "Delivery"}>{isVps || isHosting ? <Button size="sm" icon="rocket_launch" onClick={() => act("create")}>{s.status === "FAILED" ? "Retry provisioning" : s.status === "PROVISIONING" ? "Re-run provisioning" : "Provision now"}</Button> : <Button size="sm" icon="check_circle" onClick={() => confirm(`Mark this ${isColo ? "colocation" : "service"} as delivered and active? The customer gets the "service active" email.`) && act("create")}>Mark as delivered (active)</Button>}</Group>
            )}
            {isVps && s.status === "ACTIVE" && (
              <>
                <Group label="Power">
                  {([["start", "play_arrow", "Start", () => act("start"), running], ["reboot", "restart_alt", "Reboot", () => act("reboot")], ["shutdown", "power_settings_new", "Shutdown", () => confirm("Shut down the server gracefully?") && act("shutdown")], ["stop", "stop", "Power off", () => confirm("Force power-off? Unsaved data may be lost.") && act("stop")], ["hard_reset", "bolt", "Hard reset", () => confirm("Hard reset: cut the power and start the server again? Unsaved data is lost.") && act("hard_reset")]] as [string, string, string, () => void, boolean?][]).map(([k, i, l, f, dis]) => (
                    <Button key={k} size="sm" variant="outline" icon={i} className={POWER_TONE[k]} disabled={dis} onClick={f}>{l}</Button>
                  ))}
                </Group>
                <Group label="Access">
                  <Button variant="outline" size="sm" icon="key" onClick={() => setResetPw(true)}>Reset password</Button>
                  <ResetPasswordModal open={resetPw} onClose={() => setResetPw(false)} windows={/windows/i.test(s.osTemplate?.family ?? s.osTemplate?.name ?? "")} onSubmit={(password) => { setResetPw(false); act("reset_password", password ? { password } : {}); }} />
                </Group>
                <Group label="Operating system">
                  <Button variant="outline" size="sm" icon="install_desktop" onClick={() => setReinstall(true)}>Reinstall</Button>
                  <ReinstallModal staff open={reinstall} onClose={() => setReinstall(false)} svc={s} onSubmit={(osId, _c, password) => { setReinstall(false); act("reinstall", { osTemplateId: osId, ...(password ? { password } : {}) }); }} />
                </Group>
              </>
            )}
            {isHosting && s.remoteId && s.status === "ACTIVE" && <Group label="Hosting"><HostingActions s={s} onDone={reload} /></Group>}
            {["ACTIVE", "SUSPENDED"].includes(s.status) && <Group label="Plan"><ChangePlanButton serviceId={s.id} onDone={() => setTimeout(reload, 800)} /></Group>}
            <div className="w-full sm:ml-auto sm:w-auto">
              <Group label="Account">
                {s.status === "ACTIVE" && <Button variant="outline" size="sm" icon="pause" onClick={() => { const reason = prompt("Suspension reason", "Suspended by administrator"); if (reason) act("suspend", { reason }); }}>Suspend</Button>}
                {s.status === "SUSPENDED" && <Button variant="secondary" size="sm" icon="play_circle" onClick={() => act("unsuspend")}>Unsuspend</Button>}
                <Button variant="danger" size="sm" icon="delete_forever" onClick={() => setTerminating(true)}>Terminate</Button>
              </Group>
            </div>
          </div>
        </section>
      )}

      {(isVps || isHosting) && <ActionTracker url={`/admin/services/${id}/activity`} onFinished={reload} className="mb-6" />}

      {/* ── live usage ── */}
      {isVps && s.remoteId && !ended && (
        <section className="mb-6 rounded-2xl border border-line bg-white shadow-card">
          <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
            <div><h3 className="text-[15px] font-extrabold text-ink">Resource usage</h3><p className="text-xs text-mute">Live from the hypervisor</p></div>
            <Button size="sm" variant="ghost" icon="refresh" onClick={() => { setLive(null); refreshLive(); }}>Refresh</Button>
          </header>
          {!live ? <div className="grid grid-cols-2 gap-3 p-4 sm:gap-4 sm:p-5 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-xl bg-slate-100" />)}</div> : live.error ? <div className="p-5"><Alert tone="error">{live.error}</Alert></div> : (
            <div className="grid grid-cols-2 gap-3 p-4 sm:gap-4 sm:p-5 xl:grid-cols-4">
              <Meter icon="developer_board" label="CPU" value={`${fmt(live.cpuPct ?? 0)}%`} sub={`${P.cpuCores ?? live.cpus ?? "?"} vCPU${live.cpuLimitMhz ? ` · ${fmt(live.cpuLimitMhz)} MHz` : ""}`} pct={live.cpuPct} />
              <Meter icon="memory" label="Memory" value={live.memUsedMb != null ? mb(live.memUsedMb) : "—"} sub={`of ${live.memTotalMb ? mb(live.memTotalMb) : P.ramMb ? mb(P.ramMb) : "?"}`} pct={live.memTotalMb ? (live.memUsedMb / live.memTotalMb) * 100 : null} />
              <Meter icon="database" label="Disk" value={live.diskUsedGb != null ? `${fmt(live.diskUsedGb)} GB` : `${live.diskTotalGb ?? P.diskGb ?? "?"} GB`} sub={live.diskUsedGb != null ? `of ${live.diskTotalGb ?? P.diskGb} GB` : "allocated"} pct={live.diskUsedGb != null && live.diskTotalGb ? (live.diskUsedGb / live.diskTotalGb) * 100 : null} />
              <Meter icon="data_usage" label="Bandwidth" value={`${fmt(live.bandwidthUsedGb ?? 0)} GB`} sub={live.bandwidthGb ? `of ${fmt(live.bandwidthGb)} GB this month` : "unmetered, this month"} pct={live.bandwidthGb ? ((live.bandwidthUsedGb ?? 0) / live.bandwidthGb) * 100 : null} />
              <Meter icon="download" label="Download" value={live.netInBps != null ? speed(live.netInBps) : live.netInMb != null ? mb(live.netInMb) : "—"} sub={live.netInBps != null ? "current speed" : "since boot"} />
              <Meter icon="upload" label="Upload" value={live.netOutBps != null ? speed(live.netOutBps) : live.netOutMb != null ? mb(live.netOutMb) : "—"} sub={live.netOutBps != null ? "current speed" : "since boot"} />
              <Meter icon="schedule" label="Uptime" value={live.uptimeSec ? uptime(live.uptimeSec) : running ? "—" : "Stopped"} sub={running ? "since last boot" : live.state ?? ""} />
              <Meter icon="lan" label="IP addresses" value={`${s.ips.length} IPv4${s.ipv6Address ? " + IPv6" : ""}`} sub={`plan includes ${P.ipv4Count || 1}`} />
            </div>
          )}
        </section>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_400px] [&>*]:min-w-0">
        <div className="space-y-6">
          {isColo ? <ColoCard s={s} onSaved={reload} /> : isIp ? <IpBlockCard s={s} onSaved={reload} /> : isHosting ? <HostingCard s={s} live={live} id={id} /> : (
            <Card title="Server details">
              <div className="grid gap-x-8 md:grid-cols-2">
                <Rows rows={[
                  ["Hypervisor", s.server ? `${s.server.name} (${s.server.type})` : "—"],
                  ["Node", <>{s.nodeName ?? s.node ?? "—"}{s.nodeName && s.node && s.nodeName !== s.node && <span className="font-normal text-mute"> (#{s.node})</span>}</>],
                  ["VPS id", s.remoteId ?? "—"],
                  ["Virtualization", s.virtType ?? P.virtType ?? "—"],
                  ["Operating system", <span className="flex items-center gap-2">{s.osTemplate && <OsLogo os={s.osTemplate} size={20} className="rounded" />}{s.osTemplate?.name ?? "—"}</span>],
                  ["Hostname", s.hostname ?? "—"],
                ]} />
                <Rows rows={[
                  ["vCPU", P.cpuCores ? `${P.cpuCores} cores` : "—"],
                  ["Memory", P.ramMb ? mb(P.ramMb) : "—"],
                  ["Disk", P.diskGb ? `${P.diskGb} GB SSD` : "—"],
                  ["Bandwidth", P.bandwidthGb ? `${fmt(P.bandwidthGb)} GB / month` : "Unmetered"],
                  ["IPv4 included", `${P.ipv4Count || 1}`],
                  ["IPv6", s.ipv6Address ? <span className="font-mono text-[12.5px]">{s.ipv6Address}</span> : "—"],
                ]} />
              </div>
              <div className="mt-5 border-t border-line pt-4">
                <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-mute">IP addresses</div>
                {s.ips.length ? (
                  <div className="overflow-x-auto rounded-xl border border-line">
                    <table className="w-full min-w-[520px] text-[13px]">
                      <thead className="bg-[#faf7ff] text-left text-[11px] font-bold uppercase tracking-wider text-mute"><tr><th className="px-3 py-2">Address</th><th className="px-3 py-2">Subnet</th><th className="px-3 py-2">Gateway</th><th className="px-3 py-2">Reverse DNS</th></tr></thead>
                      <tbody className="divide-y divide-line">
                        {s.ips.map((i: any) => (
                          <tr key={i.id}>
                            <td className="px-3 py-2"><span className="flex items-center gap-1 font-mono font-semibold text-ink">{i.address}<Copy text={i.address} />{i.isPrimary && <span className="rounded bg-primary-soft px-1.5 text-[10px] font-bold uppercase text-primary-dark">Primary</span>}</span></td>
                            <td className="px-3 py-2 font-mono text-slate-600">{i.subnet?.cidr ?? "—"}</td>
                            <td className="px-3 py-2 font-mono text-slate-600">{i.subnet?.gateway ?? "—"}</td>
                            <td className="px-3 py-2 text-slate-600">{i.rdns || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="text-sm text-mute">No IP assigned.</p>}
                {s.ipsStale && <p className="mt-2 text-xs font-semibold text-amber-700"><Icon name="history" className="mr-1 align-[-3px] text-[15px]" />Last known IPs — the panel has no current IP data for this VPS (Virtualizor not reachable or not synced yet). They update on the next successful sync.</p>}
                {ok && live.ips?.length > 0 && live.ips.join(",") !== s.ips.map((i: any) => i.address).join(",") && <p className="mt-2 text-xs font-semibold text-amber-700">Virtualizor shows {live.ips.join(", ")} — click “Sync from Virtualizor” to update this one, or <span className="inline-block align-middle"><VirtualizorSyncAll label="sync all services" variant="outline" /></span>.</p>}
              </div>
              {(s.hasPassword || s.username) && (
                <div className="mt-5 border-t border-line pt-4">
                  <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-mute">Login credentials</div>
                  <Credentials id={id} username={s.username} hasPassword={s.hasPassword} />
                </div>
              )}
              {s.product?.provisioner === "VIRTUALIZOR" && !(s.server?.type === "VIRTUALIZOR" && s.remoteId) && (
                <div className="mt-5 border-t border-line pt-4">
                  <p className="mb-2 text-xs font-semibold text-amber-700">This service isn't linked to a VPS in Virtualizor, so it can't show IPs or live status.</p>
                  <VirtualizorCheck serviceId={id} onLinked={() => { reload(); refreshLive(); }} />
                </div>
              )}
              {s.server?.type === "VIRTUALIZOR" && s.remoteId && (
                <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
                  <Button size="sm" variant="outline" icon="sync" onClick={async () => { pingActivity(); try { const r = await api(`/admin/services/${id}/virtualizor-sync`, { body: {} }); pingActivity(); toast.success(`Synced: ${r.ips.join(", ") || "no IPs"} · ${r.state}`); reload(); refreshLive(); } catch (e: any) { toast.error(e.message); } }}>Sync from Virtualizor</Button>
                  <Button size="sm" variant="outline" icon="swap_horiz" onClick={async () => { if (!confirm("Replace this VPS's IPs with free IPs from Virtualizor's pool for its node? The VPS will get new addresses — tell the customer.")) return; try { await api(`/admin/services/${id}/replace-ips`, { body: {} }); toast.success("Changing IPs — progress is shown on this page"); pingActivity(); } catch (e: any) { toast.error(e.message); } }}>Use Virtualizor's free IPs</Button>
                  <VirtualizorCheck serviceId={id} onLinked={() => { reload(); refreshLive(); }} />
                </div>
              )}
            </Card>
          )}

          {(P.features?.length > 0 || s.addons.length > 0 || Object.entries(s.config ?? {}).filter(([k, v]) => !/ip|password/i.test(k) && v !== null && v !== "" && typeof v !== "object").length > 0) && (
            <Card title="Plan features & add-ons">
              {P.features?.length > 0 && (
                <ul className="grid gap-x-6 gap-y-2 text-[13px] text-slate-700 sm:grid-cols-2">
                  {P.features.map((f: string) => <li key={f} className="flex items-start gap-2"><Icon name="check_circle" className="mt-px text-[17px] text-emerald-500" />{f}</li>)}
                </ul>
              )}
              {s.addons.length > 0 && (
                <div className={cx(P.features?.length > 0 && "mt-4 border-t border-line pt-4")}>
                  <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-mute">Add-ons</div>
                  <ul className="space-y-1.5 text-[13px]">{s.addons.map((a: any) => <li key={a.id} className="flex justify-between"><span className="font-semibold text-ink">{a.addon.name} <Badge status={a.status} /></span><span className="text-mute">{money(a.recurringAmount, s.currency)}/cycle</span></li>)}</ul>
                </div>
              )}
              {Object.entries(s.config ?? {}).filter(([k, v]) => !/ip|password/i.test(k) && v !== null && v !== "" && typeof v !== "object").length > 0 && (
                <div className="mt-4 border-t border-line pt-4">
                  <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-mute">Configurable options</div>
                  <Rows rows={Object.entries(s.config).filter(([k, v]) => !/ip|password/i.test(k) && v !== null && v !== "" && typeof v !== "object").map(([k, v]) => [k, String(v)])} />
                </div>
              )}
            </Card>
          )}

          <Card title={`Invoices (${data.invoices.length})`} pad={false}>
            {data.invoices.length ? (
              <Table head={["Invoice", "Created", "Due", "Paid", "Total", "Status"]}>
                {data.invoices.map((i: any) => <tr key={i.id}><Td><Link className="font-bold text-primary-dark" href={`/admin/invoices/${i.id}`}>{invNo(i)}</Link></Td><Td>{date(i.createdAt)}</Td><Td>{date(i.dueDate)}</Td><Td>{i.paidAt ? date(i.paidAt) : "—"}</Td><Td className="font-semibold">{money(i.total, i.currency)}</Td><Td><Badge status={i.status} /></Td></tr>)}
              </Table>
            ) : <p className="p-5 text-sm text-mute">No invoices yet.</p>}
          </Card>

          {["COLOCATION", "DEDICATED", "GPU", "CUSTOM"].includes(P.type) && <AdminServerMgmt s={s} onSaved={reload} />}
          {(isVps || isIp || isColo) && <IpHistory url={`/admin/services/${id}/ip-history`} admin />}
          <Card title="Activity log" pad={false}>
            <ul className="max-h-96 divide-y divide-[#f3effb] overflow-y-auto text-sm">
              {s.logs.map((l: any) => (
                <li key={l.id} className="flex gap-3 px-5 py-2.5">
                  <Icon name={l.success ? "check_circle" : "error"} className={cx("mt-0.5 text-[19px]", l.success ? "text-emerald-500" : "text-rose-500")} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-3"><span className="font-bold capitalize text-ink">{l.action.replace(/_/g, " ")}</span><span className="shrink-0 text-xs text-mute">{date(l.createdAt, true)}</span></div>
                    {l.explain ? (
                      <div className="mt-1 rounded-lg bg-rose-50/70 px-2.5 py-2 text-xs ring-1 ring-rose-100">
                        <div className="font-bold text-rose-800">{l.explain.title}</div>
                        <div className="mt-0.5 break-words text-rose-900">{l.explain.cause}</div>
                        <div className="mt-0.5 break-words text-slate-700"><b>What to do:</b> {l.explain.fix}</div>
                      </div>
                    ) : l.message && <div className="mt-0.5 break-words text-xs text-mute">{l.message}</div>}
                  </div>
                </li>
              ))}
              {!s.logs.length && <li className="px-5 py-4 text-mute">Nothing yet.</li>}
            </ul>
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Customer" action={<Link href={`/admin/clients/${s.user.id}`} className="text-[13px] font-bold text-primary-dark hover:underline">Open profile</Link>}>
            <div className="mb-4 flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br from-primary to-primary-dark text-sm font-extrabold text-white">{custName.split(" ").map((x: string) => x[0]).slice(0, 2).join("").toUpperCase()}</span>
              <div className="min-w-0"><div className="truncate font-extrabold text-ink">{custName}</div>{s.user.profile?.companyName && <div className="truncate text-xs text-mute">{s.user.profile.companyName}</div>}</div>
            </div>
            <Rows rows={[
              ["Email", <span className="flex items-center gap-1 break-all">{s.user.email}<Copy text={s.user.email} /></span>],
              ["Mobile", s.user.phone ? <span className="flex items-center gap-1">{s.user.phone}<Copy text={s.user.phone} /></span> : "—"],
              ["GSTIN", s.user.profile?.gstin ?? "—"],
              ["Location", [s.user.profile?.city, s.user.profile?.state, s.user.profile?.country].filter(Boolean).join(", ") || "—"],
              ["Client since", date(s.user.createdAt)],
              ["Wallet credit", money(s.user.profile?.creditBalance ?? 0, s.user.profile?.currency ?? "INR")],
            ]} />
          </Card>

          <Card title="Billing & overrides">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
              <Field label="Next due date"><Input type="date" value={edit.nextDueDate} onChange={(e) => setEdit({ ...edit, nextDueDate: e.target.value })} /></Field>
              <Field label={`Recurring (${s.currency ?? "INR"})`}><Input type="number" step="0.01" value={edit.recurringAmount} onChange={(e) => setEdit({ ...edit, recurringAmount: e.target.value })} /></Field>
              <Field label="Billing cycle"><Select value={edit.billingCycle} onChange={(e) => setEdit({ ...edit, billingCycle: e.target.value })}>{Object.entries(CYCLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
              <Field label={isColo ? "Server name" : isIp ? "Label (e.g. 162-4-12-0-25)" : "Hostname"}><Input value={edit.hostname} onChange={(e) => setEdit({ ...edit, hostname: e.target.value.toLowerCase().trim() })} /></Field>
              {isVps && (
                <Field label="Operating system" hint={s.remoteId && ["ACTIVE", "SUSPENDED"].includes(s.status) ? "Built — use Reinstall to change" : "Used on the next provisioning attempt"}>
                  <Select value={edit.osTemplateId} disabled={!!s.remoteId && ["ACTIVE", "SUSPENDED"].includes(s.status)} onChange={(e) => setEdit({ ...edit, osTemplateId: e.target.value })}>
                    {!edit.osTemplateId && <option value="">Choose…</option>}
                    {s.osTemplate && !P.osTemplates.some((x: any) => x.osTemplate.id === s.osTemplate.id) && <option value={s.osTemplate.id}>{s.osTemplate.name} (not offered)</option>}
                    {P.osTemplates.filter((x: any) => x.osTemplate.enabled).map((x: any) => <option key={x.osTemplate.id} value={x.osTemplate.id}>{x.osTemplate.name}{x.osTemplate.virtualizorVirt ? ` · ${x.osTemplate.virtualizorVirt}` : ""}</option>)}
                  </Select>
                </Field>
              )}
              {!isColo && !isIp && (P.provisioner === "VIRTUALIZOR" || P.provisioner === "PROXMOX") && (
                <HypervisorSelect type={P.provisioner} planServerIds={(P.servers ?? []).map((x: any) => x.serverId ?? x.server?.id)} value={edit.serverId} onChange={(v) => setEdit({ ...edit, serverId: v, node: "" })} disabled={!!s.remoteId && ["ACTIVE", "SUSPENDED"].includes(s.status)} hint={s.remoteId && ["ACTIVE", "SUSPENDED"].includes(s.status) ? "Built — terminate and recreate to move it" : undefined} />
              )}
              {isColo || isIp ? null : P.provisioner === "VIRTUALIZOR" ? (
                <NodeSelect serverIds={edit.serverId ? [edit.serverId] : s.server ? [s.server.id] : []} value={edit.node} onChange={(v) => setEdit({ ...edit, node: v })} disabled={!!s.remoteId && ["ACTIVE", "SUSPENDED"].includes(s.status)} hint={s.remoteId ? "Change only if it was migrated in Virtualizor" : undefined} />
              ) : (
                <Field label="Node"><Input value={edit.node} onChange={(e) => setEdit({ ...edit, node: e.target.value })} /></Field>
              )}
              {!isColo && !isIp && <Field label="VMID / VPS id"><Input value={edit.remoteId} onChange={(e) => setEdit({ ...edit, remoteId: e.target.value })} /></Field>}
              <Field label="Purchased on" className="sm:col-span-2 xl:col-span-1 2xl:col-span-2"><Input type="datetime-local" value={edit.registrationDate} onChange={(e) => setEdit({ ...edit, registrationDate: e.target.value })} /></Field>
              <div className="sm:col-span-2 xl:col-span-1 2xl:col-span-2"><Toggle checked={edit.overrideAutoSuspend} onChange={(v) => setEdit({ ...edit, overrideAutoSuspend: v })} label="Exempt from automatic suspension" /></div>
              {s.billingCycle !== "ONETIME" && <div className="sm:col-span-2 xl:col-span-1 2xl:col-span-2"><Toggle checked={edit.autoRenew} onChange={(v) => setEdit({ ...edit, autoRenew: v })} label="Auto-renew" /><p className="mt-1 text-xs text-mute">{edit.autoRenew ? "Renewals are paid from wallet credit / AutoPay." : "Renewal invoices are still sent; the customer pays them by hand."}</p></div>}
              {["TERMINATED", "CANCELLED"].includes(s.status) && <>
                <Field label={s.status === "CANCELLED" ? "Cancelled on" : "Terminated on"}><Input type="datetime-local" value={edit.terminationDate} onChange={(e) => setEdit({ ...edit, terminationDate: e.target.value })} /></Field>
                <Field label="Reason (the customer sees it)" className="sm:col-span-2 xl:col-span-1 2xl:col-span-2"><Input value={edit.terminationReason} maxLength={300} placeholder="e.g. Non-payment, Cancelled at customer's request" onChange={(e) => setEdit({ ...edit, terminationReason: e.target.value })} /></Field>
              </>}
              <Field label="Staff notes" className="sm:col-span-2 xl:col-span-1 2xl:col-span-2"><Textarea rows={3} value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
            </div>
            <Button className="mt-4 w-full" icon="save" onClick={() => api(`/admin/services/${id}`, { method: "PUT", body: { ...edit, registrationDate: edit.registrationDate && edit.registrationDate !== localInput(s.registrationDate) ? new Date(edit.registrationDate).toISOString() : undefined, serverId: (edit.serverId || null) === (s.serverId ?? s.server?.id ?? null) || !(P.provisioner === "VIRTUALIZOR" || P.provisioner === "PROXMOX") ? undefined : edit.serverId || null, osTemplateId: s.remoteId && ["ACTIVE", "SUSPENDED"].includes(s.status) ? undefined : edit.osTemplateId || null, hostname: edit.hostname || undefined, nextDueDate: edit.nextDueDate || null, recurringAmount: Math.round(Number(edit.recurringAmount) * 100), node: edit.node || null, remoteId: edit.remoteId || null, ...(["TERMINATED", "CANCELLED"].includes(s.status) ? { terminationDate: edit.terminationDate ? new Date(edit.terminationDate).toISOString() : null, terminationReason: edit.terminationReason.trim() || null } : { terminationDate: undefined, terminationReason: undefined }) } }).then((r) => { const iv = r?.invoices; toast.success(iv && iv.cancelled.length + iv.trimmed.length ? `Saved — ${iv.cancelled.length} unpaid invoice(s) cancelled${iv.trimmed.length ? `, ${iv.trimmed.length} adjusted` : ""}${iv.skipped.length ? `, ${iv.skipped.length} part-paid left for review` : ""}` : "Saved"); reload(); }).catch((e) => toast.error(e.message))}>Save changes</Button>
            <RenewalPromo s={s} onDone={reload} />
          </Card>

          <Card title="Support tickets" action={<Link href={`/admin/tickets?userId=${s.user.id}`} className="text-[13px] font-bold text-primary-dark hover:underline">All tickets</Link>} pad={false}>
            {s.tickets?.length ? (
              <ul className="divide-y divide-line">
                {s.tickets.map((t: any) => (
                  <li key={t.id}><Link href={`/admin/tickets/${t.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-primary-tint">
                    <Icon name={/cancel/i.test(t.subject) ? "cancel" : "support_agent"} className={cx("text-[20px]", /cancel/i.test(t.subject) ? "text-rose-500" : "text-primary")} />
                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-bold text-ink">#{t.number} {t.subject}</span><span className="text-xs text-mute">{date(t.createdAt)}</span></span>
                    <Badge status={t.status} />
                  </Link></li>
                ))}
              </ul>
            ) : <p className="p-5 text-sm text-mute">No tickets about this service.</p>}
          </Card>
        </div>
      </div>
    </>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-mute">{label}</div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

function Rows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="divide-y divide-line text-[13px]">
      {rows.map(([l, v]) => (
        <div key={l} className="flex items-start justify-between gap-4 py-2.5">
          <dt className="shrink-0 text-mute">{l}</dt>
          <dd className="min-w-0 text-right font-semibold text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Meter({ icon, label, value, sub, pct }: { icon: string; label: string; value: string; sub?: string; pct?: number | null }) {
  const p = pct == null || isNaN(pct) ? null : Math.max(0, Math.min(100, pct));
  return (
    <div className="min-w-0 rounded-xl border border-line p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2 text-[12px] font-bold text-mute"><span className="truncate">{label}</span><Icon name={icon} className="shrink-0 text-[19px] text-primary" /></div>
      <div className="mt-1.5 truncate text-lg font-extrabold tracking-tight text-ink sm:text-xl">{value}</div>
      <div className="text-xs text-mute">{sub}</div>
      {p != null && <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={cx("h-full rounded-full", p > 90 ? "bg-rose-500" : p > 70 ? "bg-amber-500" : "bg-gradient-to-r from-primary to-primary-dark")} style={{ width: `${Math.max(2, p)}%` }} /></div>}
    </div>
  );
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en-IN");
const mb = (v: number) => (v >= 1024 ? `${fmt(v / 1024)} GB` : `${Math.round(v)} MB`);
function speed(bps: number) {
  const b = bps * 8;
  return b >= 1e9 ? `${fmt(b / 1e9)} Gbps` : b >= 1e6 ? `${fmt(b / 1e6)} Mbps` : b >= 1e3 ? `${fmt(b / 1e3)} Kbps` : `${Math.round(b)} bps`;
}
function uptime(sec: number) {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

/** Why provisioning failed + the plan's setup checklist, so staff can fix it and retry. */
function FailurePanel({ s }: { s: any }) {
  const ready = useApi(`/admin/products/${s.product.id}/readiness`);
  const err = s.logs.find((l: any) => !l.success);
  const problems = (ready.data?.checks ?? []).filter((c: any) => c.status !== "ok");
  return (
    <div className="mb-5 overflow-hidden rounded-2xl border border-rose-200 bg-rose-50/70">
      <div className="flex gap-3 px-5 py-4">
        <Icon name="error" className="text-rose-600" />
        <div className="min-w-0 text-sm">
          <div className="font-extrabold text-rose-800">Provisioning failed{err ? ` · ${date(err.createdAt, true)}` : ""}{s.failure ? ` — ${s.failure.title}` : ""}</div>
          {s.failure ? <FailureExplain x={s.failure} compact className="mt-2" /> : <div className="mt-0.5 break-words text-rose-800">{err?.message ?? "See the log below."}</div>}
          <div className="mt-2 text-xs text-rose-700">After fixing it, click <b>Retry provisioning</b>. You can change the OS and node under “Billing &amp; overrides”.</div>
        </div>
      </div>
      {problems.length > 0 && (
        <ul className="divide-y divide-rose-100 border-t border-rose-100 bg-white/70">
          {problems.map((c: any) => (
            <li key={c.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-sm">
              <Icon name={c.status === "warn" ? "warning" : "cancel"} className={c.status === "warn" ? "text-amber-500" : "text-rose-600"} />
              <span className="font-semibold text-ink">{c.label}</span>
              <span className="min-w-0 flex-1 text-mute">{c.detail}</span>
              {c.fix && <a href={c.href ?? `/admin/products/${s.product.id}`} className="text-xs font-bold text-primary-dark hover:underline">{c.fix} →</a>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A terminated/cancelled VPS can be built again for the same order (same customer, plan and billing record). */
/** Mark an ended (or failed manual) service active again — nothing is created on any server. */
function ReactivatePanel({ s, automated, onDone }: { s: any; automated: boolean; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [due, setDue] = useState<string>(s.nextDueDate?.slice(0, 10) ?? "");
  const [restore, setRestore] = useState(true);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const ended = ["TERMINATED", "CANCELLED"].includes(s.status);
  async function go() {
    setBusy(true);
    try {
      const r = await api(`/admin/services/${s.id}/reactivate`, { body: { nextDueDate: due || null, restoreInvoices: restore, notify } });
      toast.success(`Service is active again${r.restoredInvoices.length ? ` — ${r.restoredInvoices.length} invoice(s) restored as unpaid` : ""}`);
      setOpen(false);
      onDone();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={cx("mb-6 rounded-2xl border p-5", automated ? "border-slate-200 bg-white" : "border-emerald-200 bg-emerald-50/60")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-extrabold text-ink">{automated ? "Mark active without building anything" : "Mark this service active again"}</div>
          <p className="text-sm text-slate-600">
            {automated
              ? "Only for a termination done by mistake where the server still exists — this changes the status here and doesn't create or restore anything on the server."
              : `For services you deliver by hand (like colocation): sets it back to active${ended ? ", clears the termination" : ""} and keeps the same order and billing record.`}
          </p>
        </div>
        {!open && <Button variant={automated ? "outline" : "primary"} icon="restart_alt" onClick={() => setOpen(true)}>Mark active</Button>}
      </div>
      {open && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[200px_1fr_auto] lg:items-end">
          <Field label="Next due date"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
          <div className="space-y-2 pb-1">
            {ended && <Toggle checked={restore} onChange={setRestore} label="Bring back the unpaid invoices cancelled at termination" />}
            <Toggle checked={notify} onChange={setNotify} label="Email the customer that the service is active" />
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button icon="check_circle" loading={busy} onClick={go}>Mark active</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Colocation: what the plan includes, the customer's equipment, and where it's racked (staff fill this in). */
function ColoCard({ s, onSaved }: { s: any; onSaved: () => void }) {
  const P = s.product;
  const spec = P.moduleConfig?.colo ?? {};
  const cfg = s.config ?? {};
  const [loc, setLoc] = useState<any>({ datacenter: "", rack: "", position: "", pdu: "", switchPort: "", crossConnect: "", access: "", ...(cfg.colo ?? {}) });
  const [eq, setEq] = useState<any>({ device: "", units: "", powerW: "", psus: "", serial: "", notes: "", ...(cfg.equipment ?? {}) });
  const [busy, setBusy] = useState(false);
  const n = (v: any) => (v === "" || v === null || v === undefined ? null : Number(v));
  async function save() {
    setBusy(true);
    try {
      await api(`/admin/services/${s.id}`, { method: "PUT", body: { colo: loc, equipment: { ...eq, units: n(eq.units), powerW: n(eq.powerW), psus: n(eq.psus) } } });
      toast.success("Colocation details saved");
      onSaved();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  const primary = s.ips.find((i: any) => i.isPrimary) ?? s.ips[0];
  return (
    <Card title="Colocation details">
      <div className="grid gap-x-8 md:grid-cols-2">
        <Rows rows={[
          ["Rack space", spec.rackUnits ? `${spec.rackUnits}U` : "—"],
          ["Power included", spec.powerW ? `${spec.powerW} W` : "—"],
          ["Network port", spec.portSpeed ?? "—"],
          ["Bandwidth", P.bandwidthGb ? `${fmt(P.bandwidthGb)} GB / month` : "Unmetered"],
        ]} />
        <Rows rows={[
          ["IPv4 included", `${P.ipv4Count || 1}`],
          ["Primary IP", primary ? <span className="flex items-center gap-1 font-mono">{primary.address}<Copy text={primary.address} /></span> : "—"],
          ["Cross-connects", spec.crossConnects != null ? `${spec.crossConnects}` : "—"],
          ["Remote hands", spec.remoteHands ?? "—"],
        ]} />
      </div>
      <div className="mt-5 border-t border-line pt-4">
        <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-mute">Where it's racked <span className="font-semibold normal-case tracking-normal">· shown to the customer</span></div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Data centre"><Input value={loc.datacenter} placeholder={spec.datacenter ?? "e.g. Noida DC-1"} onChange={(e) => setLoc({ ...loc, datacenter: e.target.value })} /></Field>
          <Field label="Rack / cabinet"><Input value={loc.rack} placeholder="e.g. R12" onChange={(e) => setLoc({ ...loc, rack: e.target.value })} /></Field>
          <Field label="Position (U)"><Input value={loc.position} placeholder="e.g. U21–U22" onChange={(e) => setLoc({ ...loc, position: e.target.value })} /></Field>
          <Field label="PDU / power ports"><Input value={loc.pdu} placeholder="e.g. PDU-A port 7, PDU-B port 7" onChange={(e) => setLoc({ ...loc, pdu: e.target.value })} /></Field>
          <Field label="Switch port"><Input value={loc.switchPort} placeholder="e.g. sw2 Gi1/0/14" onChange={(e) => setLoc({ ...loc, switchPort: e.target.value })} /></Field>
          <Field label="Cross-connect"><Input value={loc.crossConnect} onChange={(e) => setLoc({ ...loc, crossConnect: e.target.value })} /></Field>
          <Field label="Access / visit notes" className="sm:col-span-2 lg:col-span-3"><Input value={loc.access} maxLength={500} placeholder="e.g. Visits by appointment, ID required" onChange={(e) => setLoc({ ...loc, access: e.target.value })} /></Field>
        </div>
      </div>
      <div className="mt-5 border-t border-line pt-4">
        <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-mute">Customer's equipment</div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Make & model" className="sm:col-span-2 lg:col-span-1"><Input value={eq.device} onChange={(e) => setEq({ ...eq, device: e.target.value })} /></Field>
          <Field label="Height (U)"><Input type="number" min={0} max={48} value={eq.units ?? ""} onChange={(e) => setEq({ ...eq, units: e.target.value })} /></Field>
          <Field label="Power draw (W)"><Input type="number" min={0} value={eq.powerW ?? ""} onChange={(e) => setEq({ ...eq, powerW: e.target.value })} /></Field>
          <Field label="Power supplies"><Input type="number" min={0} max={4} value={eq.psus ?? ""} onChange={(e) => setEq({ ...eq, psus: e.target.value })} /></Field>
          <Field label="Serial number"><Input value={eq.serial} onChange={(e) => setEq({ ...eq, serial: e.target.value })} /></Field>
          <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Textarea rows={2} value={eq.notes} onChange={(e) => setEq({ ...eq, notes: e.target.value })} /></Field>
        </div>
      </div>
      <div className="mt-4 flex justify-end"><Button icon="save" loading={busy} onClick={save}>Save colocation details</Button></div>
    </Card>
  );
}

function RecreatePanel({ s, onDone }: { s: any; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [os, setOs] = useState<string>(s.osTemplateId ?? "");
  const [hostname, setHostname] = useState<string>(s.hostname ?? "");
  const [billing, setBilling] = useState<"keep" | "restart">("keep");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const osList = s.product.osTemplates.filter((x: any) => x.osTemplate.enabled).map((x: any) => x.osTemplate);
  async function go() {
    const bad = passwordProblem(pw);
    if (bad) return toast.error(`Root password: ${bad}`);
    setBusy(true);
    try {
      await api(`/admin/services/${s.id}/recreate`, { body: { osTemplateId: os || undefined, hostname: hostname || undefined, billing, rootPassword: pw || undefined } });
      toast.success("New VPS queued — follow it in the tracker");
      setOpen(false);
      onDone();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mb-6 rounded-2xl border border-slate-200 bg-slate-50 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-extrabold text-ink">This service was {s.status === "TERMINATED" ? "terminated" : "cancelled"}{s.terminationDate ? ` on ${date(s.terminationDate, true)}` : ""}</div>
          <p className="text-sm text-slate-600">You can build a new VPS for the same order{s.order ? ` (${s.order.number})` : ""} — same customer, plan and billing record. The old VPS isn't brought back.</p>
        </div>
        {!open && <Button icon="add_circle" onClick={() => setOpen(true)}>Create a new VPS</Button>}
      </div>
      {open && (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Field label="Operating system">
            <Select value={os} onChange={(e) => setOs(e.target.value)}>{osList.map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select>
          </Field>
          <Field label="Hostname"><Input value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="server.example.com" /></Field>
          <Field label="Billing">
            <Select value={billing} onChange={(e) => setBilling(e.target.value as "keep" | "restart")}>
              <option value="keep">Keep the current due date</option>
              <option value="restart">Restart the cycle from today</option>
            </Select>
          </Field>
          <div className="sm:col-span-3">
            <div className="mb-1.5 text-sm font-bold text-ink">Root password</div>
            <PasswordField value={pw} onChange={setPw} optionalHint="Leave empty to generate one — it's emailed to the customer" />
          </div>
          <div className="flex gap-2 sm:col-span-3">
            <Button icon="rocket_launch" loading={busy} onClick={go}>Create VPS</Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Username + root password, masked with show/hide and copy buttons. */
function Credentials({ id, username, hasPassword }: { id: string; username?: string | null; hasPassword?: boolean }) {
  const [cred, setCred] = useState<{ username: string | null; password: string | null } | null>(null);
  const [show, setShow] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!hasPassword) return;
    api<{ username: string | null; password: string | null }>(`/admin/services/${id}/password`).then(setCred).catch((e) => setErr(e.message));
  }, [id, hasPassword]);
  const user = cred?.username ?? username ?? "root";
  const pw = cred?.password ?? null;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <span className="w-20 text-xs text-mute">Username</span>
        <span className="font-mono text-[13px] font-semibold text-ink">{user}</span>
        <Copy text={user} />
      </div>
      <div className="flex items-center gap-1.5">
        <span className="w-20 text-xs text-mute">Password</span>
        {hasPassword ? (
          pw ? (
            <>
              <span className="select-all font-mono text-[13px] font-semibold text-ink">{show ? pw : "•".repeat(Math.min(pw.length, 14))}</span>
              <button type="button" title={show ? "Hide" : "Show"} className="inline-grid h-7 w-7 place-items-center rounded-lg text-slate-500 hover:bg-primary-soft hover:text-primary-dark" onClick={() => setShow(!show)}>
                <Icon name={show ? "visibility_off" : "visibility"} className="text-[16px]" />
              </button>
              <Copy text={pw} />
            </>
          ) : (
            <span className="text-xs text-mute">{err || "Loading…"}</span>
          )
        ) : (
          <span className="text-xs text-mute">Not stored</span>
        )}
      </div>
    </div>
  );
}

/** Opens a one-time cPanel / WHM / webmail login in a new tab (the tab is opened first so pop-up blockers allow it). */
function openLogin(path: string, service: string) {
  const w = window.open("about:blank", "_blank");
  api<{ url: string }>(path, { body: { service } })
    .then((r) => {
      if (w) w.location.href = r.url;
      else window.location.href = r.url;
    })
    .catch((e) => {
      w?.close();
      toast.error(e.message);
    });
}

function HostingActions({ s, onDone }: { s: any; onDone: () => void }) {
  const reseller = s.product.type === "RESELLER_HOSTING" || s.product.moduleConfig?.cpanel?.reseller;
  const [pw, setPw] = useState<string | null>(null);
  const [pkgs, setPkgs] = useState<string[] | null>(null);
  const loadPkgs = () => s.server && api(`/admin/servers/${s.server.id}/cpanel-packages`).then((r) => setPkgs(r.packages.map((x: any) => x.name))).catch((e) => toast.error(e.message));
  return (
    <>
      <Button size="sm" icon="open_in_new" onClick={() => openLogin(`/admin/services/${s.id}/cpanel-login`, "cpaneld")}>Login to cPanel</Button>
      {reseller && <Button size="sm" variant="secondary" icon="admin_panel_settings" onClick={() => openLogin(`/admin/services/${s.id}/cpanel-login`, "whostmgrd")}>Login to WHM</Button>}
      <Button variant="outline" size="sm" icon="mail" onClick={() => openLogin(`/admin/services/${s.id}/cpanel-login`, "webmaild")}>Webmail</Button>
      <Button variant="outline" size="sm" icon="key" onClick={() => setPw(generatePassword())}>Change password</Button>
      {pkgs ? (
        <Select className="h-9 w-56" defaultValue="" onChange={(e) => { const v = e.target.value; e.target.value = ""; if (v && confirm(`Change the WHM package to ${v}?`)) api(`/admin/services/${s.id}/action`, { body: { action: "change_package", package: v } }).then((r: any) => { pingActivity(); return r; }).then(() => { toast.success("Package change queued"); setTimeout(onDone, 2500); }).catch((er) => toast.error(er.message)); }}>
          <option value="">Change package to…</option>
          {pkgs.map((x) => <option key={x}>{x}</option>)}
        </Select>
      ) : <Button variant="outline" size="sm" icon="swap_vert" onClick={loadPkgs}>Change package</Button>}
      <Modal open={pw !== null} onClose={() => setPw(null)} title="Change cPanel password">
        <p className="mb-3 text-sm text-mute">Changes the password for <b className="font-mono">{s.username}</b> on the server right away. The customer isn't emailed — share it with them if needed.</p>
        <PasswordField value={pw ?? ""} onChange={setPw} optionalHint="" />
        <Button className="mt-4" icon="save" disabled={!pw || !!passwordProblem(pw)} onClick={() => api(`/admin/services/${s.id}/hosting-password`, { body: { password: pw } }).then(() => { pingActivity(); toast.success("Password changed"); setPw(null); onDone(); }).catch((e) => toast.error(e.message))}>Set password</Button>
      </Modal>
    </>
  );
}

function Usage({ label, used, limit }: { label: string; used?: number | null; limit?: number | null }) {
  const pct = limit ? Math.min(100, Math.round(((used ?? 0) / limit) * 100)) : null;
  const fmt = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB` : `${mb} MB`);
  return (
    <div>
      <div className="flex justify-between text-xs"><span className="font-semibold text-slate-700">{label}</span><span className="text-mute">{fmt(used ?? 0)} of {limit ? fmt(limit) : "unlimited"}{pct !== null ? ` · ${pct}%` : ""}</span></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className={cx("h-full rounded-full", pct === null ? "bg-emerald-400" : pct > 90 ? "bg-rose-500" : pct > 75 ? "bg-amber-400" : "bg-primary")} style={{ width: `${pct ?? 8}%` }} /></div>
    </div>
  );
}

function HostingCard({ s, live, id }: { s: any; live: any; id: string }) {
  const reseller = s.product.type === "RESELLER_HOSTING" || s.product.moduleConfig?.cpanel?.reseller;
  return (
    <Card title={reseller ? "Reseller hosting account" : "Hosting account"}>
      <dl className="grid grid-cols-[140px_1fr] gap-y-2.5 text-sm">
        <dt className="text-mute">Domain</dt><dd className="font-semibold">{s.hostname ? <a className="text-primary-dark hover:underline" href={`http://${s.hostname}`} target="_blank" rel="noreferrer">{s.hostname}</a> : "—"}</dd>
        <dt className="text-mute">cPanel server</dt><dd className="font-semibold">{s.server ? `${s.server.name} (${s.server.hostname})` : "—"}</dd>
        <dt className="text-mute">Package</dt><dd className="font-semibold">{live?.plan ?? s.product.moduleConfig?.cpanel?.package ?? "—"}{reseller && <span className="ml-2"><Badge>reseller</Badge></span>}</dd>
        <dt className="text-mute">IP address</dt><dd className="font-mono text-[13px]">{live?.ip ?? "—"}</dd>
        <dt className="text-mute">Status on server</dt>
        <dd>{live ? (live.error ? <span className="text-rose-600">{live.error}</span> : <span className="flex flex-wrap items-center gap-2"><LiveBadge state={live.state === "running" ? "running" : live.state} reason={live.reason} />{live.reason && <span className="text-xs text-mute">{live.reason}</span>}</span>) : s.remoteId ? <LiveBadge loading /> : "—"}</dd>
        {live && !live.error && live.disk && (
          <>
            <dt className="text-mute">Usage</dt>
            <dd className="space-y-2.5">
              <Usage label="Disk" used={live.disk.usedMb} limit={live.disk.limitMb} />
              {live.bandwidth && <Usage label="Bandwidth (this month)" used={live.bandwidth.usedMb} limit={live.bandwidth.limitMb} />}
            </dd>
          </>
        )}
        <dt className="text-mute">Nameservers</dt><dd className="font-mono text-[13px]">{s.server?.nameservers?.length ? s.server.nameservers.join(", ") : <span className="font-sans text-mute">Not set on the server</span>}</dd>
        <dt className="text-mute">Credentials</dt><dd>{s.hasPassword || s.username ? <Credentials id={id} username={s.username} hasPassword={s.hasPassword} /> : "—"}</dd>
      </dl>
    </Card>
  );
}

const TERMINATE_REASONS = ["Non-payment", "Cancelled at the customer's request", "Abuse / terms of service violation", "Fraudulent order", "Migrated to another service"];
function TerminateModal({ hosting, username, onClose, onConfirm }: { hosting: boolean; username?: string | null; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [pick, setPick] = useState(TERMINATE_REASONS[1]);
  const [other, setOther] = useState("");
  const reason = pick === "other" ? other.trim() : pick;
  return (
    <Modal open onClose={onClose} title="Terminate this service?">
      <Alert tone="error" className="mb-4">{hosting ? `The cPanel account ${username ?? ""} and all its files, email and databases are deleted on the server.` : "The VM is destroyed and its IPs are released."} This can't be undone.</Alert>
      <div className="mb-2 text-[13px] font-bold text-slate-700">Reason — the customer sees this</div>
      <div className="space-y-1.5">
        {[...TERMINATE_REASONS, "other"].map((r) => (
          <label key={r} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-primary-tint">
            <input type="radio" className="accent-primary" checked={pick === r} onChange={() => setPick(r)} />{r === "other" ? "Other…" : r}
          </label>
        ))}
      </div>
      {pick === "other" && <Input className="mt-2" autoFocus maxLength={300} value={other} onChange={(e) => setOther(e.target.value)} placeholder="Write the reason" />}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Keep it</Button>
        <Button variant="danger" icon="delete_forever" disabled={!reason} onClick={() => onConfirm(reason)}>Terminate</Button>
      </div>
    </Modal>
  );
}

/** IP block / IP pool service: the leased range, worked out from its CIDR, and where it's routed. */
function IpBlockCard({ s, onSaved }: { s: any; onSaved: () => void }) {
  const saved = s.config?.ipBlock ?? {};
  const [f, setF] = useState<any>({ cidr: serviceBlock(s) ?? "", gateway: saved.gateway ?? s.ips.find((i: any) => i.subnet?.gateway)?.subnet?.gateway ?? "", routedTo: saved.routedTo ?? "", vlan: saved.vlan ?? "", notes: saved.notes ?? "" });
  const [busy, setBusy] = useState(false);
  const b = blockInfo(f.cidr);
  async function save() {
    const cidr = f.cidr.trim() ? parseCidr(f.cidr) : "";
    if (cidr === null) return toast.error("Write the block like 162.4.12.0/25");
    setBusy(true);
    try {
      await api(`/admin/services/${s.id}`, { method: "PUT", body: { ipBlock: { ...f, cidr } } });
      toast.success("IP block details saved");
      onSaved();
    } catch (e: any) {
      toast.error(e.message);
    }
    setBusy(false);
  }
  return (
    <Card title="IP block">
      {b ? (
        <div className="grid gap-x-8 md:grid-cols-2">
          <Rows rows={[
            ["Block", <span key="b" className="flex items-center gap-1 font-mono">{b.cidr}<Copy text={b.cidr} /></span>],
            ["Addresses", `${b.total.toLocaleString("en-IN")} (${b.usable.toLocaleString("en-IN")} usable)`],
            ["Netmask", <span key="m" className="font-mono">{b.netmask}</span>],
            ["Usable range", <span key="r" className="font-mono">{b.first} – {b.last}</span>],
          ]} />
          <Rows rows={[
            ["Network", <span key="n" className="font-mono">{b.network}</span>],
            ["Broadcast", <span key="bc" className="font-mono">{b.total > 2 ? b.broadcast : "—"}</span>],
            ["Gateway", <span key="g" className="font-mono">{saved.gateway || "—"}</span>],
            ["Routed to", saved.routedTo || "—"],
          ]} />
        </div>
      ) : <Alert tone="warn">No block set yet — enter it below (for example 162.4.12.0/25).</Alert>}
      {s.ips.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-mute">Addresses assigned in the panel</div>
          <div className="flex flex-wrap gap-1.5">{s.ips.map((i: any) => <span key={i.id} className="inline-flex items-center gap-1 rounded-lg bg-slate-50 px-2 py-1 font-mono text-[12.5px] ring-1 ring-line">{i.address}<Copy text={i.address} /></span>)}</div>
        </div>
      )}
      <div className="mt-5 border-t border-line pt-4">
        <div className="mb-3 text-[11px] font-bold uppercase tracking-wider text-mute">Edit — the customer sees these</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Block (CIDR)"><Input value={f.cidr} placeholder="162.4.12.0/25" onChange={(e) => setF({ ...f, cidr: e.target.value.trim() })} /></Field>
          <Field label="Gateway"><Input value={f.gateway} placeholder={b ? b.first : ""} onChange={(e) => setF({ ...f, gateway: e.target.value.trim() })} /></Field>
          <Field label="Routed to" hint="The customer's server / next-hop IP"><Input value={f.routedTo} onChange={(e) => setF({ ...f, routedTo: e.target.value })} /></Field>
          <Field label="VLAN"><Input value={f.vlan} onChange={(e) => setF({ ...f, vlan: e.target.value })} /></Field>
        </div>
        <Field label="Notes for the customer" className="mt-3"><Input value={f.notes} maxLength={500} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="mt-4 flex justify-end"><Button icon="save" loading={busy} onClick={save}>Save IP block</Button></div>
      </div>
    </Card>
  );
}

/** a date → the value a datetime-local input wants, in the browser's time */
function localInput(d?: string | null) {
  if (!d) return "";
  const x = new Date(d);
  return new Date(x.getTime() - x.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
