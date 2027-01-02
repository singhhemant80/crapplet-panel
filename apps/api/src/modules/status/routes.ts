import { Router } from "express";
import { ah } from "../../lib/http";
import { prisma } from "../../db";
import { redis } from "../../jobs/queues";

/**
 * GET /api/public/status — for the website's status page (no sign-in, cached briefly).
 * Reports whether the panel's database and the job queue (provisioning, renewals, emails) answer,
 * plus the latest published announcements as notices. Never includes anything internal.
 */
export const publicStatus = Router();
let cache: { at: number; body: unknown } | null = null;

async function probe(fn: () => Promise<unknown>, ms = 3000): Promise<"operational" | "down"> {
  try {
    await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
    return "operational";
  } catch {
    return "down";
  }
}

publicStatus.get(
  "/public/status",
  ah(async (_req, res) => {
    if (!cache || Date.now() - cache.at > 30_000) {
      const [db, queue] = await Promise.all([probe(() => prisma.$queryRaw`SELECT 1`), probe(() => redis().ping())]);
      const since = new Date(Date.now() - 30 * 86400_000);
      const notices = db === "operational"
        ? await prisma.announcement.findMany({ where: { published: true, publishedAt: { gte: since } }, orderBy: { publishedAt: "desc" }, take: 5, select: { title: true, body: true, publishedAt: true } }).catch(() => [])
        : [];
      cache = {
        at: Date.now(),
        body: {
          checkedAt: new Date().toISOString(),
          components: [
            { key: "panel", name: "Client area & billing", status: db },
            { key: "automation", name: "Server setup & automation", status: queue === "operational" && db === "operational" ? "operational" : "down" },
          ],
          notices: notices.map((n) => ({ title: n.title, body: n.body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 600), at: n.publishedAt })),
        },
      };
    }
    res.setHeader("cache-control", "public, max-age=30");
    res.json(cache.body);
  }),
);
