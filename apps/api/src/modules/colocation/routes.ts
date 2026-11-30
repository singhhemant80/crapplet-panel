/**
 * Colocation / dedicated servers: IP addresses and network details, BMC (iDRAC / iLO / IPMI) login,
 * live power, hardware inventory and power control. Staff: /admin/services/:id/…; customers:
 * /client/services/:id/… (what staff chose to share).
 */
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../db";
import { ah, badRequest, conflict, forbidden, notFound, parse } from "../../lib/http";
import { audit } from "../../lib/audit";
import { decrypt } from "../../lib/crypto";
import { requireClient, requireStaff } from "../../middleware/auth";
import { powerAction, publicBmc, readHardware, readPower, RESET_TYPES, saveBmc, testBmc, type BmcConfig } from "./bmc";

export const adminColo = Router();
export const clientColo = Router();

const isIp = (v: string) => (/^\d{1,3}(\.\d{1,3}){3}$/.test(v) && v.split(".").every((o) => Number(o) <= 255)) || (/^[0-9a-f:]+$/i.test(v) && v.includes(":"));
const ipOk = z.string().trim().max(60).refine((v) => v === "" || isIp(v), "Not a valid IP address");

// a reading less than this old is reused — keeps several open pages from hammering the BMC
const POWER_REUSE_MS = 8_000;
const lastPower = new Map<string, { at: number; value: unknown }>();
async function power(serviceId: string) {
  const hit = lastPower.get(serviceId);
  if (hit && Date.now() - hit.at < POWER_REUSE_MS) return hit.value;
  const value = await readPower(serviceId);
  lastPower.set(serviceId, { at: Date.now(), value });
  return value;
}

// ───── staff ─────

adminColo.put(
  "/services/:id/bmc",
  requireStaff("services.manage"),
  ah(async (req, res) => {
    const b = parse(
      z.object({
        type: z.enum(["idrac", "ilo", "supermicro", "redfish"]),
        address: z.string().trim().max(200).refine((v) => v === "" || /^(https?:\/\/)?[a-z0-9.:\-[\]]+(:\d+)?\/?$/i.test(v), "Enter the BMC IP or hostname, e.g. 10.10.1.20"),
        port: z.number().int().min(1).max(65535).nullable().optional(),
        username: z.string().trim().max(120),
        password: z.string().max(200).nullable().optional(),
        shareLogin: z.boolean().optional(),
        customerPower: z.boolean().optional(),
      }).partial(),
      req.body,
    );
    const svc = await prisma.service.findUnique({ where: { id: req.params.id }, select: { userId: true } });
    if (!svc) throw notFound("Service not found");
    const bmc = await saveBmc(req.params.id, b as Partial<BmcConfig> & { password?: string | null });
    lastPower.delete(req.params.id);
    await audit({ actorId: req.user!.id, userId: svc.userId, action: "service.bmc_updated", entity: "service", entityId: req.params.id, details: { type: b.type, address: b.address, username: b.username, passwordChanged: b.password !== undefined, shareLogin: b.shareLogin, customerPower: b.customerPower } });
    res.json({ bmc });
  }),
);

adminColo.post("/services/:id/bmc/test", requireStaff("services.manage"), ah(async (req, res) => res.json(await testBmc(req.params.id))));
adminColo.get("/services/:id/bmc/power", requireStaff("services.view"), ah(async (req, res) => res.json({ power: await power(req.params.id) })));
adminColo.post(
  "/services/:id/bmc/hardware",
  requireStaff("services.view"),
  ah(async (req, res) => res.json({ hardware: await readHardware(req.params.id) })),
);

/** the BMC password, for staff who need to log in to it */
adminColo.get(
  "/services/:id/bmc/login",
  requireStaff("services.manage"),
  ah(async (req, res) => {
    const s = await prisma.service.findUnique({ where: { id: req.params.id }, select: { userId: true, config: true } });
    const b = ((s?.config ?? {}) as { bmc?: BmcConfig }).bmc;
    if (!s || !b?.address) throw notFound("No BMC saved for this service");
    await audit({ actorId: req.user!.id, userId: s.userId, action: "service.bmc_password_viewed", entity: "service", entityId: req.params.id });
    res.json({ username: b.username, password: b.passwordEnc ? decrypt(b.passwordEnc) : null });
  }),
);

adminColo.post(
  "/services/:id/bmc/power-action",
  requireStaff("services.manage"),
  ah(async (req, res) => {
    const { type } = parse(z.object({ type: z.enum(RESET_TYPES) }), req.body);
    const s = await prisma.service.findUnique({ where: { id: req.params.id }, select: { userId: true } });
    if (!s) throw notFound("Service not found");
    const r = await powerAction(req.params.id, type);
    lastPower.delete(req.params.id);
    await audit({ actorId: req.user!.id, userId: s.userId, action: "service.bmc_power", entity: "service", entityId: req.params.id, details: { type: r.resetType } });
    res.json(r);
  }),
);

/** network details shown with the IPs (gateway, netmask, VLAN, DNS, IPv6) */
adminColo.put(
  "/services/:id/network",
  requireStaff("services.manage"),
  ah(async (req, res) => {
    const b = parse(
      z.object({
        gateway: ipOk,
        netmask: z.string().trim().max(40),
        vlan: z.string().trim().max(40),
        dns: z.string().trim().max(200),
        ipv6: z.string().trim().max(120),
        ipv6Gateway: z.string().trim().max(60),
        notes: z.string().trim().max(500),
      }).partial(),
      req.body,
    );
    const s = await prisma.service.findUnique({ where: { id: req.params.id }, select: { config: true, userId: true } });
    if (!s) throw notFound("Service not found");
    const c = (s.config ?? {}) as Record<string, unknown>;
    await prisma.service.update({ where: { id: req.params.id }, data: { config: { ...c, network: { ...((c.network ?? {}) as object), ...b } } as never } });
    await audit({ actorId: req.user!.id, userId: s.userId, action: "service.network_updated", entity: "service", entityId: req.params.id, details: b });
    res.json({ ok: true });
  }),
);

/**
 * Give the service an IP: one already in IP Management must be free; one that isn't there yet
 * (customer's own / routed from elsewhere) is added and allocated to this service.
 */
adminColo.post(
  "/services/:id/ips",
  requireStaff("services.manage"),
  ah(async (req, res) => {
    const b = parse(z.object({ address: z.string().trim().max(60).refine(isIp, "Not a valid IP address"), primary: z.boolean().optional(), notes: z.string().trim().max(200).optional() }), req.body);
    const svc = await prisma.service.findUnique({ where: { id: req.params.id }, select: { id: true, userId: true, serverId: true } });
    if (!svc) throw notFound("Service not found");
    const existing = await prisma.ipAddress.findUnique({ where: { address: b.address } });
    if (existing?.serviceId === svc.id) throw conflict("This service already has that IP");
    if (existing) {
      const { adminAssignIp } = await import("../ipam/service");
      await adminAssignIp(existing.id, svc.id, req.user!.id, { allowHeld: true });
    } else {
      await prisma.ipAddress.create({ data: { address: b.address, version: b.address.includes(":") ? 6 : 4, status: "ALLOCATED", serviceId: svc.id, notes: b.notes || "Added on the service by staff" } });
    }
    const hasPrimary = await prisma.ipAddress.count({ where: { serviceId: svc.id, isPrimary: true } });
    if (b.primary || !hasPrimary) {
      await prisma.ipAddress.updateMany({ where: { serviceId: svc.id }, data: { isPrimary: false } });
      await prisma.ipAddress.update({ where: { address: b.address }, data: { isPrimary: true } });
    }
    const { trackServiceIps } = await import("../provisioning/ip-history");
    await trackServiceIps(svc.id, "STAFF", { actorId: req.user!.id, note: "Added on the service" });
    await audit({ actorId: req.user!.id, userId: svc.userId, action: "service.ip_added", entity: "service", entityId: svc.id, details: { address: b.address } });
    res.status(201).json({ ok: true });
  }),
);

adminColo.post(
  "/services/:id/ips/:ipId/primary",
  requireStaff("services.manage"),
  ah(async (req, res) => {
    const ip = await prisma.ipAddress.findFirst({ where: { id: req.params.ipId, serviceId: req.params.id } });
    if (!ip) throw notFound("IP not on this service");
    await prisma.ipAddress.updateMany({ where: { serviceId: req.params.id }, data: { isPrimary: false } });
    await prisma.ipAddress.update({ where: { id: ip.id }, data: { isPrimary: true } });
    res.json({ ok: true });
  }),
);

adminColo.delete(
  "/services/:id/ips/:ipId",
  requireStaff("services.manage"),
  ah(async (req, res) => {
    const ip = await prisma.ipAddress.findFirst({ where: { id: req.params.ipId, serviceId: req.params.id } });
    if (!ip) throw notFound("IP not on this service");
    // pool IPs go back to quarantine (cool-off before reuse); hand-added ones are removed
    if (ip.subnetId || ip.serverId) await prisma.ipAddress.update({ where: { id: ip.id }, data: { serviceId: null, isPrimary: false, status: "QUARANTINED" } });
    else await prisma.ipAddress.delete({ where: { id: ip.id } });
    if (ip.isPrimary) {
      const next = await prisma.ipAddress.findFirst({ where: { serviceId: req.params.id }, orderBy: { address: "asc" } });
      if (next) await prisma.ipAddress.update({ where: { id: next.id }, data: { isPrimary: true } });
    }
    const { trackServiceIps } = await import("../provisioning/ip-history");
    await trackServiceIps(req.params.id, "STAFF", { actorId: req.user!.id, note: "Removed on the service" });
    const s = await prisma.service.findUnique({ where: { id: req.params.id }, select: { userId: true } });
    await audit({ actorId: req.user!.id, userId: s?.userId, action: "service.ip_removed", entity: "service", entityId: req.params.id, details: { address: ip.address } });
    res.json({ ok: true });
  }),
);

/** a service given as its id, a link to its page, or its hostname / server name */
export async function resolveServiceRef(ref: string) {
  const r = ref.trim();
  const id = /\/services\/([a-z0-9]{20,})/i.exec(r)?.[1] ?? (/^[a-z0-9]{20,}$/i.test(r) ? r : null);
  if (id) {
    const s = await prisma.service.findUnique({ where: { id }, select: { id: true } });
    if (s) return s.id;
  }
  const byName = await prisma.service.findMany({ where: { hostname: { equals: r, mode: "insensitive" }, status: { notIn: ["TERMINATED", "CANCELLED"] } }, select: { id: true }, take: 2 });
  if (byName.length === 1) return byName[0].id;
  if (byName.length > 1) throw badRequest(`More than one service is called "${r}" — use the service's link or id`);
  throw notFound(`No service found for "${r}" — paste the service page link, its id, or its hostname / server name`);
}

// ───── customer ─────

async function ownBmcService(userId: string, id: string) {
  const s = await prisma.service.findFirst({ where: { id, userId }, select: { id: true, userId: true, status: true, config: true } });
  if (!s) throw notFound("Service not found");
  const b = ((s.config ?? {}) as { bmc?: BmcConfig }).bmc;
  if (!b?.address) throw notFound("This server has no remote management set up");
  return { s, b };
}

clientColo.get(
  "/services/:id/bmc/power",
  requireClient,
  ah(async (req, res) => {
    const { s } = await ownBmcService(req.user!.id, req.params.id);
    if (s.status !== "ACTIVE") throw forbidden("Power readings are available while the service is active");
    res.json({ power: await power(s.id) });
  }),
);

clientColo.get(
  "/services/:id/bmc/login",
  requireClient,
  ah(async (req, res) => {
    const { s, b } = await ownBmcService(req.user!.id, req.params.id);
    if (!b.shareLogin) throw forbidden("Remote management login isn't shared for this server — ask support");
    if (s.status !== "ACTIVE") throw forbidden("Available while the service is active");
    await audit({ actorId: req.user!.id, userId: req.user!.id, action: "service.bmc_password_viewed", entity: "service", entityId: s.id });
    res.json({ username: b.username, password: b.passwordEnc ? decrypt(b.passwordEnc) : null });
  }),
);

clientColo.post(
  "/services/:id/bmc/power-action",
  requireClient,
  ah(async (req, res) => {
    const { type } = parse(z.object({ type: z.enum(RESET_TYPES) }), req.body);
    const { s, b } = await ownBmcService(req.user!.id, req.params.id);
    if (!b.customerPower) throw forbidden("Power control isn't enabled for this server — ask support");
    // a suspended server stays as staff left it
    if (s.status !== "ACTIVE") throw badRequest("Power control is available while the service is active");
    const r = await powerAction(s.id, type);
    lastPower.delete(s.id);
    await audit({ actorId: req.user!.id, userId: req.user!.id, action: "service.bmc_power", entity: "service", entityId: s.id, details: { type: r.resetType } });
    res.json(r);
  }),
);

/** what a customer sees about their server's management (no secrets) */
export function customerColoExtras(config: unknown) {
  const c = (config ?? {}) as Record<string, unknown>;
  return { bmc: publicBmc(c, true), hardware: c.hardware ?? null, network: c.network ?? null, lastPower: c.power ?? null };
}
