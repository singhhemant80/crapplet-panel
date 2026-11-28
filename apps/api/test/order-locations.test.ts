/**
 * Order page locations: several servers in one data centre show as one location.
 *   npx tsx --test test/order-locations.test.ts
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { prisma } from "../src/db";
import { encrypt } from "../src/lib/crypto";

const RUN = Date.now().toString(36);
const net = `10.${(Date.now() >> 9) % 200}.${(Date.now() >> 3) % 200}`;
let app: http.Server;
let base = "";
const ids: Record<string, string> = {};

before(async () => {
  const { createApp } = await import("../src/app");
  app = createApp().listen(0);
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/api`;
  ids.loc = (await prisma.location.create({ data: { name: `Noida ${RUN}`, code: `n${RUN}`.slice(0, 10), country: "IN" } as never })).id;
  const mk = (n: string) => prisma.server.create({ data: { name: `QA loc ${n} ${RUN}`, type: "VIRTUALIZOR", hostname: `${n}.example.test`, apiUser: "k", apiSecretEnc: encrypt("p"), locationId: ids.loc } as never });
  ids.a = (await mk("a")).id;
  ids.b = (await mk("b")).id;
  const g = await prisma.productGroup.findFirstOrThrow();
  ids.p = (await prisma.product.create({ data: { name: "Loc VPS", slug: `loc-${RUN}`, type: "VPS_LINUX", provisioner: "VIRTUALIZOR", groupId: g.id, allowIpSelection: true, servers: { create: [{ serverId: ids.a }, { serverId: ids.b }] } } as never })).id;
  await prisma.ipAddress.createMany({ data: [
    ...[1, 2].map((n) => ({ address: `${net}.${n}`, version: 4, serverId: ids.a, status: "AVAILABLE" as const })),
    ...[10, 11, 12, 13].map((n) => ({ address: `${net}.${n}`, version: 4, serverId: ids.b, status: "AVAILABLE" as const })),
  ] });
});
after(async () => {
  app.close();
  await prisma.ipAddress.deleteMany({ where: { address: { startsWith: `${net}.` } } });
  await prisma.product.deleteMany({ where: { id: ids.p } });
  await prisma.server.deleteMany({ where: { id: { in: [ids.a, ids.b] } } });
  await prisma.location.deleteMany({ where: { id: ids.loc } });
  await prisma.$disconnect();
});

test("two servers in the same location show as one", async () => {
  const r = await fetch(`${base}/catalog/products/loc-${RUN}/locations`).then((x) => x.json());
  assert.equal(r.locations.length, 1);
  assert.equal(r.locations[0].freeIps, 6);
  assert.equal(r.locations[0].serverId, ids.b, "the server with the most free IPs takes the order");
  assert.deepEqual([...r.locations[0].serverIds].sort(), [ids.a, ids.b].sort());
});

test("choosing an IP is for signed-in customers only (Virtualizor plans too)", async () => {
  const r = await fetch(`${base}/catalog/products/loc-${RUN}/ips`);
  assert.equal(r.status, 401);
  const prod = await fetch(`${base}/catalog/products/loc-${RUN}`).then((x) => x.json());
  assert.equal(prod.product.allowIpSelection, true);
});

test("staff can switch IP choice off for every plan, and back on", async () => {
  const { updateSettings, getSettings } = await import("../src/lib/settings");
  const was = (await getSettings()).orders.customersChooseIp;
  try {
    await updateSettings("orders", { customersChooseIp: false } as never);
    let prod = await fetch(`${base}/catalog/products/loc-${RUN}`).then((x) => x.json());
    assert.equal(prod.product.allowIpSelection, false);
    await updateSettings("orders", { customersChooseIp: true } as never);
    prod = await fetch(`${base}/catalog/products/loc-${RUN}`).then((x) => x.json());
    assert.equal(prod.product.allowIpSelection, true);
  } finally {
    await updateSettings("orders", { customersChooseIp: was !== false } as never);
  }
});
