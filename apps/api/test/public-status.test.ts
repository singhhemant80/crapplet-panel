/**
 * Public status endpoint for the website's status page: reports the panel and automation as operational
 * and shows recent published announcements, without needing a sign-in.
 *   npx tsx --test test/public-status.test.ts
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { prisma } from "../src/db";
import { redis } from "../src/jobs/queues";

after(async () => {
  await prisma.announcement.deleteMany({ where: { title: { startsWith: "status-test " } } });
  await prisma.$disconnect();
  redis().disconnect();
});

test("GET /api/public/status", async () => {
  await prisma.announcement.create({ data: { title: "status-test maintenance", body: "<p>Planned <b>network</b> work</p>", published: true } });
  await prisma.announcement.create({ data: { title: "status-test hidden", body: "draft", published: false } });
  const { createApp } = await import("../src/app");
  const server = createApp().listen(0);
  try {
    const port = (server.address() as AddressInfo).port;
    const r = await fetch(`http://127.0.0.1:${port}/api/public/status`);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.deepEqual(j.components.map((c: { status: string }) => c.status), ["operational", "operational"]);
    const titles = j.notices.map((n: { title: string }) => n.title);
    assert.ok(titles.includes("status-test maintenance"));
    assert.ok(!titles.includes("status-test hidden"));
    assert.equal(j.notices.find((n: { title: string }) => n.title === "status-test maintenance").body, "Planned network work");
  } finally {
    server.close();
  }
});
