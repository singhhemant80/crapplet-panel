/**
 * Colocation / dedicated: IPs on the service, BMC (Redfish) login, live power, hardware, power control.
 *   npx tsx --test test/colocation-bmc.test.ts
 */
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import https from "node:https";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/db";
import { closeQueues } from "../src/jobs/queues";

const RUN = Date.now().toString(36);
const PW = "Staff@12345";
let base = "";
let app: http.Server;
const ids: Record<string, string> = {};
class Agent {
  cookies: Record<string, string> = {};
  async req(method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", "X-Requested-With": "crapplet", Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ") }, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); if (v) this.cookies[k] = v; }
    const t = await res.text();
    let json: any = null;
    try { json = JSON.parse(t); } catch { json = t; }
    return { status: res.status, json };
  }
}
const staff = new Agent();

let bmc: https.Server;
const resets: string[] = [];
const n = Date.now() % 200;
const ADDR = `198.18.${n}.10`;
const ADDR2 = `198.18.${n}.11`;
const S = "/redfish/v1/Systems/System.Embedded.1";
const C = "/redfish/v1/Chassis/System.Embedded.1";
const RF: Record<string, object> = {
  "/redfish/v1/": { RedfishVersion: "1.11.0", Vendor: "Dell" },
  "/redfish/v1/Systems": { Members: [{ "@odata.id": S }] },
  [S]: { Manufacturer: "Dell Inc.", Model: "PowerEdge R640", SerialNumber: "CN7016", SKU: "ABC1234", BiosVersion: "2.19.1", PowerState: "On", Status: { Health: "OK" }, ProcessorSummary: { Count: 2, Model: "Intel(R) Xeon(R) Gold 6148 CPU @ 2.40GHz", LogicalProcessorCount: 80 }, MemorySummary: { TotalSystemMemoryGiB: 256 }, Processors: { "@odata.id": `${S}/Processors` }, Memory: { "@odata.id": `${S}/Memory` }, Storage: { "@odata.id": `${S}/Storage` }, EthernetInterfaces: { "@odata.id": `${S}/EthernetInterfaces` }, Actions: { "#ComputerSystem.Reset": { target: `${S}/Actions/ComputerSystem.Reset`, "ResetType@Redfish.AllowableValues": ["On", "ForceOff", "GracefulShutdown", "ForceRestart", "GracefulRestart", "PushPowerButton"] } } },
  [`${S}/Processors`]: { Members: [{ "@odata.id": `${S}/Processors/CPU.Socket.1` }, { "@odata.id": `${S}/Processors/CPU.Socket.2` }] },
  [`${S}/Processors/CPU.Socket.1`]: { Model: "Xeon Gold 6148", TotalCores: 20, TotalThreads: 40 },
  [`${S}/Processors/CPU.Socket.2`]: { Model: "Xeon Gold 6148", TotalCores: 20, TotalThreads: 40 },
  [`${S}/Memory`]: { Members: [{ "@odata.id": `${S}/Memory/DIMM.A1` }] },
  [`${S}/Memory/DIMM.A1`]: { DeviceLocator: "A1", CapacityMiB: 32768, MemoryDeviceType: "DDR4", OperatingSpeedMhz: 2666, Manufacturer: "Samsung" },
  [`${S}/Storage`]: { Members: [{ "@odata.id": `${S}/Storage/RAID.1` }] },
  [`${S}/Storage/RAID.1`]: { Name: "PERC H730P", Drives: [{ "@odata.id": `${S}/Storage/Drives/Disk.0` }] },
  [`${S}/Storage/Drives/Disk.0`]: { Name: "SSD 0", Model: "MZ7KH960", CapacityBytes: 960_000_000_000, MediaType: "SSD", Protocol: "SATA", Status: { Health: "OK" } },
  [`${S}/EthernetInterfaces`]: { Members: [{ "@odata.id": `${S}/EthernetInterfaces/NIC.1` }] },
  [`${S}/EthernetInterfaces/NIC.1`]: { Name: "NIC.Integrated.1-1", MACAddress: "AA:BB:CC:DD:EE:01", SpeedMbps: 10000, LinkStatus: "LinkUp" },
  "/redfish/v1/Managers": { Members: [{ "@odata.id": "/redfish/v1/Managers/iDRAC.Embedded.1" }] },
  "/redfish/v1/Managers/iDRAC.Embedded.1": { Model: "14G Monolithic", FirmwareVersion: "6.10.30.00" },
  "/redfish/v1/Chassis": { Members: [{ "@odata.id": C }] },
  [C]: { Power: { "@odata.id": `${C}/Power` }, Thermal: { "@odata.id": `${C}/Thermal` } },
  [`${C}/Power`]: { PowerControl: [{ PowerConsumedWatts: 212, PowerCapacityWatts: 1500, PowerMetrics: { AverageConsumedWatts: 205, MinConsumedWatts: 180, MaxConsumedWatts: 260, IntervalInMin: 60 } }], PowerSupplies: [{ Name: "PS1", PowerInputWatts: 110, LineInputVoltage: 230, PowerCapacityWatts: 750, Status: { Health: "OK", State: "Enabled" } }, { Name: "PS2", PowerInputWatts: 102, LineInputVoltage: 231, PowerCapacityWatts: 750, Status: { Health: "OK", State: "Enabled" } }] },
  [`${C}/Thermal`]: { Temperatures: [{ Name: "System Board Inlet Temp", ReadingCelsius: 23 }, { Name: "CPU1 Temp", ReadingCelsius: 54 }, { Name: "CPU2 Temp", ReadingCelsius: 58 }], Fans: [{ Name: "Fan1A", Reading: 7200, Status: { Health: "OK" } }] },
};

before(async () => {
  const { createApp } = await import("../src/app");
  app = createApp().listen(0);
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/api`;
  const bcrypt = (await import("bcryptjs")).default;
  ids.role = (await prisma.role.create({ data: { name: `QA bmc ${RUN}`, permissions: ["*"] } })).id;
  ids.staff = (await prisma.user.create({ data: { email: `bmc-staff-${RUN}@t.test`, passwordHash: await bcrypt.hash(PW, 10), firstName: "S", type: "STAFF", status: "ACTIVE", roleId: ids.role } })).id;
  ids.user = (await prisma.user.create({ data: { email: `bmc-${RUN}@t.test`, passwordHash: "x", firstName: "C", type: "CLIENT", status: "ACTIVE", profile: { create: { currency: "INR" } } } })).id;
  assert.equal((await staff.req("POST", "/auth/login", { email: `bmc-staff-${RUN}@t.test`, password: PW })).status, 200);
  assert.equal((await staff.req("POST", "/auth/reauth", { password: PW })).status, 200);
  // a Redfish BMC (Dell iDRAC-like) on HTTPS with a self-signed certificate
  const dir = mkdtempSync(join(tmpdir(), "bmc-"));
  execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${dir}/k.pem -out ${dir}/c.pem -days 1 -subj /CN=idrac`, { stdio: "ignore" });
  bmc = https.createServer({ key: readFileSync(`${dir}/k.pem`), cert: readFileSync(`${dir}/c.pem`) }, (req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.headers.authorization !== "Basic " + Buffer.from("root:calvin!").toString("base64")) { res.statusCode = 401; return res.end("{}"); }
      if (req.method === "POST") { resets.push(JSON.parse(body).ResetType); res.statusCode = 204; return res.end(); }
      const r = RF[req.url ?? ""];
      if (!r) { res.statusCode = 404; return res.end("{}"); }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(r));
    });
  });
  await new Promise<void>((r) => bmc.listen(0, "127.0.0.1", () => r()));
  const g = await prisma.productGroup.findFirstOrThrow();
  const product = await prisma.product.create({ data: { groupId: g.id, name: `QA colo ${RUN}`, slug: `colo-${RUN}`, type: "COLOCATION", provisioner: "NONE" } as never });
  ids.product = product.id;
  ids.svc = (await prisma.service.create({ data: { userId: ids.user, productId: product.id, status: "ACTIVE", billingCycle: "MONTHLY", recurringAmount: 500000, firstAmount: 500000, currency: "INR", hostname: `rack-${RUN}` } })).id;
});

after(async () => {
  app.close();
  const invs = (await prisma.invoice.findMany({ where: { userId: ids.user }, select: { id: true } })).map((i) => i.id);
  await prisma.service.deleteMany({ where: { userId: ids.user } });
  await prisma.ipAddress.deleteMany({ where: { address: { in: [ADDR, ADDR2] } } });
  await prisma.serviceIpChange.deleteMany({ where: { serviceId: ids.svc } });
  await prisma.service.deleteMany({ where: { userId: ids.user } });
  await prisma.product.deleteMany({ where: { slug: `colo-${RUN}` } });
  bmc.close();
  await prisma.order.deleteMany({ where: { userId: ids.user } });
  await prisma.creditNote.deleteMany({ where: { invoiceId: { in: invs } } });
  await prisma.transaction.deleteMany({ where: { userId: ids.user } });
  await prisma.creditLedger.deleteMany({ where: { userId: ids.user } });
  await prisma.invoiceItem.deleteMany({ where: { invoiceId: { in: invs } } });
  await prisma.invoice.deleteMany({ where: { id: { in: invs } } });
  await prisma.activityLog.deleteMany({ where: { actorId: ids.staff } }).catch(() => undefined);
  await prisma.loginHistory.deleteMany({ where: { userId: ids.staff } }).catch(() => undefined);
  await prisma.session.deleteMany({ where: { userId: ids.staff } });
  await prisma.clientProfile.deleteMany({ where: { userId: ids.user } });
  await prisma.user.deleteMany({ where: { id: { in: [ids.user, ids.staff] } } });
  await prisma.role.deleteMany({ where: { id: ids.role } });
  await closeQueues().catch(() => undefined);
  await prisma.$disconnect();
});


test("staff save the BMC; the password never reaches the browser; a wrong password is explained", async () => {
  const port = (bmc.address() as AddressInfo).port;
  let r = await staff.req("PUT", `/admin/services/${ids.svc}/bmc`, { type: "idrac", address: "127.0.0.1", port, username: "root", password: "wrong" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await staff.req("POST", `/admin/services/${ids.svc}/bmc/test`)).json.error, "The BMC refused the username or password");
  r = await staff.req("PUT", `/admin/services/${ids.svc}/bmc`, { password: "calvin!" });
  assert.equal(r.json.bmc.hasPassword, true);
  assert.equal(JSON.stringify(r.json).includes("passwordEnc"), false);
  const t = await staff.req("POST", `/admin/services/${ids.svc}/bmc/test`);
  assert.equal(t.status, 200, JSON.stringify(t.json));
  assert.equal(t.json.model, "PowerEdge R640");
  const svc = await staff.req("GET", `/admin/services/${ids.svc}`);
  assert.equal(svc.json.service.config.bmc.hasPassword, true);
  assert.equal(JSON.stringify(svc.json).includes("passwordEnc"), false);
});

test("live power, hardware inventory and power control over Redfish", async () => {
  const p = await staff.req("GET", `/admin/services/${ids.svc}/bmc/power`);
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.power.watts, 212);
  assert.equal(p.json.power.averageWatts, 205);
  assert.equal(p.json.power.supplies.length, 2);
  assert.equal(p.json.power.inletC, 23);
  assert.equal(p.json.power.cpuMaxC, 58);
  assert.equal(p.json.power.powerState, "On");
  const h = await staff.req("POST", `/admin/services/${ids.svc}/bmc/hardware`);
  assert.equal(h.status, 200, JSON.stringify(h.json));
  assert.equal(h.json.hardware.model, "PowerEdge R640");
  assert.equal(h.json.hardware.serviceTag, "ABC1234");
  assert.equal(h.json.hardware.cpu.count, 2);
  assert.equal(h.json.hardware.cpu.cores, 40);
  assert.equal(h.json.hardware.memory.totalGb, 256);
  assert.equal(h.json.hardware.disks[0].sizeGb, 960);
  assert.equal(h.json.hardware.nics[0].mac, "AA:BB:CC:DD:EE:01");
  assert.equal(h.json.hardware.bmc.firmware, "6.10.30.00");
  // kept on the service
  assert.equal((await staff.req("GET", `/admin/services/${ids.svc}`)).json.service.config.hardware.model, "PowerEdge R640");
  // power cycle isn't offered by this BMC → falls back to a forced restart
  const a = await staff.req("POST", `/admin/services/${ids.svc}/bmc/power-action`, { type: "PowerCycle" });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.equal(resets.at(-1), "ForceRestart");
});

test("IPs and network details on the service", async () => {
  let r = await staff.req("POST", `/admin/services/${ids.svc}/ips`, { address: ADDR });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  r = await staff.req("POST", `/admin/services/${ids.svc}/ips`, { address: ADDR2 });
  assert.equal(r.status, 201);
  assert.equal((await staff.req("POST", `/admin/services/${ids.svc}/ips`, { address: ADDR })).status, 409);
  assert.equal((await staff.req("POST", `/admin/services/${ids.svc}/ips`, { address: "300.1.1.1" })).status, 400);
  const ips = await prisma.ipAddress.findMany({ where: { serviceId: ids.svc } });
  assert.equal(ips.find((i) => i.address === ADDR)!.isPrimary, true);
  const second = ips.find((i) => i.address === ADDR2)!;
  assert.equal((await staff.req("POST", `/admin/services/${ids.svc}/ips/${second.id}/primary`)).status, 200);
  assert.equal((await prisma.ipAddress.findUniqueOrThrow({ where: { id: second.id } })).isPrimary, true);
  assert.equal((await staff.req("DELETE", `/admin/services/${ids.svc}/ips/${second.id}`)).status, 200);
  assert.equal((await prisma.ipAddress.findFirstOrThrow({ where: { serviceId: ids.svc } })).isPrimary, true, "the other one became primary");
  assert.equal((await staff.req("PUT", `/admin/services/${ids.svc}/network`, { gateway: `198.18.${n}.1`, netmask: "255.255.255.0", vlan: "120" })).status, 200);
  assert.equal((await staff.req("PUT", `/admin/services/${ids.svc}/network`, { gateway: "nope" })).status, 400);
});

test("customers see what staff share — login and power control only when switched on", async () => {
  const bcrypt = (await import("bcryptjs")).default;
  await prisma.user.update({ where: { id: ids.user }, data: { passwordHash: await bcrypt.hash(PW, 10), emailVerifiedAt: new Date() } });
  const cl = new Agent();
  assert.equal((await cl.req("POST", "/auth/login", { email: `bmc-${RUN}@t.test`, password: PW, portal: "client" })).status, 200);
  let s = await cl.req("GET", `/client/services/${ids.svc}`);
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.equal(s.json.service.mgmt.hardware.model, "PowerEdge R640");
  assert.equal(s.json.service.mgmt.network.vlan, "120");
  assert.equal(s.json.service.mgmt.bmc.address, undefined, "login not shared yet");
  assert.equal(JSON.stringify(s.json).includes("passwordEnc"), false);
  assert.equal((await cl.req("GET", `/client/services/${ids.svc}/bmc/login`)).status, 403);
  assert.equal((await cl.req("POST", `/client/services/${ids.svc}/bmc/power-action`, { type: "On" })).status, 403);
  assert.equal((await cl.req("GET", `/client/services/${ids.svc}/bmc/power`)).json.power.watts, 212);
  await staff.req("PUT", `/admin/services/${ids.svc}/bmc`, { shareLogin: true, customerPower: true });
  s = await cl.req("GET", `/client/services/${ids.svc}`);
  assert.equal(s.json.service.mgmt.bmc.address, "127.0.0.1");
  assert.equal((await cl.req("GET", `/client/services/${ids.svc}/bmc/login`)).json.password, "calvin!");
  assert.equal((await cl.req("POST", `/client/services/${ids.svc}/bmc/power-action`, { type: "GracefulShutdown" })).status, 200);
  // suspended: no power control
  await prisma.service.update({ where: { id: ids.svc }, data: { status: "SUSPENDED" } });
  assert.equal((await cl.req("POST", `/client/services/${ids.svc}/bmc/power-action`, { type: "On" })).status, 400);
  await prisma.session.deleteMany({ where: { userId: ids.user } });
});

test("a locked (blocked) IP can be given to a colocation server; the Virtualizor sync leaves it there", async () => {
  await prisma.ipAddress.deleteMany({ where: { address: `198.18.${n}.20` } });
  const ip = await prisma.ipAddress.create({ data: { address: `198.18.${n}.20`, status: "BLOCKED", notes: "Locked in Virtualizor" } });
  // by the service's link
  const r = await staff.req("POST", `/admin/ips/${ip.id}/assign`, { serviceId: `https://crapplet.co.in/admin/services/${ids.svc}` });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const after = await prisma.ipAddress.findUniqueOrThrow({ where: { id: ip.id } });
  assert.equal(after.serviceId, ids.svc);
  assert.equal(after.status, "ALLOCATED");
  // by hostname, for another IP; a missing service is explained
  assert.equal((await staff.req("POST", `/admin/ips/${ip.id}/assign`, { serviceId: "no-such-host" })).status, 404);
  // the Virtualizor sync of a master listing it as locked, on no VPS, keeps it on the colo service
  const { VirtualizorClient } = await import("../src/modules/provisioning/virtualizor");
  const { syncVirtualizorIps } = await import("../src/modules/provisioning/virtualizor-ips");
  const { encrypt } = await import("../src/lib/crypto");
  const P = VirtualizorClient.prototype as any;
  P.ipPools = async () => ({ ippools: { "1": { ippool_name: "p", gateway: `198.18.${n}.1`, netmask: "255.255.255.0", ipv6: 0 } } });
  P.ips = async () => ({ ips: { a: { ip: `198.18.${n}.20`, vpsid: "0", ippid: 1, locked: "1" } } });
  const srv = await prisma.server.create({ data: { name: `QA vz ${RUN}`, type: "VIRTUALIZOR", hostname: "vz.example.test", apiUser: "k", apiSecretEnc: encrypt("p") } as never });
  await prisma.ipAddress.update({ where: { id: ip.id }, data: { serverId: srv.id } });
  await syncVirtualizorIps(srv);
  const kept = await prisma.ipAddress.findUniqueOrThrow({ where: { id: ip.id } });
  assert.equal(kept.serviceId, ids.svc);
  assert.equal(kept.status, "ALLOCATED");
  await prisma.ipAddress.delete({ where: { id: ip.id } });
  await prisma.ipSubnet.deleteMany({ where: { serverId: srv.id } });
  await prisma.server.delete({ where: { id: srv.id } });
});

test("changing the BMC clears the old server's readings; removing it clears everything", async () => {
  await prisma.service.update({ where: { id: ids.svc }, data: { status: "ACTIVE" } });
  const port = (bmc.address() as AddressInfo).port;
  await staff.req("PUT", `/admin/services/${ids.svc}/bmc`, { type: "idrac", address: "127.0.0.1", port, username: "root", password: "calvin!" });
  await staff.req("POST", `/admin/services/${ids.svc}/bmc/hardware`);
  let c = (await prisma.service.findUniqueOrThrow({ where: { id: ids.svc } })).config as any;
  assert.ok(c.hardware);
  // same address, different port (another server behind the same IP) → old hardware dropped
  await staff.req("PUT", `/admin/services/${ids.svc}/bmc`, { port: port + 1 });
  c = (await prisma.service.findUniqueOrThrow({ where: { id: ids.svc } })).config as any;
  assert.equal(c.hardware, undefined);
  assert.equal(c.power, undefined);
  // remove
  const r = await staff.req("PUT", `/admin/services/${ids.svc}/bmc`, { address: "", username: "", password: null });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  c = (await prisma.service.findUniqueOrThrow({ where: { id: ids.svc } })).config as any;
  assert.equal(c.bmc, undefined);
});
