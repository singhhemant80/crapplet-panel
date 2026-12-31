/**
 * Customer details synced from their GSTIN (Cashfree GSTIN verification), against a stand-in Cashfree.
 *   npx tsx --test test/gst-sync.test.ts
 */
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { prisma } from "../src/db";
import { closeQueues } from "../src/jobs/queues";

const RUN = Date.now().toString(36);
const PW = "Staff@12345";
let base = "";
let app: http.Server;
let fake: http.Server;
const calls: string[] = [];
const GST = "23AAACC1234F1Z5";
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
const client = new Agent();
const CPW = "Client@12345";

before(async () => {
  fake = http.createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      calls.push(`${req.method} ${req.url} ${b}`);
      res.setHeader("Content-Type", "application/json");
      const g = JSON.parse(b || "{}").GSTIN;
      if (req.url === "/gstin" && g === GST)
        return res.end(JSON.stringify({ GSTIN: GST, valid: true, message: "GSTIN Exists", legal_name_of_business: "CRAPPLET INFOTECH PRIVATE LIMITED", trade_name_of_business: "CRAPPLET CLOUD", gst_in_status: "Active", constitution_of_business: "Private Limited Company", taxpayer_type: "Regular", date_of_registration: "2021-04-01", principal_place_address: "12, Sunrise Tower, MG Road, Vijay Nagar, Indore, Madhya Pradesh, 452010", principal_place_split_address: { building_number: "12", building_name: "SUNRISE TOWER", street: "MG ROAD", location: "VIJAY NAGAR", city: "", district: "INDORE", state: "Madhya Pradesh", pincode: "452010" } }));
      if (req.url === "/gstin") return res.end(JSON.stringify({ GSTIN: g, valid: false, message: "GSTIN Doesn't Exist" }));
      res.statusCode = 404;
      res.end("{}");
    });
  }).listen(0);
  process.env.CASHFREE_KYC_BASE = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  const { createApp } = await import("../src/app");
  app = createApp().listen(0);
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/api`;
  const bcrypt = (await import("bcryptjs")).default;
  ids.role = (await prisma.role.create({ data: { name: `QA gst ${RUN}`, permissions: ["*"] } })).id;
  ids.staff = (await prisma.user.create({ data: { email: `gst-staff-${RUN}@t.test`, passwordHash: await bcrypt.hash(PW, 10), firstName: "S", type: "STAFF", status: "ACTIVE", roleId: ids.role } })).id;
  ids.user = (await prisma.user.create({ data: { email: `gst-${RUN}@t.test`, passwordHash: await bcrypt.hash(CPW, 10), firstName: "Rahul", lastName: "Sharma", type: "CLIENT", status: "ACTIVE", profile: { create: { currency: "INR", address1: "old address", city: "Old", state: "Delhi", gstin: GST } } } })).id;
  assert.equal((await staff.req("POST", "/auth/login", { email: `gst-staff-${RUN}@t.test`, password: PW })).status, 200);
  assert.equal((await staff.req("POST", "/auth/reauth", { password: PW })).status, 200);
  assert.equal((await client.req("POST", "/auth/login", { email: `gst-${RUN}@t.test`, password: CPW })).status, 200);
  ids.oldKyc = JSON.stringify((await prisma.setting.findUnique({ where: { key: "kyc" } }))?.value ?? null);
});

after(async () => {
  app.close();
  fake.close();
  const old = JSON.parse(ids.oldKyc);
  if (old) await prisma.setting.update({ where: { key: "kyc" }, data: { value: old } });
  else await prisma.setting.deleteMany({ where: { key: "kyc" } });
  await prisma.kycVerification.deleteMany({ where: { userId: ids.user } });
  await prisma.emailLog.deleteMany({ where: { userId: ids.user } }).catch(() => undefined);
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: [ids.staff, ids.user] } }, { userId: ids.user }] } }).catch(() => undefined);
  await prisma.loginHistory.deleteMany({ where: { userId: { in: [ids.staff, ids.user] } } }).catch(() => undefined);
  await prisma.session.deleteMany({ where: { userId: { in: [ids.staff, ids.user] } } });
  await prisma.clientProfile.deleteMany({ where: { userId: ids.user } });
  await prisma.user.deleteMany({ where: { id: { in: [ids.user, ids.staff] } } });
  await prisma.role.deleteMany({ where: { id: ids.role } });
  await closeQueues().catch(() => undefined);
  await prisma.$disconnect();
});


test("staff preview then apply the GST register's details", async () => {
  // no keys yet → it can't be switched on
  assert.equal((await staff.req("PUT", "/admin/kyc/settings", { gstSync: true })).status, 400);
  let r: any;
  assert.equal((await staff.req("PUT", "/admin/kyc/settings", { clientId: "CF_ID", clientSecret: "CF_SECRET" })).status, 200);
  // off by default → refused, and the customer page knows
  assert.equal((await staff.req("GET", "/admin/gst-sync/status")).json.enabled, false);
  r = await staff.req("POST", `/admin/clients/${ids.user}/gst-sync`, {});
  assert.equal(r.status, 400);
  assert.match(r.json.error, /switched off/);
  assert.equal((await staff.req("PUT", "/admin/kyc/settings", { gstSync: true })).status, 200);
  assert.equal((await staff.req("GET", "/admin/gst-sync/status")).json.enabled, true);
  r = await staff.req("POST", `/admin/clients/${ids.user}/gst-sync`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.applied, false);
  assert.equal(r.json.details.legalName, "CRAPPLET INFOTECH PRIVATE LIMITED");
  const ch = Object.fromEntries(r.json.changes.map((c: any) => [c.field, c.to]));
  assert.equal(ch.companyName, "Crapplet Cloud");
  assert.equal(ch.address1, "12, Sunrise Tower");
  assert.equal(ch.address2, "Mg Road, Vijay Nagar");
  assert.equal(ch.city, "Indore");
  assert.equal(ch.state, "Madhya Pradesh");
  assert.equal(ch.stateCode, "23");
  assert.equal(ch.postcode, "452010");
  // preview changes nothing
  assert.equal((await prisma.clientProfile.findUniqueOrThrow({ where: { userId: ids.user } })).city, "Old");
  r = await staff.req("POST", `/admin/clients/${ids.user}/gst-sync`, { apply: true });
  const p = await prisma.clientProfile.findUniqueOrThrow({ where: { userId: ids.user } });
  assert.equal(p.city, "Indore");
  assert.equal(p.companyName, "Crapplet Cloud");
  assert.equal(p.gstStatus, "Active");
  assert.ok(p.gstVerifiedAt);
  assert.equal(calls.at(-1)?.includes(GST), true);
});

test("a wrong GSTIN is explained; a customer's new GSTIN fills their details by itself", async () => {
  const bad = await staff.req("POST", `/admin/clients/${ids.user}/gst-sync`, { gstin: "23AAAAA0000A1Z5" });
  assert.equal(bad.status, 404);
  assert.match(bad.json.error, /wasn't found on the GST register/);
  assert.equal((await staff.req("POST", `/admin/clients/${ids.user}/gst-sync`, { gstin: "nonsense" })).status, 400);
  // customer clears then re-adds the GSTIN on their profile
  await prisma.clientProfile.update({ where: { userId: ids.user }, data: { gstin: null, city: "Somewhere", postcode: "110001", companyName: null } });
  const save = await client.req("PUT", "/client/profile", { firstName: "Rahul", lastName: "Sharma", phone: "+919876543210", companyName: "", gstin: GST, address1: "Somewhere road", city: "Somewhere", state: "Madhya Pradesh", country: "IN", postcode: "110001" });
  assert.equal(save.status, 200, JSON.stringify(save.json));
  await new Promise((r) => setTimeout(r, 500));
  const p = await prisma.clientProfile.findUniqueOrThrow({ where: { userId: ids.user } });
  assert.equal(p.city, "Indore");
  assert.equal(p.postcode, "452010");
  // switched off: a new GSTIN doesn't touch the details (and nothing is looked up)
  await staff.req("PUT", "/admin/kyc/settings", { gstSync: false });
  const n = calls.length;
  await prisma.clientProfile.update({ where: { userId: ids.user }, data: { gstin: null, city: "Kept" } });
  await client.req("PUT", "/client/profile", { firstName: "Rahul", lastName: "Sharma", phone: "+919876543210", companyName: "", gstin: GST, address1: "Somewhere road", city: "Kept", state: "Madhya Pradesh", country: "IN", postcode: "110001" });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await prisma.clientProfile.findUniqueOrThrow({ where: { userId: ids.user } })).city, "Kept");
  assert.equal(calls.length, n);
  await staff.req("PUT", "/admin/kyc/settings", { gstSync: true });
  // bulk: nothing due (just checked)
  const all = await staff.req("POST", "/admin/clients/gst-sync-all", { days: 30 });
  assert.equal(all.status, 200);
});
