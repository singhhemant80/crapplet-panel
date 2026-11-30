/**
 * Provisioning orchestration for Proxmox, Virtualizor and manual products.
 * Every action is executed by the BullMQ worker (jobs/worker.ts) — never inside an HTTP request.
 */
import { prisma, Prisma, type Server, ServiceStatus } from "../../db";
import { config } from "../../config";
import { isResumedRun, recall, remember } from "./job-memo";
import { decrypt, encrypt, generatePassword, isVpsSafePassword, PASSWORD_SPECIALS } from "../../lib/crypto";
import { HttpError } from "../../lib/http";
import { getSettings } from "../../lib/settings";
import { queueEmail } from "../email/mailer";
import { allocateIpsForService, releaseServiceIps } from "../ipam/service";
import { ProxmoxClient, type PveNode } from "./proxmox";
import { ADOPT_POLLS, ADOPT_POLL_MS, VirtualizorClient, isNoAnswer, pickVps, storagesOfNode, vpsIpsOf, type NodeHints, type VirtStorage } from "./virtualizor";
import type { ProvisionAction } from "../../jobs/queues";
import { HostingError, cpanelChangePackage, cpanelCreate, cpanelPassword, cpanelStatus, cpanelSuspend, cpanelTerminate, cpanelUnsuspend } from "./cpanel-provisioner";

export class ProvisionError extends Error {
  constructor(message: string, public retryable = true) {
    super(message);
  }
}

export function proxmoxFor(server: Server): ProxmoxClient {
  if (config.provisionDryRun) return new DryRunProxmox() as unknown as ProxmoxClient;
  return new ProxmoxClient({ host: server.hostname, port: server.port, tokenId: server.apiUser ?? "", secret: decrypt(server.apiSecretEnc), verifyTls: server.verifyTls });
}
/** The OS login a VPS gets: Administrator on Windows, root on Linux. */
export function loginUserOf(os: { family?: string | null; name?: string | null; remoteName?: string | null } | null | undefined) {
  if (!os) return "root";
  // Virtualizor names Windows images like "win2022-x64"
  return os.family === "windows" || /windows/i.test(`${os.name ?? ""} ${os.remoteName ?? ""}`) || /^win\d/i.test(os.remoteName ?? "") ? "Administrator" : "root";
}

export function virtualizorFor(server: Server): VirtualizorClient {
  return new VirtualizorClient({ host: server.hostname, port: server.port || 4085, apiKey: server.apiUser ?? "", apiPass: decrypt(server.apiSecretEnc), verifyTls: server.verifyTls });
}

async function log(serviceId: string, action: string, success: boolean, message?: string, details?: unknown) {
  await prisma.provisioningLog.create({ data: { serviceId, action, success, message: message?.slice(0, 2000), details: (details ?? undefined) as object | undefined } });
}

const loadService = (id: string) =>
  prisma.service.findUniqueOrThrow({
    where: { id },
    include: { product: { include: { servers: { include: { server: true } } } }, user: true, osTemplate: true, server: true, ips: { include: { subnet: true } } },
  });
type FullService = Awaited<ReturnType<typeof loadService>>;

// ───────────────────────── server / node selection ─────────────────────────

export function nodeFits(n: PveNode, server: Pick<Server, "maxCpuPct" | "maxRamPct" | "maxDiskPct">, need: { ramMb: number; diskGb: number }) {
  if (n.status !== "online") return false;
  const ramAfter = ((n.mem + need.ramMb * 1024 * 1024) / n.maxmem) * 100;
  const cpuPct = n.cpu * 100;
  const diskAfter = n.maxdisk ? ((n.disk + need.diskGb * 1024 ** 3) / n.maxdisk) * 100 : 0;
  return ramAfter <= server.maxRamPct && cpuPct <= server.maxCpuPct && diskAfter <= server.maxDiskPct;
}

async function pickServer(svc: FullService): Promise<Server> {
  const cfg = (svc.config ?? {}) as { requestedIpId?: string };
  if (svc.server) {
    // a server imported from WHMCS is usually the same master as one set up here (with OS templates,
    // nodes and IPs synced) — build on that one
    const { findTwin, importedServerIds } = await import("./server-twins");
    const imported = (await importedServerIds()).has(svc.server.id);
    if (!imported && svc.server.enabled) return svc.server;
    const twin = await findTwin(svc.server);
    if (twin) {
      await prisma.service.update({ where: { id: svc.id }, data: { serverId: twin.id } });
      await log(svc.id, "create", true, `Service was on "${svc.server.name}"${imported ? " (imported from WHMCS)" : ""} — that's the same ${twin.type === "VIRTUALIZOR" ? "Virtualizor master" : "server"} as "${twin.name}", using it. Tip: Servers → ${svc.server.name} → Merge into "${twin.name}" moves every service at once.`);
      return twin;
    }
    if (svc.server.enabled) return svc.server;
    await log(svc.id, "create", true, `Service was on "${svc.server.name}", which is disabled — choosing a server from the plan instead`);
  }
  if (cfg.requestedIpId) {
    const ip = await prisma.ipAddress.findUnique({ where: { id: cfg.requestedIpId }, include: { server: true } });
    if (ip?.server?.enabled) return ip.server;
  }
  const type = svc.product.provisioner === "VIRTUALIZOR" ? "VIRTUALIZOR" : "PROXMOX";
  let candidates = svc.product.servers.map((ps) => ps.server).filter((s) => s.enabled && s.type === type);
  if (!candidates.length) {
    // nothing ticked on the plan: fall back to the enabled server(s) of the right type
    candidates = await prisma.server.findMany({ where: { type, enabled: true } });
    if (!candidates.length) throw new ProvisionError(`No enabled ${type === "VIRTUALIZOR" ? "Virtualizor" : "Proxmox"} server exists — add one under Infrastructure → Servers`, false);
    await log(svc.id, "create", true, `Plan "${svc.product.name}" has no server ticked — using ${candidates.map((c) => c.name).join(" / ")} (tick it under Products → ${svc.product.name} → Servers)`);
  }
  // prefer the server with the most free IPs (they all serve the product)
  const withIps = await Promise.all(
    candidates.map(async (s) => ({ s, free: await prisma.ipAddress.count({ where: { serverId: s.id, status: "AVAILABLE", version: 4 } }) })),
  );
  withIps.sort((a, b) => b.free - a.free);
  return withIps[0].s;
}

async function pickNode(client: ProxmoxClient, server: Server, need: { ramMb: number; diskGb: number }): Promise<string> {
  const [nodes, registered] = await Promise.all([client.nodes(), prisma.serverNode.findMany({ where: { serverId: server.id } })]);
  const disabled = new Set(registered.filter((r) => !r.enabled).map((r) => r.name));
  const fits = nodes.filter((n) => !disabled.has(n.node) && nodeFits(n, server, need));
  if (server.defaultNode) {
    const pref = fits.find((n) => n.node === server.defaultNode);
    if (pref) return pref.node;
  }
  if (!fits.length) throw new ProvisionError(`No Proxmox node in "${server.name}" has capacity (thresholds: CPU ${server.maxCpuPct}%, RAM ${server.maxRamPct}%, disk ${server.maxDiskPct}%)`);
  fits.sort((a, b) => b.maxmem - b.mem - (a.maxmem - a.mem));
  return fits[0].node;
}

// ───────────────────────── Proxmox create ─────────────────────────

async function proxmoxCreate(svc: FullService) {
  const server = await pickServer(svc);
  const client = proxmoxFor(server);
  const p = svc.product;
  const mc = ((p.moduleConfig ?? {}) as { proxmox?: Record<string, unknown> }).proxmox ?? {};
  const kind = p.virtType === "LXC" ? "lxc" : "qemu";
  const ramMb = p.ramMb ?? 1024;
  const diskGb = p.diskGb ?? 20;
  const cores = p.cpuCores ?? 1;
  const cfg = (svc.config ?? {}) as Record<string, unknown>;
  const extraRamGb = Number(cfg.extra_ram_gb ?? 0);
  const extraIps = Number(cfg.extra_ipv4 ?? 0);
  const totalRam = ramMb + extraRamGb * 1024;

  if (!svc.osTemplate) throw new ProvisionError("No operating system selected for this service", false);
  const node = svc.node ?? (await pickNode(client, server, { ramMb: totalRam, diskGb }));

  // 1. IPs — allocated in a DB transaction before touching the hypervisor
  const ips = await prisma.$transaction((tx) =>
    allocateIpsForService(tx, {
      serviceId: svc.id,
      userId: svc.userId,
      serverId: server.id,
      orderId: svc.orderId,
      requestedIpId: (cfg.requestedIpId as string) ?? null,
      count: Math.max(1, p.ipv4Count + extraIps),
    }),
  );
  await (await import("./ip-history")).trackServiceIps(svc.id, "PROVISIONED", { note: "VPS created" });
  const primary = await prisma.ipAddress.findUniqueOrThrow({ where: { id: ips[0].id }, include: { subnet: true } });
  if (ips.some((i) => i.fallback)) await log(svc.id, "create", true, `Requested IP no longer available; auto-assigned ${primary.address}`);
  const prefix = primary.subnet?.prefix ?? 24;
  const gateway = primary.subnet?.gateway;
  if (!gateway) throw new ProvisionError(`Subnet for ${primary.address} has no gateway configured`, false);

  let password = svc.passwordEnc ? decrypt(svc.passwordEnc) : generatePassword(18);
  if (!isVpsSafePassword(password)) {
    password = generatePassword(18);
    await log(svc.id, "create", true, "The chosen root password had symbols the server doesn't accept — a new strong password was generated and will be in the login details email");
  }
  const username = svc.osTemplate.family === "windows" ? "Administrator" : svc.osTemplate.defaultUser || "root";
  const hostname = (svc.hostname || `vps-${svc.id.slice(-6)}.crapplet.cloud`).toLowerCase().replace(/[^a-z0-9.-]/g, "-");
  const bridge = (mc.bridge as string) || server.bridge || "vmbr0";
  const storage = (mc.storage as string) || server.storage || "local-lvm";
  const vlan = primary.subnet?.vlan ? `,tag=${primary.subnet.vlan}` : "";
  const rate = mc.rateMbps ? `,rate=${Number(mc.rateMbps) / 8}` : "";
  const ipv6 = p.ipv6Enabled && cfg.ipv6Address ? String(cfg.ipv6Address) : null;

  // 2. VMID — persisted before creation so a retried job never creates a second guest
  let vmid = svc.remoteId ? Number(svc.remoteId) : 0;
  if (!vmid) {
    vmid = await client.nextId();
    await prisma.service.update({ where: { id: svc.id }, data: { remoteId: String(vmid), node, serverId: server.id, virtType: p.virtType, hostname, username, passwordEnc: encrypt(password) } });
  }
  const exists = await client.guestStatus(node, kind, vmid).then(() => true, () => false);

  if (kind === "qemu") {
    if (!exists) {
      const tplVmid = svc.osTemplate.proxmoxKvmVmid;
      if (!tplVmid) throw new ProvisionError(`OS template "${svc.osTemplate.name}" has no Proxmox KVM template VMID`, false);
      const res = await client.resources("vm");
      const tpl = res.find((r) => r.vmid === tplVmid);
      if (!tpl) throw new ProvisionError(`KVM template VMID ${tplVmid} not found in cluster ${server.name}`, false);
      await client.cloneQemu(tpl.node, tplVmid, { newid: vmid, name: hostname, target: tpl.node !== node ? node : undefined, storage, full: true });
      await log(svc.id, "create", true, `Cloned template ${tplVmid} → VM ${vmid} on ${node}`);
    }
    const ipconfig0 = `ip=${primary.address}/${prefix},gw=${gateway}` + (ipv6 ? `,ip6=${ipv6}` : "");
    await client.setConfig(node, "qemu", vmid, {
      name: hostname,
      cores,
      sockets: 1,
      memory: totalRam,
      cpu: (mc.cpuType as string) || "host",
      net0: `virtio,bridge=${bridge}${vlan}${rate}`,
      ipconfig0,
      ciuser: username === "Administrator" ? undefined : username,
      cipassword: password,
      nameserver: (mc.nameserver as string) || "1.1.1.1 8.8.8.8",
      searchdomain: (mc.searchdomain as string) || undefined,
      onboot: 1,
      agent: "enabled=1",
      description: `Crapplet service ${svc.id} · ${svc.user.email}`,
    });
    const disk = (mc.disk as string) || "scsi0";
    const conf = await client.config(node, "qemu", vmid);
    const currentSize = String(conf[disk] ?? "").match(/size=(\d+)G/);
    if (!currentSize || Number(currentSize[1]) < diskGb) await client.resizeDisk(node, "qemu", vmid, disk, diskGb);
  } else if (!exists) {
    const volid = svc.osTemplate.proxmoxLxcVolid;
    if (!volid) throw new ProvisionError(`OS template "${svc.osTemplate.name}" has no LXC template volume`, false);
    await client.createLxc(node, {
      vmid,
      ostemplate: volid,
      hostname,
      password,
      cores,
      memory: totalRam,
      swap: Number(mc.swapMb ?? 512),
      rootfs: `${storage}:${diskGb}`,
      net0: `name=eth0,bridge=${bridge}${vlan}${rate},ip=${primary.address}/${prefix},gw=${gateway}` + (ipv6 ? `,ip6=${ipv6}` : ""),
      nameserver: (mc.nameserver as string) || "1.1.1.1",
      unprivileged: mc.unprivileged === false ? 0 : 1,
      features: (mc.features as string) || "nesting=1",
      onboot: 1,
      description: `Crapplet service ${svc.id}`,
    });
    await log(svc.id, "create", true, `Created container ${vmid} on ${node}`);
  }

  // extra IPs → additional NICs on the same bridge (KVM) / net1.. (LXC)
  for (const [i, extra] of ips.slice(1).entries()) {
    const ip = await prisma.ipAddress.findUniqueOrThrow({ where: { id: extra.id }, include: { subnet: true } });
    const pfx = ip.subnet?.prefix ?? 32;
    if (kind === "qemu") await client.setConfig(node, "qemu", vmid, { [`net${i + 1}`]: `virtio,bridge=${bridge}${vlan}`, [`ipconfig${i + 1}`]: `ip=${ip.address}/${pfx}` });
    else await client.setConfig(node, "lxc", vmid, { [`net${i + 1}`]: `name=eth${i + 1},bridge=${bridge}${vlan},ip=${ip.address}/${pfx}` });
  }

  const st = await client.guestStatus(node, kind, vmid);
  if (st.status !== "running") await client.power(node, kind, vmid, "start");

  await prisma.service.update({
    where: { id: svc.id },
    data: { status: "ACTIVE", node, serverId: server.id, remoteId: String(vmid), hostname, username, passwordEnc: encrypt(password), ipv6Address: ipv6 },
  });
  await log(svc.id, "create", true, `VPS ${vmid} running on ${node} with ${ips.map((i) => i.address).join(", ")}`);
  return { password, username, hostname, ip: primary.address };
}

// ───────────────────────── Virtualizor create ─────────────────────────

export type VirtualizorModuleConfig = {
  planId?: number;
  virt?: string;
  /** legacy single fixed node */
  slaveServerId?: number;
  /** auto = Virtualizor decides (optionally inside serverGroupId); least_loaded = we pick among nodeIds; fixed = nodeIds[0] */
  placement?: "auto" | "least_loaded" | "fixed";
  nodeIds?: string[];
  serverGroupId?: number | null;
  /** "key=value" per line, sent with addvs */
  extraParams?: string;
  /** panel = IPs from IP Management (customer can choose); virtualizor = Virtualizor assigns from its pools; auto = panel if it has IPs for the server */
  ipSource?: "auto" | "panel" | "virtualizor";
};

/** "vnc=1\nnic_type=virtio" → { vnc: "1", nic_type: "virtio" } (comments and blank lines ignored) */
export function parseExtraParams(text?: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i > 0) out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return out;
}

/**
 * Which Virtualizor node gets the VPS:
 *  1. a node staff chose for this service (service.node), else
 *  2. the plan's placement: fixed node / least-loaded allowed node (from the 5-minute monitoring data,
 *     skipping offline, locked, disabled and over-threshold nodes) / Virtualizor's own node_select.
 */
type NodeChoice = { serid: number; name: string; reason: string };

/**
 * Ordered list of nodes to try for a new VPS. Virtualizor's own "auto" (node_select) can't resolve a
 * primary storage on many setups ("no_storage"), so the panel always picks the node itself — the one
 * with the most free RAM that's online, unlocked, accepting VPSes and under the server's limits.
 * Returns an empty list only when the panel knows nothing about the nodes (falls back to node_select).
 */
export async function virtualizorNodeCandidates(
  svc: { node: string | null },
  server: Server,
  mc: VirtualizorModuleConfig,
  /** nodes that can use the VPS's IP (from the Virtualizor pool the IP belongs to); empty = any */
  ipNodes: string[] = [],
  virt?: string,
): Promise<NodeChoice[]> {
  const one = (serid: string | number, reason: string): NodeChoice[] => [{ serid: Number(serid), name: String(serid), reason }];
  if (svc.node && /^\d+$/.test(svc.node)) {
    const nm = (await prisma.serverNode.findFirst({ where: { serverId: server.id, externalId: svc.node }, select: { name: true } }))?.name;
    return [{ serid: Number(svc.node), name: nm ?? svc.node, reason: `node ${nm ? `${nm} (#${svc.node})` : svc.node} chosen by staff` }];
  }
  let placement = mc.placement ?? (mc.slaveServerId !== undefined && mc.slaveServerId !== null ? "fixed" : "auto");
  let allowed = placement === "least_loaded" && mc.nodeIds?.length ? mc.nodeIds : null;
  if (ipNodes.length) {
    const inPlan = mc.nodeIds?.length && placement !== "auto" ? ipNodes.filter((n) => mc.nodeIds!.includes(n)) : ipNodes;
    const pick = inPlan.length ? inPlan : ipNodes;
    if (pick.length === 1) return one(pick[0], `node ${pick[0]} — the only node attached to the IP's pool`);
    placement = "least_loaded";
    allowed = pick;
  }
  if (placement === "fixed") {
    const id = mc.nodeIds?.[0] ?? (mc.slaveServerId !== undefined ? String(mc.slaveServerId) : undefined);
    if (id === undefined) throw new ProvisionError("The plan is set to a fixed Virtualizor node but none is selected", false);
    return one(id, `fixed node ${id}`);
  }

  let nodes = await prisma.serverNode.findMany({ where: { serverId: server.id } });
  const group = placement === "auto" && mc.serverGroupId != null ? String(mc.serverGroupId) : null;
  const metaOf = (n: (typeof nodes)[number]) => (n.meta ?? {}) as { locked?: boolean; virt?: string | null; sgid?: string | null };
  // first VPS on a fresh install, or nodes synced before group info was stored → refresh once
  if (!nodes.length || (group && nodes.every((n) => metaOf(n).sgid === undefined))) {
    const { syncVirtualizorNodes } = await import("./virtualizor-nodes");
    await syncVirtualizorNodes(server).catch(() => null);
    nodes = await prisma.serverNode.findMany({ where: { serverId: server.id } });
  }
  if (!nodes.length) return [];

  let pool = nodes.filter((n) => n.externalId !== null && n.enabled && n.online && !metaOf(n).locked);
  if (allowed) pool = pool.filter((n) => allowed!.includes(n.externalId!));
  if (group) pool = pool.filter((n) => metaOf(n).sgid === undefined || metaOf(n).sgid === null || metaOf(n).sgid === group);
  if (virt) {
    const sameVirt = pool.filter((n) => !metaOf(n).virt || String(metaOf(n).virt).split(/[,\s]+/).includes(virt));
    if (sameVirt.length) pool = sameVirt;
  }
  const fit = pool
    .filter((n) => (!n.ramTotalMb || (n.ramUsedMb / n.ramTotalMb) * 100 < server.maxRamPct) && (!n.diskTotalGb || (n.diskUsedGb / n.diskTotalGb) * 100 < server.maxDiskPct) && n.cpuPct < server.maxCpuPct)
    .sort((a, b) => b.ramTotalMb - b.ramUsedMb - (a.ramTotalMb - a.ramUsedMb));
  if (!fit.length)
    throw new ProvisionError(
      `No Virtualizor node of "${server.name}"${group ? ` in server group ${group}` : ""} is online, accepting new VPSes and under the limits (RAM ${server.maxRamPct}%, disk ${server.maxDiskPct}%, CPU ${server.maxCpuPct}%) — check Node Monitoring`,
    );
  const how = placement === "auto" ? (group ? `auto (group ${group})` : "auto") : "least-loaded";
  return fit.map((n) => ({ serid: Number(n.externalId), name: n.name, reason: `${how}: node ${n.name} (${Math.round(n.ramTotalMb - n.ramUsedMb)} MB RAM free)` }));
}

/** First choice only (kept for callers that need a single node). */
export async function chooseVirtualizorNode(svc: { node: string | null }, server: Server, mc: VirtualizorModuleConfig, ipNodes: string[] = [], virt?: string) {
  const [first] = await virtualizorNodeCandidates(svc, server, mc, ipNodes, virt);
  return first
    ? { serid: first.serid, reason: first.reason }
    : { serid: undefined, serverGroupId: mc.serverGroupId ?? undefined, reason: mc.serverGroupId != null ? `Virtualizor auto-select in server group ${mc.serverGroupId}` : "Virtualizor auto-select" };
}

/** Virtualizor refusals about where the disk goes — worth another try on the same or the next node. */
export const isStorageError = (e: unknown) => /no_storage|storage|no_space|not enough (free )?(disk )?space|space .*(invalid|exceed)/i.test((e as Error)?.message ?? "");
const short = (e: unknown) => (e as Error).message.replace(/^Virtualizor addvs:\s*/, "");

async function virtualizorCreate(svc: FullService) {
  const server = await pickServer(svc);
  const client = virtualizorFor(server);
  const p = svc.product;
  const mc = ((p.moduleConfig ?? {}) as { virtualizor?: VirtualizorModuleConfig }).virtualizor ?? {};
  const cfg = (svc.config ?? {}) as Record<string, unknown>;
  if (!svc.osTemplate?.virtualizorOsId) throw new ProvisionError("OS template has no Virtualizor OS id", false);
  // a template synced from another master has a different osid there — use the same image on this master
  let osId = svc.osTemplate.virtualizorOsId;
  if (svc.osTemplate.virtualizorServerId && svc.osTemplate.virtualizorServerId !== server.id) {
    const t = svc.osTemplate;
    const same =
      (t.remoteName ? await prisma.osTemplate.findFirst({ where: { virtualizorServerId: server.id, remoteName: t.remoteName, enabled: true } }) : null) ??
      (await prisma.osTemplate.findFirst({ where: { virtualizorServerId: server.id, name: { equals: t.name, mode: "insensitive" }, enabled: true } })) ??
      (t.distro ? await prisma.osTemplate.findFirst({ where: { virtualizorServerId: server.id, family: t.family, distro: t.distro, name: { contains: t.name.replace(/[^\w\s.]/g, " ").trim().split(/\s+/).slice(-1)[0] ?? t.name, mode: "insensitive" }, enabled: true } }) : null);
    if (!same?.virtualizorOsId) {
      const synced = await prisma.osTemplate.count({ where: { virtualizorServerId: server.id } });
      throw new ProvisionError(
        synced
          ? `"${t.name}" isn't among the OS templates synced from ${server.name}. Choose an OS that is (Billing & overrides → OS), or add it in Virtualizor and sync OS templates again, then retry.`
          : `No OS templates have been synced from ${server.name} yet${/\(WHMCS\)$/.test(server.name) ? " — it was imported from WHMCS. If it's the same Virtualizor as a server you already set up, open Servers and use “Merge into” on it" : " — open Servers → OS templates → Sync"}, then retry.`,
        false,
      );
    }
    osId = same.virtualizorOsId;
  }
  // IPs always come from Virtualizor: like its WHMCS module, the panel only asks for how many
  // (num_ips) and records the ones Virtualizor gave the VPS. The panel never picks an address.
  const ipCount = Math.max(1, p.ipv4Count);
  const ips: { id: string; address: string }[] = [];
  const ipNodes: string[] = [];
  // the customer picked an IPv4 when ordering: ask Virtualizor for exactly that one, on a node of its pool
  const picked = cfg.requestedIpId ? await prisma.ipAddress.findUnique({ where: { id: String(cfg.requestedIpId) }, include: { subnet: true } }) : null;
  const pickedOk = !!picked && picked.serverId === server.id && !svc.remoteId && (picked.serviceId === null || picked.serviceId === svc.id) && !["BLOCKED", "QUARANTINED", "MAINTENANCE"].includes(picked.status);
  if (picked && !pickedOk && !svc.remoteId) await log(svc.id, "create", true, `The IP the customer chose (${picked.address}) isn't free on this master any more — Virtualizor will assign one`);
  let droppedPick = false;
  if (pickedOk) ipNodes.push(...(picked!.subnet?.nodeIds ?? []).map(String));
  // release anything the panel had set aside for this order (from before IPs came only from Virtualizor)
  await prisma.ipAddress.updateMany({
    where: { OR: [{ serviceId: svc.id }, ...(svc.orderId ? [{ reservedOrderId: svc.orderId }] : [])], status: { in: ["RESERVED", "ALLOCATED"] }, serverId: server.id },
    data: { serviceId: null, status: "AVAILABLE", isPrimary: false, reservedById: null, reservedOrderId: null, reservedUntil: null },
  });
  let password = svc.passwordEnc ? decrypt(svc.passwordEnc) : generatePassword(18);
  if (!isVpsSafePassword(password)) {
    // chosen before the symbol rules (or imported) — Virtualizor would refuse it; the new one is in the "ready" email
    password = generatePassword(18);
    await log(svc.id, "create", true, `The chosen root password had symbols Virtualizor doesn't accept (only ${PASSWORD_SPECIALS.split("").join(" ")}) — a new strong password was generated and will be in the login details email`);
  }
  const hostname = (svc.hostname || `vps-${svc.id.slice(-6)}.crapplet.cloud`).toLowerCase();
  let vpsid = svc.remoteId;
  let linkedExisting = false;
  if (!vpsid) {
    const virt = mc.virt || (p.virtType === "LXC" ? "lxc" : "kvm");
    const candidates = await virtualizorNodeCandidates(svc, server, mc, ipNodes, virt);
    await prisma.service.update({ where: { id: svc.id }, data: { serverId: server.id, hostname, passwordEnc: encrypt(password), username: loginUserOf(svc.osTemplate) } });

    // ── never build twice ──
    // Virtualizor keeps building after an unanswered request. Remember which VPSes already had this
    // hostname before the first attempt; any newer one on a later attempt is ours — use it.
    const sameName = await client.findVpsByHostname(hostname).catch(() => null);
    let before = Array.isArray(cfg.vzExistingVpsIds) ? (cfg.vzExistingVpsIds as string[]) : null;
    if (sameName && !before) {
      // services that already went through attempts before this check existed: same-named VPSes
      // created after their first attempt were built by those attempts — treat them as ours
      const thisRun = await prisma.provisioningLog.findFirst({ where: { serviceId: svc.id, action: "create", message: { startsWith: "Provisioning started" } }, orderBy: { createdAt: "desc" } });
      const firstEarlier = await prisma.provisioningLog.findFirst({ where: { serviceId: svc.id, action: "create", ...(thisRun ? { createdAt: { lt: thisRun.createdAt } } : { id: "-" }) }, orderBy: { createdAt: "asc" } });
      const since = firstEarlier ? firstEarlier.createdAt.getTime() - 2 * 60_000 : Infinity;
      before = sameName.filter((v) => !(v.createdAt !== null && v.createdAt >= since)).map((v) => v.vpsid);
      await prisma.service.update({ where: { id: svc.id }, data: { config: { ...cfg, vzExistingVpsIds: before } as Prisma.InputJsonValue } });
    }
    const takenElsewhere = async (ids: string[]) =>
      new Set((await prisma.service.findMany({ where: { serverId: server.id, remoteId: { in: ids }, NOT: { id: svc.id } }, select: { remoteId: true } })).map((r) => r.remoteId));
    const freshOnes = async (list: { vpsid: string }[] | null) => {
      if (!list || !before) return [];
      const taken = await takenElsewhere(list.map((v) => v.vpsid));
      return list.filter((v) => !before!.includes(v.vpsid) && !taken.has(v.vpsid));
    };
    const adopt = await freshOnes(sameName);
    if (adopt.length) {
      vpsid = adopt[0].vpsid;
      await log(svc.id, "create", true, `Found VPS ${vpsid} that an earlier attempt already created in Virtualizor — using it instead of building another${adopt.length > 1 ? `. Also found ${adopt.slice(1).map((v) => v.vpsid).join(", ")} with the same hostname — delete them in Virtualizor if they're duplicates` : ""}`);
      const n = adopt[0] as { serid?: string | null };
      await prisma.service.update({ where: { id: svc.id }, data: { remoteId: vpsid, ...(n.serid ? { node: n.serid } : {}) } });
    } else if (sameName?.length && (await prisma.legacyMap.count({ where: { entity: "service", localId: svc.id } }))) {
      // a service imported from WHMCS whose VPS already exists (same hostname, same customer): link it, don't build another
      const email = svc.user.email.toLowerCase();
      const taken = await takenElsewhere(sameName.map((v) => v.vpsid));
      const mine = sameName.filter((v) => v.email?.toLowerCase() === email && !taken.has(v.vpsid));
      if (mine.length) {
        vpsid = mine[0].vpsid;
        linkedExisting = true;
        await log(svc.id, "create", true, `Imported from WHMCS: VPS ${vpsid} (${hostname}, ${email}) already exists in Virtualizor — linked it instead of building a new one`);
        await prisma.service.update({ where: { id: svc.id }, data: { remoteId: vpsid, ...(mine[0].serid ? { node: mine[0].serid } : {}) } });
      }
    }
    /** addvs that tolerates Virtualizor answering late: wait for the VPS to show up instead of failing. */
    const createOrAdopt = async (params: Parameters<typeof client.createVps>[0]): Promise<string> => {
      try {
        return await client.createVps(params);
      } catch (e) {
        if (!isNoAnswer(e)) throw e;
        await log(svc.id, "create", true, `Virtualizor hasn't answered yet (${short(e)}) — waiting for the VPS to appear`);
        if (before) {
          for (let i = 0; i < ADOPT_POLLS; i++) {
            const found = await freshOnes(await client.findVpsByHostname(hostname).catch(() => null));
            if (found.length) {
              await log(svc.id, "create", true, `VPS ${found[0].vpsid} appeared in Virtualizor`);
              return found[0].vpsid;
            }
            await new Promise((r) => setTimeout(r, ADOPT_POLL_MS));
          }
          throw new ProvisionError(`Virtualizor didn't answer and no VPS named ${hostname} appeared within ${Math.round((ADOPT_POLLS * ADOPT_POLL_MS) / 60_000)} minutes — retrying`, true);
        }
        throw new ProvisionError(
          `Virtualizor didn't answer the create request in time. Check Virtualizor → Virtual Servers for ${hostname}: if it was created, type its VPS id in “VMID / VPS id” under Billing & overrides, Save, then Retry provisioning; if not, just Retry.`,
          false,
        );
      }
    };
    const storages = candidates.length ? await client.storages().catch(() => []) : [];
    const base = {
      virt,
      planId: mc.planId,
      extra: parseExtraParams(mc.extraParams),
      userEmail: svc.user.email,
      userPass: generatePassword(16),
      hostname,
      rootPass: password,
      osId,
      ips: ips.map((i) => i.address),
      numIps: ipCount,
      ramMb: p.ramMb ?? undefined,
      diskGb: p.diskGb ?? undefined,
      cores: p.cpuCores ?? undefined,
      bandwidthGb: p.bandwidthGb ?? 0,
    };
    const tried: string[] = [];
    if (vpsid) {
      // adopted a VPS an earlier attempt built — nothing to create
    } else if (!candidates.length) {
      await log(svc.id, "create", true, "Placing VPS: Virtualizor auto-select (no node data yet)");
      try {
        vpsid = await createOrAdopt({ ...base, serverGroupId: mc.serverGroupId ?? undefined });
      } catch (e) {
        if (isStorageError(e)) throw new ProvisionError(`Virtualizor couldn't choose a storage on its own. Open Node Monitoring and click Refresh so the panel can pick the node itself, then retry. (${short(e)})`, false);
        throw e;
      }
    } else {
      const nodeRows = await prisma.serverNode.findMany({ where: { serverId: server.id }, select: { externalId: true, meta: true } });
      const sgidOf = (serid: number) => ((nodeRows.find((r) => r.externalId === String(serid))?.meta ?? {}) as { sgid?: string | null }).sgid ?? null;
      // up to 3 nodes; on each, try the ways a master may want the disk described before moving on
      const anyMapped = storages.some((x) => x.serids.length || x.sgids.length);
      const diskGb = p.diskGb ?? 0;
      const rank = (list: VirtStorage[]) =>
        [...new Map(list.map((x) => [x.stid, x])).values()]
          .filter((x) => x.freeGb === null || x.freeGb >= diskGb)
          .sort((a, b) => Number(b.primary) - Number(a.primary) || (b.freeGb ?? 0) - (a.freeGb ?? 0));
      // Virtualizor refuses a plan of one VPS type with a build of another — often as a storage error,
      // which hides the real cause. Check it before trying anything.
      if (mc.planId && mc.virt) {
        const vp = ((await client.plans().catch(() => null))?.plans ?? {})[String(mc.planId)] as Record<string, unknown> | undefined;
        if (vp?.virt && String(vp.virt) !== virt)
          throw new ProvisionError(`VPS type mismatch: this plan builds “${virt}” VPSes but Virtualizor plan “${vp.plan_name ?? mc.planId}” is “${vp.virt}”. Open Products → ${p.name}, choose the Virtualizor plan again and offer OS templates of the same type, then retry.`, false);
      }
      const hintsByNode = new Map<number, NodeHints>();
      for (const n of candidates.slice(0, 3)) {
        // storage candidates, best evidence first:
        // 1) the storage a VPS already running on this node uses (made in Virtualizor's own panel)
        // 2) what Virtualizor's Create VPS form offers for the node, 3) storages the list ties to it,
        // 4) when nothing is tied to the node: every listed storage (a wrong one is only refused)
        const hints = await client.learnNode(n.serid).catch(() => null);
        if (hints) hintsByNode.set(n.serid, hints);
        const learned: VirtStorage[] = hints
          ? [
              ...hints.uuids.map((u) => storages.find((x) => x.uuid === u) ?? { stid: NaN, uuid: u, name: `uuid ${u}`, type: "", primary: false, serids: [], sgids: [], totalGb: null, freeGb: null }),
              ...hints.stids.map((id) => storages.find((x) => x.stid === id) ?? { stid: id, uuid: null, name: `#${id}`, type: "", primary: false, serids: [], sgids: [], totalGb: null, freeGb: null }),
            ]
          : [];
        const own = await client.storagesForServer(n.serid, virt).catch(() => [] as VirtStorage[]);
        const mapped = rank([...own, ...storagesOfNode(storages, String(n.serid), sgidOf(n.serid))]);
        const guesses = learned.length || mapped.length || anyMapped ? [] : rank(storages);
        const seen = new Set<string>();
        const pool = [...learned, ...mapped, ...guesses].filter((st) => {
          const k = `${Number.isFinite(st.stid) ? st.stid : ""}|${st.uuid ?? ""}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        type Attempt = { label: string; storage?: { stid?: number | null; uuid?: string | null }; diskMode: "scalar" | "array" | "plan" };
        // first exactly what Virtualizor's own WHMCS module sends: plan + node + type, no storage —
        // Virtualizor then uses that node's storage for this VPS type
        const attempts: Attempt[] = mc.planId ? [{ label: "Virtualizor plan on this node (like the WHMCS module)", diskMode: "plan" }] : [{ label: "node's primary storage", diskMode: "scalar" }];
        for (const st of pool.slice(0, 5)) {
          const id = Number.isFinite(st.stid) ? st.stid : null;
          const label = `storage ${st.name}${id !== null ? ` (id ${id}${st.freeGb !== null ? `, ${Math.round(st.freeGb)} GB free` : ""})` : ""}${learned.includes(st) ? " — used by VPS on this node" : ""}`;
          // masters differ in how they want the disk: uuid per disk, uuid + stid, or stid with a plain size
          if (st.uuid) attempts.push({ label, storage: { stid: id, uuid: st.uuid }, diskMode: "array" });
          if (st.uuid && id !== null) attempts.push({ label: `${label} [uuid only]`, storage: { uuid: st.uuid }, diskMode: "array" });
          if (id !== null) attempts.push({ label: `${label} [id only]`, storage: { stid: id }, diskMode: "scalar" });
        }
        if (mc.planId) attempts.push({ label: "node's primary storage with the plan's sizes", diskMode: "scalar" });
        const virtMismatch = hints?.virts.length && !hints.virts.includes(virt) ? hints.virts : null;
        const nodeIps: string[] = pickedOk && !droppedPick ? [picked!.address] : [];
        await log(svc.id, "create", true, `Placing VPS: ${n.reason} · ${attempts[0].label}${attempts.length > 2 ? ` (${attempts.length} ways to try)` : ""}`);
        const errs: string[] = [];
        for (const a of attempts) {
          try {
            vpsid = await createOrAdopt({ ...base, ips: nodeIps, numIps: ipCount, serverId: n.serid, storage: a.storage, diskMode: a.diskMode });
            if (a !== attempts[0]) await log(svc.id, "create", true, `Created on ${n.name} using ${a.label}`);
            await prisma.service.update({ where: { id: svc.id }, data: { node: String(n.serid) } });
            break;
          } catch (e) {
            // the chosen IP was taken in Virtualizor meanwhile: build anyway with an IP Virtualizor picks
            if (nodeIps.length && !droppedPick && /\bip\b|ips|address/i.test(short(e)) && !isStorageError(e)) {
              droppedPick = true;
              nodeIps.length = 0;
              await log(svc.id, "create", true, `Virtualizor refused the chosen IP ${picked!.address} (${short(e)}) — letting it assign one`);
              try {
                vpsid = await createOrAdopt({ ...base, ips: [], numIps: ipCount, serverId: n.serid, storage: a.storage, diskMode: a.diskMode });
                await prisma.service.update({ where: { id: svc.id }, data: { node: String(n.serid) } });
                break;
              } catch (e2) {
                if (!isStorageError(e2)) throw e2;
                errs.push(`${a.label}: ${short(e2)}`);
                continue;
              }
            }
            if (!isStorageError(e)) throw e;
            errs.push(`${a.label}: ${short(e)}`);
          }
        }
        if (vpsid) break;
        const distinct = [...new Set(errs.map((x) => x.replace(/^.*?: /, "")))];
        tried.push(`${n.name} (${attempts.length} tries: ${distinct.join(" / ")}${virtMismatch ? `; VPSes on this node are type ${virtMismatch.join("/")}, this plan builds ${virt}` : ""})`);
        await log(svc.id, "create", false, `Node ${n.name} refused all ${attempts.length} storage options — trying the next node`, { attempts: errs, learnedFromNode: hints, storagesOffered: own, storagesListed: storages });
      }
      if (!vpsid)
        throw new ProvisionError(
          `Virtualizor refused every way of placing the disk on ${tried.join("; ")}. ${[...hintsByNode.values()].some((h) => h.virts.length && !h.virts.includes(virt)) ? `The VPS type doesn't match: pick a Virtualizor plan and OS templates of the same type as the node's VPSes (Products → ${p.name}). ` : ""}Open Admin → Node Monitoring → Diagnose on ${candidates[0].name} and send the report to support — it shows exactly what this master expects.`,
          false,
        );
    }
  }
  // record the IPs the VPS really has in Virtualizor (whatever was requested)
  const actual = await client.vpsIps(vpsid).catch(() => [] as string[]);
  const addresses = actual.length ? actual : ips.map((i) => i.address);
  if (actual.length) await recordServiceIps(svc.id, server.id, actual, "PROVISIONED", { note: "VPS created" });
  void import("./virtualizor-ips").then((m) => m.syncVirtualizorIps(server)).catch(() => null);
  // linked to the customer's existing VPS: the password made up for this attempt isn't theirs — keep only a known one
  await prisma.service.update({ where: { id: svc.id }, data: { status: "ACTIVE", remoteId: vpsid, serverId: server.id, ...(linkedExisting && !svc.passwordEnc ? { passwordEnc: null } : {}) } });
  await log(svc.id, "create", true, linkedExisting ? `Linked to existing Virtualizor VPS ${vpsid} (${addresses.join(", ") || "no IP read yet"}) — no welcome email sent, the customer already has it` : `Virtualizor VPS ${vpsid} created with ${addresses.join(", ") || "IPs assigned by Virtualizor"}`);
  return { password, username: loginUserOf(svc.osTemplate), hostname, ip: addresses[0] ?? "", linkedExisting };
}

// ───────────────────────── dispatcher ─────────────────────────

const kindOf = (svc: FullService) => ((svc.virtType ?? svc.product.virtType) === "LXC" ? "lxc" : "qemu") as "qemu" | "lxc";

function requireRemote(svc: FullService) {
  if (!svc.server || !svc.remoteId || (svc.product.provisioner === "PROXMOX" && !svc.node)) throw new ProvisionError("Service has not been provisioned on a hypervisor yet", false);
  return { server: svc.server, remoteId: svc.remoteId, node: svc.node ?? "" };
}

/** One hypervisor operation per service at a time (prevents duplicate VMs / conflicting power actions). */
async function withServiceLock<T>(serviceId: string, fn: () => Promise<T>): Promise<T> {
  const { redis } = await import("../../jobs/queues");
  const key = `crapplet:lock:service:${serviceId}`;
  const token = generatePassword(12);
  const ok = await redis().set(key, token, "PX", 30 * 60_000, "NX");
  if (!ok) throw new ProvisionError("Another operation is already running for this service — will retry", true);
  try {
    return await fn();
  } finally {
    // release only if we still own it
    await redis().eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, key, token);
  }
}

export async function runProvisionAction(serviceId: string, action: ProvisionAction, params: Record<string, unknown> = {}) {
  if (action === "sync") return runProvisionActionUnlocked(serviceId, action, params);
  const before = await prisma.service.findUnique({ where: { id: serviceId }, select: { status: true, resellerId: true } });
  let ok = false;
  try {
    const r = await withServiceLock(serviceId, () => runProvisionActionUnlocked(serviceId, action, params));
    ok = true;
    return r;
  } finally {
    // the order's status follows its services (pending → active → suspended → terminated)
    const { syncOrderForService } = await import("../orders/status");
    await syncOrderForService(serviceId);
    // tell the reseller's website what changed
    if (before?.resellerId) {
      const after = await prisma.service.findUnique({ where: { id: serviceId }, select: { status: true } });
      const event =
        after?.status === "ACTIVE" && before.status === "SUSPENDED" ? "service.unsuspended"
        : after?.status === "ACTIVE" && before.status !== "ACTIVE" ? "service.active"
        : after?.status === "SUSPENDED" && before.status !== "SUSPENDED" ? "service.suspended"
        : after?.status === "TERMINATED" && before.status !== "TERMINATED" ? "service.terminated"
        : ok && action === "reinstall" ? "service.reinstalled"
        : null;
      if (event) {
        const { notifyReseller, serviceEventData } = await import("../reseller/webhooks");
        const data = await serviceEventData(serviceId);
        if (data) await notifyReseller(before.resellerId, event, data);
      }
    }
  }
}

/** Services imported from WHMCS know their VMID but often not the Proxmox node — look it up once and store it. */
async function ensureNode(svc: FullService) {
  if (svc.product.provisioner !== "PROXMOX" || svc.node || !svc.remoteId || !svc.server) return svc;
  const vm = (await proxmoxFor(svc.server).resources("vm")).find((r) => String(r.vmid) === String(svc.remoteId));
  if (vm) {
    await prisma.service.update({ where: { id: svc.id }, data: { node: vm.node, virtType: vm.type === "lxc" ? "LXC" : "KVM" } });
    svc.node = vm.node;
    svc.virtType = vm.type === "lxc" ? "LXC" : "KVM";
  }
  return svc;
}

async function runProvisionActionUnlocked(serviceId: string, action: ProvisionAction, params: Record<string, unknown> = {}) {
  const svc = await ensureNode(await loadService(serviceId));
  const prov = svc.product.provisioner;
  const settings = await getSettings();
  const name = svc.user.firstName;
  const vars = { name, productName: svc.product.name, hostname: svc.hostname ?? "", serviceId: svc.id };
  // marks when the worker picked the action up — the service page shows it as "running"
  if (action !== "create" && !(action === "sync" && params.quiet)) await log(svc.id, `${action}_started`, true, "Started");

  try {
    switch (action) {
      case "create": {
        if (svc.status === "ACTIVE") return { skipped: "already active" };
        if (prov === "CPANEL") {
          await prisma.service.update({ where: { id: svc.id }, data: { status: "PROVISIONING" } });
          await log(svc.id, "create", true, `Provisioning started — hosting account${svc.status === "FAILED" ? " (retry)" : ""}`);
          const r = await cpanelCreate(svc);
          const host = r.server.hostname.replace(/^https?:\/\//, "").replace(/[:/].*$/, "");
          await queueEmail(
            "service.hosting_ready",
            svc.user.email,
            { ...vars, domain: r.domain, username: r.username, password: r.password, ip: r.ip, serverHost: host, cpanelUrl: `https://${host}:2083`, whmUrl: r.reseller ? `https://${host}:2087` : "", webmailUrl: `https://${host}:2096`, nameservers: r.nameservers.join(", "), reseller: r.reseller ? "yes" : "" },
            svc.userId,
          );
          return { ok: true, username: r.username };
        }
        if (prov !== "PROXMOX" && prov !== "VIRTUALIZOR") {
          await prisma.service.update({ where: { id: svc.id }, data: { status: "ACTIVE" } });
          await queueEmail("service.activated", svc.user.email, vars, svc.userId);
          return { ok: true };
        }
        await prisma.service.update({ where: { id: svc.id }, data: { status: "PROVISIONING" } });
        await log(svc.id, "create", true, `Provisioning started${svc.status === "FAILED" ? " (retry)" : ""}`);
        const r = prov === "PROXMOX" ? await proxmoxCreate(svc) : await virtualizorCreate(svc);
        const { linkedExisting, ...details } = r as typeof r & { linkedExisting?: boolean };
        if (!linkedExisting) await queueEmail("service.vps_ready", svc.user.email, { ...vars, ...details, os: svc.osTemplate?.name ?? "" }, svc.userId);
        return { ok: true, ip: r.ip };
      }
      case "suspend": {
        const reason = String(params.reason ?? "Suspended by administrator");
        // an automatic (overdue) suspension that waited in the queue: if the invoice was paid meanwhile, don't suspend
        if (params.autoEventId && reason.startsWith("Overdue")) {
          const { overdueCount } = await import("../billing/hooks");
          if (!(await overdueCount(svc.id))) {
            await prisma.service.update({ where: { id: svc.id }, data: { suspendReason: null } });
            await prisma.automationEvent.update({ where: { id: String(params.autoEventId) }, data: { message: `Not suspended — the overdue invoice was paid before the suspension ran (${reason})` } }).catch(() => undefined);
            await log(svc.id, action, true, "Not suspended — the overdue invoice was paid before the suspension ran");
            return { ok: true };
          }
        }
        // a VPS with no hypervisor link (imported / never built): suspend it in the panel, and say so
        const unlinked = (prov === "PROXMOX" || prov === "VIRTUALIZOR") && (!svc.server || !svc.remoteId);
        if (unlinked) await log(svc.id, action, true, "No VPS is linked to this service — suspended in the panel only (billing / client area). Link the VPS id to suspend it on the server too.");
        if (unlinked) {
          /* nothing to do on a hypervisor */
        } else if (prov === "CPANEL") await cpanelSuspend(svc, reason);
        else if (prov === "PROXMOX") {
          const { server, remoteId, node } = requireRemote(svc);
          const c = proxmoxFor(server);
          const st = await c.guestStatus(node, kindOf(svc), remoteId);
          if (st.status === "running") await c.power(node, kindOf(svc), remoteId, "stop");
        } else if (prov === "VIRTUALIZOR") {
          const { server, remoteId } = requireRemote(svc);
          await virtualizorFor(server).suspend(remoteId);
        }
        await prisma.service.update({ where: { id: svc.id }, data: { status: "SUSPENDED", suspendReason: reason } });
        await log(svc.id, action, true, reason);
        if (params.notify !== false) await queueEmail("service.suspended", svc.user.email, { ...vars, reason }, svc.userId);
        {
          const { alertStaffLater, alertServiceState } = await import("../email/staff-alerts");
          alertStaffLater(() => alertServiceState(svc.id, "suspended", reason));
        }
        return { ok: true };
      }
      case "unsuspend": {
        // a VPS with no hypervisor link (imported / never built) was suspended in the panel only — unsuspend it there too
        const unlinked = (prov === "PROXMOX" || prov === "VIRTUALIZOR") && (!svc.server || !svc.remoteId);
        if (unlinked) await log(svc.id, action, true, "No VPS is linked to this service — unsuspended in the panel only (billing / client area).");
        else if (prov === "CPANEL") await cpanelUnsuspend(svc);
        else if (prov === "PROXMOX") {
          const { server, remoteId, node } = requireRemote(svc);
          await proxmoxFor(server).power(node, kindOf(svc), remoteId, "start");
        } else if (prov === "VIRTUALIZOR") {
          const { server, remoteId } = requireRemote(svc);
          try {
            await virtualizorFor(server).unsuspend(remoteId);
          } catch (e) {
            // already running in Virtualizor (unsuspended there by hand) — nothing left to do on the server
            if (!/not suspended|already|isn.t suspended/i.test(String((e as Error).message))) throw e;
            await log(svc.id, action, true, `Virtualizor says the VPS isn't suspended (${short(e)}) — marked active`);
          }
        }
        await prisma.service.update({ where: { id: svc.id }, data: { status: "ACTIVE", suspendReason: null } });
        await log(svc.id, action, true);
        if (params.notify !== false) await queueEmail("service.unsuspended", svc.user.email, vars, svc.userId);
        return { ok: true };
      }
      case "terminate": {
        if (prov === "CPANEL") await cpanelTerminate(svc);
        else if (svc.remoteId && svc.server) {
          if (prov === "PROXMOX" && svc.node) {
            const c = proxmoxFor(svc.server);
            const kind = kindOf(svc);
            const st = await c.guestStatus(svc.node, kind, svc.remoteId).catch(() => null);
            if (st) {
              if (st.status === "running") await c.power(svc.node, kind, svc.remoteId, "stop");
              await c.destroy(svc.node, kind, svc.remoteId);
            }
          } else if (prov === "VIRTUALIZOR") await virtualizorFor(svc.server).terminate(svc.remoteId);
        }
        {
          const { trackServiceIps } = await import("./ip-history");
          await trackServiceIps(svc.id, "VIRTUALIZOR", { note: "Found changed in Virtualizor" });
        }
        await prisma.$transaction(async (tx) => {
          await releaseServiceIps(tx, svc.id, { quarantine: params.quarantine !== false });
          const reason = typeof params.reason === "string" && params.reason.trim() ? params.reason.trim().slice(0, 300) : null;
          await tx.service.update({ where: { id: svc.id }, data: { status: "TERMINATED", terminationDate: new Date(), ...(reason ? { terminationReason: reason } : {}) } });
        });
        await log(svc.id, action, true);
        await (await import("./ip-history")).trackServiceIps(svc.id, "TERMINATED", { note: "Service terminated", actorId: typeof params.actorId === "string" ? params.actorId : null });
        // the service is gone — stop billing for it
        const { cancelServiceInvoices } = await import("../billing/termination");
        await cancelServiceInvoices(svc.id, { actorId: typeof params.actorId === "string" ? params.actorId : null }).catch((e) => console.error("[terminate] invoice cleanup failed", svc.id, (e as Error).message));
        if (params.notify !== false) await queueEmail("service.terminated", svc.user.email, vars, svc.userId);
        {
          const { alertStaffLater, alertServiceState } = await import("../email/staff-alerts");
          alertStaffLater(() => alertServiceState(svc.id, "terminated", typeof params.reason === "string" ? params.reason : undefined));
        }
        return { ok: true };
      }
      case "hard_reset": {
        if (prov === "CPANEL") throw new ProvisionError("Power actions don't apply to hosting accounts", false);
        if (svc.status !== "ACTIVE") throw new ProvisionError(`Power actions are not allowed while the service is ${svc.status}`, false);
        const { server, remoteId, node } = requireRemote(svc);
        if (prov === "PROXMOX") {
          const c = proxmoxFor(server);
          if (kindOf(svc) === "qemu") await c.power(node, "qemu", remoteId, "reset");
          else {
            await c.power(node, "lxc", remoteId, "stop");
            await c.power(node, "lxc", remoteId, "start");
          }
        } else if (prov === "VIRTUALIZOR") {
          // Virtualizor has no reset — cut the power, then start it again
          const c = virtualizorFor(server);
          await c.power(remoteId, "poweroff");
          await new Promise((ok) => setTimeout(ok, 5000));
          await c.power(remoteId, "start");
        }
        await log(svc.id, action, true, "Hard reset (power cut and restart)");
        return { ok: true };
      }
      case "start":
      case "stop":
      case "shutdown":
      case "reboot": {
        if (prov === "CPANEL") throw new ProvisionError("Power actions don't apply to hosting accounts", false);
        if (svc.status !== "ACTIVE") throw new ProvisionError(`Power actions are not allowed while the service is ${svc.status}`, false);
        const { server, remoteId, node } = requireRemote(svc);
        if (prov === "PROXMOX") await proxmoxFor(server).power(node, kindOf(svc), remoteId, action);
        else if (prov === "VIRTUALIZOR") {
          const map = { start: "start", stop: "poweroff", shutdown: "stop", reboot: "restart" } as const;
          await virtualizorFor(server).power(remoteId, map[action]);
        }
        await log(svc.id, action, true);
        return { ok: true };
      }
      case "reset_password": {
        const { server, remoteId, node } = requireRemote(svc);
        // a password the customer/staff chose arrives encrypted (it sits in the job queue)
        const chosen = (params.password as string) || (params.passwordEnc ? decrypt(String(params.passwordEnc)) : "");
        const password = chosen && isVpsSafePassword(chosen) ? chosen : generatePassword(18);
        if (prov === "CPANEL") await cpanelPassword(svc, password);
        else if (prov === "PROXMOX") {
          if (kindOf(svc) === "lxc") throw new ProvisionError("Password reset for LXC containers is not supported by the Proxmox API — use Reinstall", false);
          const c = proxmoxFor(server);
          await c.setConfig(node, "qemu", remoteId, { cipassword: password });
          await c.regenerateCloudInit(node, remoteId).catch(() => undefined);
          await c.power(node, "qemu", remoteId, "reboot");
        } else if (prov === "VIRTUALIZOR") await virtualizorFor(server).changeRootPassword(remoteId, password);
        await prisma.service.update({ where: { id: svc.id }, data: { passwordEnc: encrypt(password) } });
        await log(svc.id, action, true);
        return { ok: true };
      }
      case "change_package": {
        if (prov !== "CPANEL") throw new ProvisionError("Package changes are for hosting accounts", false);
        const pkg = String(params.package ?? "");
        if (!pkg) throw new ProvisionError("Choose the WHM package", false);
        await cpanelChangePackage(svc, pkg);
        await log(svc.id, action, true, `Package changed to ${pkg}`);
        return { ok: true };
      }
      case "change_plan": {
        // the service already points at the new plan (billing was changed first) — make the server match
        const upgradeId = String(params.upgradeId ?? "");
        const up = upgradeId ? await prisma.serviceUpgrade.findUnique({ where: { id: upgradeId } }) : null;
        const notes: string[] = [];
        try {
          if (prov === "CPANEL") {
            const pkg = ((svc.product.moduleConfig ?? {}) as { cpanel?: { package?: string } }).cpanel?.package;
            if (!pkg) throw new ProvisionError(`Plan "${svc.product.name}" has no WHM package — set it under Products → Provisioning`, false);
            await cpanelChangePackage(svc, pkg);
            notes.push(`WHM package → ${pkg}`);
          } else if (prov === "VIRTUALIZOR") {
            const { server, remoteId } = requireRemote(svc);
            const c = virtualizorFor(server);
            const { serverResources } = await import("../billing/upgrades");
            const want = await serverResources(svc.product, c);
            const r = await c.resizeVps(remoteId, want);
            notes.push(`${want.cores ?? "?"} cores, ${want.ramMb ?? "?"} MB RAM${want.diskGb ? `, ${want.diskGb} GB disk` : ""}`);
            if (r.diskKept) notes.push(`disk kept at ${r.diskKept} GB (disks are never shrunk)`);
            if (r.mismatch.length) throw new ProvisionError(`Virtualizor accepted the change but reports: ${r.mismatch.join("; ")}`, false);
          } else if (prov === "PROXMOX") {
            const { server, remoteId, node } = requireRemote(svc);
            const c = proxmoxFor(server);
            const kind = kindOf(svc);
            const extraRamGb = Number(((svc.config ?? {}) as Record<string, unknown>).extra_ram_gb ?? 0);
            const ram = (svc.product.ramMb ?? 1024) + extraRamGb * 1024;
            await c.setConfig(node, kind, remoteId, { cores: svc.product.cpuCores ?? 1, memory: ram });
            notes.push(`${svc.product.cpuCores ?? 1} cores, ${ram} MB RAM`);
            if (svc.product.diskGb) {
              const disk = kind === "lxc" ? "rootfs" : ((((svc.product.moduleConfig ?? {}) as { proxmox?: { disk?: string } }).proxmox?.disk) || "scsi0");
              const conf = await c.config(node, kind, remoteId);
              const size = Number(String(conf[disk] ?? "").match(/size=(\d+)G/)?.[1] ?? 0);
              if (size && size < svc.product.diskGb) {
                await c.resizeDisk(node, kind, remoteId, disk, svc.product.diskGb);
                notes.push(`disk ${size} → ${svc.product.diskGb} GB`);
              } else if (size > svc.product.diskGb) notes.push(`disk kept at ${size} GB (disks are never shrunk)`);
            }
          }
          if (up) {
            await prisma.serviceUpgrade.update({ where: { id: up.id }, data: { status: "DONE", message: notes.join("; ") || "Done" } });
            const { notifyDone } = await import("../billing/upgrades");
            await notifyDone(up.id).catch(() => undefined);
          }
          await log(svc.id, action, true, `Plan changed to ${svc.product.name}${notes.length ? ` — ${notes.join("; ")}` : ""}`);
          return { ok: true };
        } catch (e) {
          if (up) await prisma.serviceUpgrade.update({ where: { id: up.id }, data: { status: "FAILED", message: e instanceof Error ? e.message : String(e) } });
          throw e;
        }
      }
      case "reinstall": {
        if (prov === "CPANEL") throw new ProvisionError("Reinstall doesn't apply to hosting accounts", false);
        const osTemplateId = String(params.osTemplateId ?? svc.osTemplateId);
        const os = await prisma.osTemplate.findUniqueOrThrow({ where: { id: osTemplateId } });
        // the password chosen in the reinstall window, otherwise a strong random one
        const chosen = (params.passwordEnc ? decrypt(String(params.passwordEnc)) : "");
        const password = chosen && isVpsSafePassword(chosen) ? chosen : generatePassword(18);
        if (prov === "PROXMOX") {
          const { server, remoteId, node } = requireRemote(svc);
          const c = proxmoxFor(server);
          const kind = kindOf(svc);
          const st = await c.guestStatus(node, kind, remoteId).catch(() => null);
          if (st) {
            if (st.status === "running") await c.power(node, kind, remoteId, "stop");
            await c.destroy(node, kind, remoteId);
          }
          await prisma.service.update({ where: { id: svc.id }, data: { osTemplateId: os.id, passwordEnc: encrypt(password), status: "PROVISIONING" } });
          const fresh = await loadService(svc.id);
          const r = await proxmoxCreate(fresh); // re-uses the same VMID, node and IPs
          await queueEmail("service.vps_ready", svc.user.email, { ...vars, ...r, os: os.name }, svc.userId);
        } else if (prov === "VIRTUALIZOR") {
          const { server, remoteId } = requireRemote(svc);
          if (!os.virtualizorOsId) throw new ProvisionError("OS has no Virtualizor id", false);
          // a run interrupted by a restart must never send a second rebuild — keep the one already sent
          const sent = recall<{ passwordEnc: string }>("vzRebuild");
          let login = password;
          if (sent) login = decrypt(sent.passwordEnc);
          else {
            await remember("vzRebuild", { passwordEnc: encrypt(password) });
            await virtualizorFor(server).rebuild(remoteId, os.virtualizorOsId, password);
          }
          await prisma.service.update({ where: { id: svc.id }, data: { osTemplateId: os.id, passwordEnc: encrypt(login), username: loginUserOf(os) } });
          await queueEmail("service.vps_ready", svc.user.email, { ...vars, password: login, username: loginUserOf(os), ip: svc.ips[0]?.address ?? "", os: os.name }, svc.userId);
        }
        await log(svc.id, action, true, `Reinstalled with ${os.name}`);
        return { ok: true };
      }
      case "change_ip": {
        if (prov !== "VIRTUALIZOR") throw new ProvisionError("Changing IPs from the panel works for Virtualizor VPS only", false);
        // repeating an interrupted IP change would swap the IP a second time
        if (isResumedRun()) throw new ProvisionError("The IP change was interrupted by a panel restart — check the VPS's IPs before changing them again", false);
        const ips = Array.isArray(params.ips) ? (params.ips as string[]) : undefined;
        return { ok: true, ...(await replaceVirtualizorIps(svc.id, ips, typeof params.by === "string" ? params.by : null)) };
      }
      case "sync": {
        if (svc.product.provisioner === "VIRTUALIZOR" && svc.remoteId) return { ok: true, status: await syncVirtualizorService(svc.id) };
        const status = await liveStatus(svc.id);
        return { ok: true, status };
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await log(svc.id, action, false, msg);
    if (action === "create") {
      const retryable = e instanceof ProvisionError || e instanceof HostingError ? e.retryable : true;
      if (!retryable) await markCreateFailed(svc.id, msg);
    }
    throw e;
  }
  void settings;
  return { ok: true };
}

export async function markCreateFailed(serviceId: string, error: string) {
  const svc = await prisma.service.update({ where: { id: serviceId }, data: { status: "FAILED" }, include: { product: true, user: true, server: { select: { name: true } } } });
  const { explainProvisionError } = await import("./explain");
  const x = explainProvisionError(error, { provisioner: svc.product.provisioner, productId: svc.product.id, productName: svc.product.name, serverName: svc.server?.name });
  if (svc.resellerId) {
    const { notifyReseller, serviceEventData } = await import("../reseller/webhooks");
    const data = await serviceEventData(serviceId);
    if (data) await notifyReseller(svc.resellerId, "service.failed", { ...data, error: "Setup failed — our team has been alerted and will retry or refund." });
  }
  const { alertStaff, adminLink } = await import("../email/staff-alerts");
  await alertStaff("service.provisioning_failed", { vars: { serviceId, productName: svc.product.name, clientEmail: svc.user.email, error: `${x.title}. Why: ${x.cause} — What to do: ${x.fix}${x.cause !== error ? ` (Original error: ${error})` : ""}` }, link: adminLink(`/admin/services/${serviceId}`) });
}

// ───────────────────────── read-only live data ─────────────────────────

/**
 * Make IP Management match the VPS: its real IPs become ALLOCATED to the service (first = primary);
 * IPs the panel had given the service but the VPS doesn't have go back to the pool.
 */
export async function recordServiceIps(serviceId: string, serverId: string, actual: string[], source: import("./ip-history").IpSource = "VIRTUALIZOR", opts: { actorId?: string | null; note?: string } = {}) {
  const { trackServiceIps } = await import("./ip-history");
  // anything not yet in the history (e.g. changed in Virtualizor before this) is recorded first
  await trackServiceIps(serviceId, "VIRTUALIZOR", { note: "Found changed in Virtualizor" });
  const others = await prisma.ipAddress.findMany({ where: { address: { in: actual }, serviceId: { not: null, notIn: [serviceId] } }, select: { serviceId: true } });
  await prisma.$transaction(async (tx) => {
    await tx.ipAddress.updateMany({
      where: { serviceId, address: { notIn: actual } },
      data: { serviceId: null, status: "AVAILABLE", isPrimary: false, reservedById: null, reservedOrderId: null, reservedUntil: null },
    });
    for (const [n, address] of actual.entries()) {
      await tx.ipAddress.upsert({
        where: { address },
        update: { status: "ALLOCATED", serviceId, serverId, isPrimary: n === 0, reservedById: null, reservedOrderId: null, reservedUntil: null },
        create: { address, version: address.includes(":") ? 6 : 4, status: "ALLOCATED", serviceId, serverId, isPrimary: n === 0, notes: "Assigned by Virtualizor" },
      });
    }
  });
  await trackServiceIps(serviceId, source, opts);
  // an IP moved here from another of our services: that one lost it
  if (others.length) await trackServiceIps(others.map((o) => o.serviceId!), "VIRTUALIZOR", { note: "Moved to another service" });
}

export type LiveState = "running" | "stopped" | "suspended" | "locked" | "unknown";
/** Virtualizor's status codes + the VPS row → one state with a human reason. */
function virtualizorState(code: number | undefined, row: Record<string, unknown> = {}): { state: LiveState; reason?: string } {
  const suspended = String(row.suspended ?? "0") !== "0" && row.suspended !== "" && row.suspended !== false;
  if (suspended || code === 2) return { state: "suspended", reason: row.suspend_reason ? String(row.suspend_reason) : undefined };
  const lock = row.locked ?? row.lock;
  if (lock && String(lock) !== "0" && String(lock) !== "") return { state: "locked", reason: String(lock) === "1" ? "Locked by Virtualizor (a task is running)" : String(lock) };
  if (code === 1) return { state: "running" };
  if (code === 0) return { state: "stopped" };
  if (row.status !== undefined) return { state: String(row.status) === "1" ? "running" : "stopped" };
  return { state: "unknown" };
}

/** Live state for many services at once — one Virtualizor call per master (list pages, client area). */
const ipRefreshAt = new Map<string, number>();
/** Services with no IP on record get one quiet refresh from Virtualizor (at most every 10 minutes each). */
function refreshMissingIps(ids: string[]) {
  const now = Date.now();
  for (const id of ids.slice(0, 10)) {
    if ((ipRefreshAt.get(id) ?? 0) > now - 10 * 60_000) continue;
    ipRefreshAt.set(id, now);
    void syncVirtualizorService(id).catch(() => undefined);
  }
}

const oneStateCache = new Map<string, { at: number; st: { state: LiveState; reason?: string } }>();
/** One VPS's state from its own status call and row (used when the bulk status call leaves it out). */
async function oneVpsState(client: VirtualizorClient, serverId: string, vpsid: string): Promise<{ state: LiveState; reason?: string }> {
  const key = `${serverId}:${vpsid}`;
  const hit = oneStateCache.get(key);
  if (hit && hit.at > Date.now() - 60_000) return hit.st;
  const [codes, r] = await Promise.all([client.vpsStatus([vpsid]).catch(() => ({}) as Record<string, number>), client.getVps(vpsid).catch(() => null)]);
  const row = pickVps(r, vpsid);
  const st = r === null ? { state: "unknown" as LiveState, reason: "Virtualizor didn't answer" } : !row ? { state: "unknown" as LiveState, reason: "Not found in Virtualizor" } : virtualizorState(codes[vpsid], row);
  oneStateCache.set(key, { at: Date.now(), st });
  return st;
}

export async function liveStates(serviceIds: string[]) {
  const svcs = await prisma.service.findMany({ where: { id: { in: serviceIds.slice(0, 200) }, remoteId: { not: null } }, include: { server: true, product: { select: { provisioner: true } }, _count: { select: { ips: true } } } });
  refreshMissingIps(svcs.filter((s) => s.product.provisioner === "VIRTUALIZOR" && s.server && !s._count.ips && ["ACTIVE", "SUSPENDED"].includes(s.status)).map((s) => s.id));
  const out: Record<string, { state: LiveState; reason?: string }> = {};
  const byServer = new Map<string, typeof svcs>();
  for (const s of svcs) if (s.server && s.product.provisioner === "VIRTUALIZOR") byServer.set(s.server.id, [...(byServer.get(s.server.id) ?? []), s]);
  // hosting accounts: the panel's own status is authoritative (WHM has no cheap bulk status call)
  for (const s of svcs) if (s.product.provisioner === "CPANEL") out[s.id] = { state: s.status === "SUSPENDED" ? "suspended" : s.status === "ACTIVE" ? "running" : "unknown" };
  await Promise.all(
    [...byServer.values()].map(async (list) => {
      const client = virtualizorFor(list[0].server!);
      const codes = await client.vpsStatus(list.map((s) => s.remoteId!)).catch(() => null);
      const missing: typeof list = [];
      for (const s of list) {
        const st = codes ? virtualizorState(codes[s.remoteId!]) : { state: "unknown" as LiveState };
        if (st.state === "unknown") missing.push(s);
        else out[s.id] = st;
      }
      // the bulk call didn't say for these: read each VPS (a few at a time; remembered for a minute)
      for (let i = 0; i < missing.length; i += 6)
        await Promise.all(
          missing.slice(i, i + 6).map(async (s) => {
            out[s.id] = await oneVpsState(client, list[0].server!.id, s.remoteId!);
          }),
        );
    }),
  );
  await Promise.all(
    svcs
      .filter((s) => s.product.provisioner === "PROXMOX")
      .slice(0, 30)
      .map(async (s) => {
        const l = await liveStatus(s.id).catch(() => null);
        out[s.id] = l ? { state: (l.state === "running" ? "running" : l.state === "stopped" ? "stopped" : "unknown") as LiveState } : { state: "unknown" };
      }),
  );
  return out;
}

/** Pull the truth from Virtualizor for one service: IPs, node, hostname, state. */
export async function syncVirtualizorService(serviceId: string) {
  const svc = await loadService(serviceId);
  if (svc.product.provisioner !== "VIRTUALIZOR" || !svc.server || !svc.remoteId) throw new ProvisionError("This service has no Virtualizor VPS yet", false);
  const client = virtualizorFor(svc.server);
  const row = await client.findVps(svc.remoteId);
  if (!row) throw new ProvisionError(`VPS ${svc.remoteId} wasn't found on ${svc.server.name} — it may have been deleted in Virtualizor`, false);
  const ips = await client.vpsIps(svc.remoteId).catch(() => [] as string[]);
  if (ips.length) await recordServiceIps(svc.id, svc.server.id, ips);
  const { osTemplateForVps } = await import("./virtualizor-os");
  const osId = await osTemplateForVps(svc.server, row as Record<string, unknown>).catch(() => null);
  const osRow = osId ? await prisma.osTemplate.findUnique({ where: { id: osId }, select: { family: true, name: true, remoteName: true } }) : null;
  const user = osRow && (!svc.username || ["root", "Administrator"].includes(svc.username)) ? loginUserOf(osRow) : null;
  await prisma.service.update({ where: { id: svc.id }, data: { ...(row.serid !== undefined ? { node: String(row.serid) } : {}), ...(row.hostname ? { hostname: String(row.hostname) } : {}), ...(osId ? { osTemplateId: osId } : {}), ...(user && user !== svc.username ? { username: user } : {}) } });
  const osName = osId ? (await prisma.osTemplate.findUnique({ where: { id: osId }, select: { name: true } }))?.name : null;
  const codes = await client.vpsStatus([svc.remoteId]).catch(() => ({}) as Record<string, number>);
  const st = virtualizorState(codes[svc.remoteId], row);
  await log(svc.id, "sync", true, `Synced from Virtualizor: ${ips.join(", ") || "no IPs"}${osName ? ` · ${osName}` : ""} · node ${row.serid ?? "?"} · ${st.state}`);
  return { ips, node: row.serid ?? null, hostname: row.hostname ?? null, ...st };
}

/** Give the VPS correct IPs from Virtualizor's own pools for its node (or the given ones). */
export async function replaceVirtualizorIps(serviceId: string, newIps?: string[], actorId?: string | null) {
  const svc = await loadService(serviceId);
  if (svc.product.provisioner !== "VIRTUALIZOR" || !svc.server || !svc.remoteId) throw new ProvisionError("This service has no Virtualizor VPS yet", false);
  const client = virtualizorFor(svc.server);
  const before = await client.vpsIps(svc.remoteId).catch(() => [] as string[]);
  // IPs staff blocked / quarantined in IP Management, or the IP sync saw locked, are never handed out either
  const panelBlocked = (await prisma.ipAddress.findMany({ where: { serverId: svc.server.id, status: { in: ["BLOCKED", "QUARANTINED", "MAINTENANCE"] }, serviceId: null }, select: { address: true } })).map((i) => i.address);
  await client.replaceIps(svc.remoteId, newIps, panelBlocked);
  // fresh read: the guard's kept answer is from before the change
  const after = await client.fresher().vpsIps(svc.remoteId).catch(() => [] as string[]);
  if (after.length) await recordServiceIps(svc.id, svc.server.id, after, "CHANGE_IP", { actorId, note: newIps?.length ? "Chosen IPs" : "New IPs from the pool" });
  void import("./virtualizor-ips").then((m) => m.syncVirtualizorIps(svc.server!)).catch(() => null);
  await log(svc.id, "change_ip", true, `IPs changed in Virtualizor: ${before.join(", ") || "none"} → ${after.join(", ") || "?"}`);
  return { before, after };
}

export async function liveStatus(serviceId: string) {
  {
    const s = await loadService(serviceId);
    if (s.product.provisioner === "CPANEL") return s.server && s.remoteId ? cpanelStatus(s) : { state: "unknown" as const, reason: "Not created yet" };
  }
  const svc = await ensureNode(await loadService(serviceId));
  if (!svc.server || !svc.remoteId) return null;
  if (svc.product.provisioner === "PROXMOX" && svc.node) {
    const st = await proxmoxFor(svc.server).guestStatus(svc.node, kindOf(svc), svc.remoteId);
    return {
      state: st.status,
      cpuPct: Math.round(st.cpu * 1000) / 10,
      cpus: st.cpus,
      memUsedMb: Math.round(st.mem / 1048576),
      memTotalMb: Math.round(st.maxmem / 1048576),
      diskTotalGb: Math.round(st.maxdisk / 1073741824),
      netInMb: Math.round(st.netin / 1048576),
      netOutMb: Math.round(st.netout / 1048576),
      uptimeSec: st.uptime,
    };
  }
  if (svc.product.provisioner === "VIRTUALIZOR") {
    const client = virtualizorFor(svc.server);
    const [r, codes, u] = await Promise.all([client.getVps(svc.remoteId), client.vpsStatus([svc.remoteId]).catch(() => ({}) as Record<string, number>), client.liveUsage(svc.remoteId).catch(() => null)]);
    const v = pickVps(r, svc.remoteId) ?? {};
    const st = virtualizorState(codes[svc.remoteId], v);
    // the service has no IPs on record (or they've changed): take Virtualizor's now
    let liveIps = vpsIpsOf(v as Record<string, unknown>);
    if (!liveIps.length && !svc.ips.length) liveIps = (await client.ipsByVps().catch(() => new Map<string, string[]>())).get(String(svc.remoteId)) ?? [];
    const have = svc.ips.map((i) => i.address);
    if (liveIps.length && (liveIps.length !== have.length || liveIps.some((a) => !have.includes(a)))) {
      await recordServiceIps(svc.id, svc.server.id, liveIps).catch(() => undefined);
      await log(svc.id, "sync", true, `IPs from Virtualizor: ${have.join(", ") || "none"} → ${liveIps.join(", ")}`).catch(() => undefined);
    }
    const n = (x: unknown) => (x === undefined || x === null || x === "" ? undefined : Number(x));
    const running = st.state === "running";
    return {
      ...st,
      source: u?.reachable ? "live" : "plan",
      cpuPct: running ? u?.cpuPct ?? n(v.used_cpu) ?? 0 : 0,
      cpus: n(v.cores),
      memUsedMb: running ? u?.memUsedMb ?? n(v.used_ram) : 0,
      memTotalMb: u?.memTotalMb ?? n(v.ram),
      diskUsedGb: u?.diskUsedGb,
      diskTotalGb: u?.diskTotalGb ?? n(v.space),
      netInBps: running ? u?.netInBps : 0,
      netOutBps: running ? u?.netOutBps : 0,
      uptimeSec: u?.uptimeSec,
      bandwidthUsedGb: u?.bandwidthUsedGb ?? n(v.used_bandwidth),
      bandwidthGb: u?.bandwidthGb ?? n(v.bandwidth),
      ips: liveIps,
      node: v.serid !== undefined ? String(v.serid) : undefined,
    };
  }
  return null;
}

export async function usageHistory(serviceId: string, timeframe: "hour" | "day" | "week" | "month" = "day") {
  const svc = await ensureNode(await loadService(serviceId));
  if (svc.product.provisioner !== "PROXMOX" || !svc.server || !svc.remoteId || !svc.node) return [];
  const rows = await proxmoxFor(svc.server).rrd(svc.node, kindOf(svc), svc.remoteId, timeframe);
  return rows.map((r) => ({ t: r.time, cpu: r.cpu ?? 0, mem: r.mem ?? 0, maxmem: r.maxmem ?? 0, netin: r.netin ?? 0, netout: r.netout ?? 0 }));
}

/** Statuses from which a client may trigger actions. */
export const CLIENT_ACTIONABLE: ServiceStatus[] = ["ACTIVE"];

export function assertClientCan(svc: { status: ServiceStatus }) {
  if (!CLIENT_ACTIONABLE.includes(svc.status)) throw new HttpError(409, `This action isn't available while the service is ${svc.status.toLowerCase()}`);
}

// ───────────────────────── dry-run hypervisor ─────────────────────────

/** In-memory stand-in used when PROVISION_DRY_RUN=true (staging / demos). */
class DryRunProxmox {
  static guests = new Map<string, { status: string; config: Record<string, string | number> }>();
  private static next = 9000;
  async nodes(): Promise<PveNode[]> {
    return [{ node: "pve-dry", status: "online", cpu: 0.1, maxcpu: 32, mem: 8 * 1024 ** 3, maxmem: 128 * 1024 ** 3, disk: 100 * 1024 ** 3, maxdisk: 2000 * 1024 ** 3 }];
  }
  async nextId() {
    return DryRunProxmox.next++;
  }
  async version() {
    return { version: "8.2.4", release: "8.2", repoid: "dry-run" };
  }
  async clusterStatus() {
    return [{ type: "node", name: "pve-dry", online: 1, local: 1 }];
  }
  async resources(type?: "vm" | "storage" | "node") {
    const tpls = await prisma.osTemplate.findMany({ where: { proxmoxKvmVmid: { not: null } } });
    const vms = [
      ...tpls.map((t) => ({ id: `qemu/${t.proxmoxKvmVmid}`, type: "qemu", node: "pve-dry", vmid: t.proxmoxKvmVmid!, name: t.name, template: 1, status: "stopped" })),
      ...[...DryRunProxmox.guests].map(([vmid, g]) => ({ id: `qemu/${vmid}`, type: "qemu", node: "pve-dry", vmid: Number(vmid), name: `vm-${vmid}`, status: g.status, maxmem: 2048 * 1048576, maxdisk: 40 * 1073741824 })),
    ];
    const storage = [{ id: "storage/pve-dry/local-lvm", type: "storage", node: "pve-dry", storage: "local-lvm", disk: 300 * 1073741824, maxdisk: 2000 * 1073741824, status: "available" }];
    if (type === "vm") return vms;
    if (type === "storage") return storage;
    if (type === "node") return [];
    return [...vms, ...storage];
  }
  async guestStatus(_n: string, _k: string, vmid: number | string) {
    const g = DryRunProxmox.guests.get(String(vmid));
    if (!g) throw new Error("not found");
    return { status: g.status, cpu: 0.03, cpus: 2, mem: 512 * 1048576, maxmem: 2048 * 1048576, disk: 0, maxdisk: 40 * 1073741824, netin: 1e7, netout: 2e7, uptime: 3600 };
  }
  async cloneQemu(_n: string, _t: number, p: { newid: number }) {
    DryRunProxmox.guests.set(String(p.newid), { status: "stopped", config: { scsi0: "local-lvm:vm-disk,size=10G" } });
  }
  async createLxc(_n: string, p: Record<string, unknown>) {
    DryRunProxmox.guests.set(String(p.vmid), { status: "stopped", config: {} });
  }
  async setConfig(_n: string, _k: string, vmid: number | string, params: Record<string, unknown>) {
    const g = DryRunProxmox.guests.get(String(vmid));
    if (g) Object.assign(g.config, params);
    return null;
  }
  async config(_n: string, _k: string, vmid: number | string) {
    return DryRunProxmox.guests.get(String(vmid))?.config ?? {};
  }
  async resizeDisk() {}
  async regenerateCloudInit() {}
  async power(_n: string, _k: string, vmid: number | string, action: string) {
    const g = DryRunProxmox.guests.get(String(vmid));
    if (g) g.status = action === "start" || action === "reboot" || action === "reset" ? "running" : "stopped";
    return "UPID:dry";
  }
  async destroy(_n: string, _k: string, vmid: number | string) {
    DryRunProxmox.guests.delete(String(vmid));
  }
  async rrd() {
    const now = Math.floor(Date.now() / 1000);
    return Array.from({ length: 24 }, (_, i) => ({ time: now - (23 - i) * 3600, cpu: 0.05 + Math.random() * 0.2, mem: 6e8 + Math.random() * 3e8, maxmem: 2147483648, netin: Math.random() * 2e5, netout: Math.random() * 4e5 }));
  }
  async snapshots() {
    return [];
  }
}
