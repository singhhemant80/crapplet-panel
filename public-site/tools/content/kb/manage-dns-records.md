---
title: How to manage DNS records for your domain
description: Add or edit A, CNAME, MX and TXT records for domains registered with Crapplet — for websites, email, Google Workspace and verification.
category: Web hosting & domains
date: 2027-01-01
order: 32
---
DNS records tell the internet where your website and email live. If your domain is registered with Crapplet, you can manage its records from the client area.

## Open the DNS editor

1. Sign in and go to **Domains**.
2. Open the domain.
3. Scroll to **DNS records**.

> **Note:** DNS records you set here only work if the domain uses the nameservers that host this zone. If you've pointed the domain to other nameservers (such as Cloudflare), manage your records there instead.

## Common records

| Type | What it does | Example |
|---|---|---|
| **A** | Points a name to an IPv4 address | `@` → `203.0.113.10` |
| **AAAA** | Points a name to an IPv6 address | `@` → `2001:db8::10` |
| **CNAME** | Makes one name an alias of another | `www` → `example.com` |
| **MX** | Says which server receives your email | `@` → `mail.example.com` (priority 10) |
| **TXT** | Text for verification, SPF, DKIM, DMARC | `@` → `v=spf1 include:_spf.google.com ~all` |

`@` means the domain itself (example.com); `www` means www.example.com.

## Examples

**Point the domain to a VPS:** add an **A** record for `@` and another for `www`, both with your VPS IP.

**Use Google Workspace or Zoho Mail:** delete old MX records and add the MX records your email provider gives you, plus their SPF TXT record.

**Verify your site with Google Search Console:** add the TXT record Google shows you for `@`.

## How long do changes take?

New records usually work within minutes. Changes to existing records can take up to a few hours because of caching.
