/**
 * Sync a customer's details with their GSTIN: the GST register (through Cashfree's GSTIN
 * verification — the same Cashfree SecureID keys as Aadhaar KYC) gives the legal and trade name, the
 * registered address and whether the GSTIN is active. Staff preview the changes and apply them; a
 * customer who adds or changes their GSTIN gets their billing details filled from it automatically.
 *
 * What's updated: company name (trade name, else legal name), address, city, state + GST state code,
 * PIN code, country India. Kept on the profile too: legal / trade name, GST status, when it was checked.
 */
import { prisma } from "../../db";
import { badRequest, HttpError, notFound } from "../../lib/http";
import { INDIAN_STATES } from "../auth/states";
import { cf, getKycSettings } from "../kyc/kyc";

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export interface GstDetails {
  gstin: string;
  valid: boolean;
  status: string | null;
  legalName: string | null;
  tradeName: string | null;
  constitution: string | null;
  taxpayerType: string | null;
  registeredOn: string | null;
  address: string | null;
  /** what the profile becomes */
  profile: { companyName: string | null; address1: string; address2: string | null; city: string; state: string; stateCode: string; postcode: string; country: "IN" };
}

type J = Record<string, any>;
const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const title = (v: string) => (v === v.toUpperCase() ? v.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()) : v);

/** Look a GSTIN up on the GST register. */
export async function lookupGstin(raw: string): Promise<GstDetails> {
  const gstin = raw.trim().toUpperCase();
  if (!GSTIN_RE.test(gstin)) throw badRequest("That doesn't look like a valid GSTIN (15 characters, e.g. 23ABCDE1234F1Z5)");
  const s = await getKycSettings();
  if (!s.gstSync) throw badRequest("GST sync is switched off — turn it on under Customers → Identity (KYC)");
  if (!s.clientId || !s.clientSecret) throw badRequest("Add the Cashfree SecureID keys under Customers → Identity (KYC) first — GST lookup uses the same keys");
  let j: J;
  try {
    j = await cf<J>(s, "POST", "/gstin", { GSTIN: gstin });
  } catch (e) {
    const pm = (e as { providerMessage?: string }).providerMessage;
    throw new HttpError(502, pm ? `GST lookup failed — Cashfree said ${pm}` : (e as Error).message);
  }
  const valid = j.valid === true || j.valid === "true" || (j.valid === undefined && /^gstin exists/i.test(String(j.message ?? "")));
  if (!valid) throw new HttpError(404, `GSTIN ${gstin} wasn't found on the GST register`);
  const a = (j.principal_place_split_address ?? {}) as J;
  const full = clean(j.principal_place_address);
  const pin = clean(a.pincode) || /\b(\d{6})\b(?!.*\b\d{6}\b)/.exec(full)?.[1] || "";
  const line1 = [a.flat_number, a.building_number, a.building_name, a.floor_number].map(clean).filter(Boolean).join(", ");
  const line2 = [a.street, a.location].map(clean).filter(Boolean).join(", ");
  const city = clean(a.city) || clean(a.district) || clean(a.location);
  const stateCode = gstin.slice(0, 2);
  const legalName = clean(j.legal_name_of_business) || null;
  const tradeName = clean(j.trade_name_of_business) || null;
  return {
    gstin,
    valid,
    status: clean(j.gst_in_status) || null,
    legalName,
    tradeName,
    constitution: clean(j.constitution_of_business) || null,
    taxpayerType: clean(j.taxpayer_type) || null,
    registeredOn: clean(j.date_of_registration) || null,
    address: full || null,
    profile: {
      companyName: title(tradeName || legalName || "") || null,
      // no split address → the whole registered address on line 1 (without the PIN)
      address1: title(line1 || line2 || full.replace(/,?\s*\d{6}\s*$/, "")).slice(0, 200),
      address2: line1 && line2 ? title(line2).slice(0, 200) : null,
      city: title(city).slice(0, 100),
      state: INDIAN_STATES[stateCode] ?? title(clean(a.state)),
      stateCode,
      postcode: pin,
      country: "IN",
    },
  };
}

const FIELDS = ["companyName", "address1", "address2", "city", "state", "stateCode", "postcode", "country"] as const;

/** Look up a customer's GSTIN; with `apply`, write the details to their profile. Returns what changes. */
export async function syncCustomerGst(userId: string, opts: { apply?: boolean; gstin?: string } = {}) {
  const p = await prisma.clientProfile.findUnique({ where: { userId } });
  if (!p) throw notFound("Customer not found");
  const gstin = (opts.gstin ?? p.gstin ?? "").trim().toUpperCase();
  if (!gstin) throw badRequest("This customer has no GSTIN");
  const d = await lookupGstin(gstin);
  const changes = FIELDS.map((f) => ({ field: f, from: (p as Record<string, unknown>)[f] ?? null, to: d.profile[f] ?? null }))
    // never blank out what we have with an empty value from the register
    .filter((c) => c.to !== null && c.to !== "" && String(c.from ?? "") !== String(c.to));
  if (opts.apply) {
    await prisma.clientProfile.update({
      where: { userId },
      data: {
        gstin,
        ...Object.fromEntries(changes.map((c) => [c.field, c.to])),
        gstVerifiedAt: new Date(),
        gstLegalName: d.legalName,
        gstTradeName: d.tradeName,
        gstStatus: d.status,
      },
    });
  }
  return { details: d, changes, applied: !!opts.apply };
}

/** For the customer's own GSTIN change: fill the details in the background, never failing their save. */
export function syncCustomerGstLater(userId: string) {
  setTimeout(async () => {
    // switched off: nothing happens (and nothing is paid for)
    if (!(await getKycSettings().catch(() => null))?.gstSync) return;
    syncCustomerGst(userId, { apply: true }).catch((e) => console.warn(`[gst] sync for ${userId} skipped: ${(e as Error).message}`));
  }, 0);
}
