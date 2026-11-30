/**
 * Out-of-band management for colocation / dedicated servers through the server's BMC
 * (Dell iDRAC 8/9, HPE iLO 4/5/6, Supermicro, Lenovo XCC … — anything that speaks DMTF Redfish).
 *
 * Staff save the BMC address and login on the service (Admin → service → Server management). The panel
 * then reads, over HTTPS from the API server:
 *  - live power draw (watts now, average / min / max, per power supply) and inlet temperature;
 *  - the hardware: make, model, service tag / serial, BIOS, CPUs, memory, disks, network ports, BMC firmware;
 *  - power state, and can switch it on / off / restart.
 * The BMC usually sits on a management network, so the API server must be able to reach it. BMCs use
 * self-signed certificates, so the certificate isn't checked (these requests only ever go to the
 * address staff entered). The password is stored encrypted and never sent to a browser.
 *
 * Kept in service.config.bmc (settings, encrypted password), .hardware (last inventory) and
 * .power (last reading).
 */
import https from "node:https";
import { prisma } from "../../db";
import { badRequest, HttpError, notFound } from "../../lib/http";
import { decrypt, encrypt } from "../../lib/crypto";

export type BmcType = "idrac" | "ilo" | "supermicro" | "redfish";
export interface BmcConfig {
  type: BmcType;
  address: string;
  port?: number | null;
  username: string;
  passwordEnc?: string | null;
  /** customer sees the BMC address + login on their service page */
  shareLogin?: boolean;
  /** customer can power the server on / off / restart */
  customerPower?: boolean;
}

export const BMC_LABEL: Record<BmcType, string> = { idrac: "Dell iDRAC", ilo: "HPE iLO", supermicro: "Supermicro IPMI", redfish: "Redfish BMC" };
export const RESET_TYPES = ["On", "GracefulShutdown", "ForceOff", "GracefulRestart", "ForceRestart", "PowerCycle"] as const;
export type ResetType = (typeof RESET_TYPES)[number];

type J = Record<string, any>;

const cfgOf = (s: { config: unknown }) => ((s.config ?? {}) as J) || {};

/** BMC settings without the secret (for browsers) */
export function publicBmc(config: unknown, forCustomer = false) {
  const b = (cfgOf({ config }).bmc ?? null) as BmcConfig | null;
  if (!b?.address) return null;
  if (forCustomer) return b.shareLogin ? { type: b.type, label: BMC_LABEL[b.type] ?? "BMC", address: b.address, port: b.port ?? null, username: b.username, hasPassword: !!b.passwordEnc, customerPower: !!b.customerPower } : { type: b.type, label: BMC_LABEL[b.type] ?? "BMC", customerPower: !!b.customerPower };
  const { passwordEnc, ...rest } = b;
  return { ...rest, label: BMC_LABEL[b.type] ?? "BMC", hasPassword: !!passwordEnc };
}

/** strip the BMC secret out of a service's config before it goes to a browser */
export function redactConfig<T extends { config?: unknown }>(s: T): T {
  const c = cfgOf({ config: s.config });
  if (!c.bmc) return s;
  return { ...s, config: { ...c, bmc: publicBmc(c) } };
}

export async function saveBmc(serviceId: string, patch: Partial<BmcConfig> & { password?: string | null }) {
  const s = await prisma.service.findUnique({ where: { id: serviceId }, select: { config: true } });
  if (!s) throw notFound("Service not found");
  const c = cfgOf(s);
  const cur = (c.bmc ?? {}) as BmcConfig;
  const { password, ...rest } = patch;
  const next: BmcConfig = {
    ...cur,
    ...rest,
    type: (rest.type ?? cur.type ?? "redfish") as BmcType,
    address: (rest.address ?? cur.address ?? "").trim(),
    username: (rest.username ?? cur.username ?? "").trim(),
    // undefined = keep, "" / null = clear, string = replace
    passwordEnc: password === undefined ? cur.passwordEnc ?? null : password ? encrypt(password) : null,
  };
  const config = { ...c, bmc: next.address ? next : undefined };
  // a different BMC (address, port, login or type changed) → the old readings may be another server's
  if (next.address !== cur.address || (next.port ?? null) !== (cur.port ?? null) || next.username !== cur.username || next.type !== cur.type || password !== undefined) {
    delete (config as J).hardware;
    delete (config as J).power;
  }
  await prisma.service.update({ where: { id: serviceId }, data: { config: config as never } });
  return publicBmc(config);
}

// ───────────────────────── Redfish ─────────────────────────

class Redfish {
  constructor(
    private host: string,
    private port: number,
    private auth: string,
  ) {}

  req(method: "GET" | "POST", path: string, body?: unknown, timeout = 12_000): Promise<J> {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const r = https.request(
        {
          host: this.host,
          port: this.port,
          path,
          method,
          // BMCs ship self-signed certificates
          rejectUnauthorized: false,
          headers: { Authorization: this.auth, Accept: "application/json", ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}) },
          timeout,
        },
        (res) => {
          let t = "";
          res.setEncoding("utf8");
          res.on("data", (c) => (t += c));
          res.on("end", () => {
            const code = res.statusCode ?? 0;
            let j: J = {};
            try {
              j = t ? JSON.parse(t) : {};
            } catch {
              /* not JSON */
            }
            if (code === 401 || code === 403) return reject(new HttpError(502, "The BMC refused the username or password"));
            if (code === 404) return reject(Object.assign(new HttpError(502, `The BMC has no ${path}`), { notFound: true }));
            if (code >= 400) {
              const msg = j?.error?.["@Message.ExtendedInfo"]?.[0]?.Message ?? j?.error?.message ?? t.slice(0, 200);
              return reject(new HttpError(502, `BMC error ${code}: ${msg}`));
            }
            resolve(j);
          });
        },
      );
      r.on("timeout", () => r.destroy(new Error("timeout")));
      r.on("error", (e) => {
        const m = (e as Error).message;
        reject(new HttpError(502, /timeout|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/i.test(m) ? `Can't reach the BMC at ${this.host} — is it on a network the panel server can reach?` : /ECONNREFUSED/.test(m) ? `The BMC at ${this.host} refused the connection (is Redfish / HTTPS enabled on port ${this.port}?)` : `BMC connection failed: ${m}`));
      });
      if (data) r.write(data);
      r.end();
    });
  }

  get(path: string) {
    return this.req("GET", path);
  }

  /** members of a collection, fetched (at most `max`) */
  async members(path: string, max = 32): Promise<J[]> {
    const c = await this.get(path);
    const links: string[] = (c.Members ?? []).map((m: J) => m["@odata.id"]).filter(Boolean).slice(0, max);
    return Promise.all(links.map((l) => this.get(l).catch(() => ({}) as J)));
  }

  async firstMember(path: string): Promise<{ id: string; data: J }> {
    const c = await this.get(path);
    const id = c.Members?.[0]?.["@odata.id"];
    if (!id) throw new HttpError(502, `The BMC lists nothing under ${path}`);
    return { id, data: await this.get(id) };
  }
}

async function clientFor(serviceId: string) {
  const s = await prisma.service.findUnique({ where: { id: serviceId }, select: { id: true, config: true } });
  if (!s) throw notFound("Service not found");
  const b = cfgOf(s).bmc as BmcConfig | undefined;
  if (!b?.address) throw badRequest("Add the server's BMC (iDRAC / iLO / IPMI) address and login first");
  if (!b.username || !b.passwordEnc) throw badRequest("Save the BMC username and password first");
  const host = b.address.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  const port = b.port || Number(/:(\d+)$/.exec(b.address.replace(/\/.*$/, ""))?.[1]) || 443;
  const auth = "Basic " + Buffer.from(`${b.username}:${decrypt(b.passwordEnc)}`).toString("base64");
  return { rf: new Redfish(host, port, auth), service: s };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const health = (x: J | undefined) => x?.Status?.Health ?? x?.Status?.HealthRollup ?? null;

/** Live power draw (+ inlet temperature) — also kept as the last reading. */
export async function readPower(serviceId: string) {
  const { rf, service } = await clientFor(serviceId);
  const chassis = await rf.members("/redfish/v1/Chassis", 8);
  // the chassis that reports power (iDRAC: System.Embedded.1, iLO: 1, Supermicro: 1)
  let out: J | null = null;
  for (const ch of chassis) {
    const powerLink = ch.Power?.["@odata.id"];
    if (powerLink) {
      const p = await rf.get(powerLink).catch(() => null);
      const pc = p?.PowerControl?.[0];
      if (pc && (num(pc.PowerConsumedWatts) !== null || p?.PowerSupplies?.length)) {
        out = {
          watts: num(pc.PowerConsumedWatts),
          averageWatts: num(pc.PowerMetrics?.AverageConsumedWatts),
          minWatts: num(pc.PowerMetrics?.MinConsumedWatts),
          maxWatts: num(pc.PowerMetrics?.MaxConsumedWatts),
          intervalMin: num(pc.PowerMetrics?.IntervalInMin),
          capacityWatts: num(pc.PowerCapacityWatts),
          capWatts: num(pc.PowerLimit?.LimitInWatts),
          supplies: (p?.PowerSupplies ?? []).map((s: J) => ({
            name: s.Name ?? s.MemberId ?? "PSU",
            health: health(s),
            state: s.Status?.State ?? null,
            inputWatts: num(s.PowerInputWatts),
            outputWatts: num(s.LastPowerOutputWatts) ?? num(s.PowerOutputWatts),
            capacityWatts: num(s.PowerCapacityWatts),
            voltage: num(s.LineInputVoltage),
            model: s.Model ?? null,
          })),
          voltages: (p?.Voltages ?? []).filter((v: J) => /input|pwr|ps/i.test(v.Name ?? "")).slice(0, 4).map((v: J) => ({ name: v.Name, volts: num(v.ReadingVolts) })),
        };
        break;
      }
    }
    // newer Redfish (iLO 6, some Supermicro): EnvironmentMetrics
    const env = ch.EnvironmentMetrics?.["@odata.id"];
    if (env) {
      const e = await rf.get(env).catch(() => null);
      if (num(e?.PowerWatts?.Reading) !== null) {
        out = { watts: num(e!.PowerWatts.Reading), averageWatts: null, minWatts: null, maxWatts: null, intervalMin: null, capacityWatts: null, capWatts: null, supplies: [], voltages: [] };
        break;
      }
    }
  }
  if (!out) throw new HttpError(502, "The BMC doesn't report power consumption over Redfish");
  // inlet temperature
  for (const ch of chassis) {
    const tl = ch.Thermal?.["@odata.id"];
    if (!tl) continue;
    const t = await rf.get(tl).catch(() => null);
    const temps = (t?.Temperatures ?? []) as J[];
    const inlet = temps.find((x) => /inlet|ambient/i.test(x.Name ?? "")) ?? null;
    const cpu = temps.filter((x) => /cpu|proc/i.test(x.Name ?? "")).map((x) => num(x.ReadingCelsius)).filter((x): x is number => x !== null);
    out.inletC = inlet ? num(inlet.ReadingCelsius) : null;
    out.cpuMaxC = cpu.length ? Math.max(...cpu) : null;
    out.fans = ((t?.Fans ?? []) as J[]).slice(0, 12).map((f) => ({ name: f.Name ?? f.FanName, rpm: num(f.Reading), health: health(f) }));
    break;
  }
  const sys = await rf.firstMember("/redfish/v1/Systems").catch(() => null);
  out.powerState = sys?.data?.PowerState ?? null;
  out.at = new Date().toISOString();
  const c = cfgOf(service);
  await prisma.service.update({ where: { id: serviceId }, data: { config: { ...c, power: { watts: out.watts, powerState: out.powerState, inletC: out.inletC ?? null, at: out.at } } as never } });
  return out;
}

/** Full hardware inventory — kept on the service so it shows without asking the BMC each time. */
export async function readHardware(serviceId: string) {
  const { rf, service } = await clientFor(serviceId);
  const { id: sysId, data: sys } = await rf.firstMember("/redfish/v1/Systems");
  const link = (k: string) => sys[k]?.["@odata.id"] as string | undefined;
  const [cpus, dimms, nics, storages, manager] = await Promise.all([
    link("Processors") ? rf.members(link("Processors")!, 8).catch(() => []) : [],
    link("Memory") ? rf.members(link("Memory")!, 48).catch(() => []) : [],
    link("EthernetInterfaces") ? rf.members(link("EthernetInterfaces")!, 16).catch(() => []) : [],
    link("Storage") ? rf.members(link("Storage")!, 8).catch(() => []) : [],
    rf.firstMember("/redfish/v1/Managers").then((m) => m.data).catch(() => null),
  ]);
  // disks: each storage controller lists its drives
  const driveLinks = storages.flatMap((st) => ((st.Drives ?? []) as J[]).map((d) => d["@odata.id"]).filter(Boolean)).slice(0, 32);
  const drives = await Promise.all(driveLinks.map((l: string) => rf.get(l).catch(() => null)));
  const gb = (bytes: unknown) => (typeof bytes === "number" ? Math.round(bytes / 1e9) : null);
  const hw = {
    at: new Date().toISOString(),
    systemId: sysId,
    manufacturer: sys.Manufacturer ?? null,
    model: sys.Model ?? null,
    serial: sys.SerialNumber ?? null,
    serviceTag: sys.SKU ?? sys.Oem?.Dell?.DellSystem?.ChassisServiceTag ?? null,
    hostName: sys.HostName || null,
    biosVersion: sys.BiosVersion ?? null,
    powerState: sys.PowerState ?? null,
    health: health(sys),
    cpu: {
      count: num(sys.ProcessorSummary?.Count),
      model: sys.ProcessorSummary?.Model ?? cpus.find((c) => c.Model)?.Model ?? null,
      cores: cpus.reduce((a, c) => a + (num(c.TotalCores) ?? 0), 0) || null,
      threads: cpus.reduce((a, c) => a + (num(c.TotalThreads) ?? 0), 0) || num(sys.ProcessorSummary?.LogicalProcessorCount),
    },
    memory: {
      totalGb: num(sys.MemorySummary?.TotalSystemMemoryGiB),
      modules: dimms.filter((d) => (d.Status?.State ?? "Enabled") !== "Absent" && num(d.CapacityMiB)).map((d) => ({ slot: d.DeviceLocator ?? d.Name, sizeGb: Math.round((d.CapacityMiB ?? 0) / 1024), type: d.MemoryDeviceType ?? null, speedMhz: num(d.OperatingSpeedMhz), maker: d.Manufacturer ?? null })),
    },
    disks: drives.filter(Boolean).map((d) => ({ name: d!.Name ?? d!.Id, model: d!.Model ?? null, sizeGb: gb(d!.CapacityBytes), media: d!.MediaType ?? null, protocol: d!.Protocol ?? null, serial: d!.SerialNumber ?? null, health: health(d!) })),
    controllers: storages.map((s) => ({ name: s.Name ?? s.Id, model: s.StorageControllers?.[0]?.Model ?? null })).filter((c) => c.name),
    nics: nics.map((n) => ({ name: n.Name ?? n.Id, mac: n.MACAddress ?? n.PermanentMACAddress ?? null, speedMbps: num(n.SpeedMbps), link: n.LinkStatus ?? null })),
    bmc: manager ? { model: manager.Model ?? null, firmware: manager.FirmwareVersion ?? null } : null,
  };
  const c = cfgOf(service);
  await prisma.service.update({ where: { id: serviceId }, data: { config: { ...c, hardware: hw } as never } });
  return hw;
}

/** Power on / off / restart. */
export async function powerAction(serviceId: string, type: ResetType) {
  const { rf } = await clientFor(serviceId);
  const { id, data } = await rf.firstMember("/redfish/v1/Systems");
  const action = data.Actions?.["#ComputerSystem.Reset"];
  const target = action?.target ?? `${id}/Actions/ComputerSystem.Reset`;
  const allowed: string[] = action?.["ResetType@Redfish.AllowableValues"] ?? [];
  // older BMCs don't list PowerCycle / GracefulRestart — fall back to what they have
  let t: string = type;
  if (allowed.length && !allowed.includes(t)) {
    const alt: Record<string, string[]> = { GracefulRestart: ["ForceRestart", "PowerCycle"], PowerCycle: ["ForceRestart"], GracefulShutdown: ["PushPowerButton"] };
    t = (alt[type] ?? []).find((x) => allowed.includes(x)) ?? t;
    if (!allowed.includes(t)) throw badRequest(`This BMC doesn't support "${type}" (it offers: ${allowed.join(", ")})`);
  }
  await rf.req("POST", target, { ResetType: t });
  return { ok: true, resetType: t };
}

/** Reachable + login works — for the "Test connection" button. */
export async function testBmc(serviceId: string) {
  const { rf } = await clientFor(serviceId);
  const root = await rf.get("/redfish/v1/");
  const sys = await rf.firstMember("/redfish/v1/Systems");
  return { ok: true, redfish: root.RedfishVersion ?? null, vendor: root.Vendor ?? (root.Oem ? Object.keys(root.Oem)[0] ?? null : null), model: sys.data.Model ?? null, powerState: sys.data.PowerState ?? null };
}
