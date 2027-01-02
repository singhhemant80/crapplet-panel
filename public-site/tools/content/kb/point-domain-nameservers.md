---
title: How to point your domain to your Crapplet hosting
description: Connect your domain to your website using our nameservers, or keep your current DNS provider and add A records instead.
category: Web hosting & domains
date: 2027-01-01
order: 31
---
After you buy web hosting, your domain needs to point to our server before your website shows up. There are two ways to do it — pick one.

## Option 1 — use our nameservers (recommended)

This hands DNS for the domain to us, so website, email and SSL work without extra setup.

1. Find your nameservers. They're in the **welcome email** we sent when the account was set up, and on the service page under *Point your domain to us*. They usually are:

```text
ns1.crapplet.co.in
ns2.crapplet.co.in
```

2. Sign in where you bought the domain (GoDaddy, Hostinger, BigRock, Namecheap and so on).
3. Open the domain's **Nameservers** setting, choose *custom nameservers*, and replace the existing ones with ours.
4. Save.

If the domain is registered **with Crapplet**, go to **Domains** in the client area, open the domain, enter the nameservers under **Nameservers** and click **Save nameservers**.

## Option 2 — keep your DNS, add records

If your DNS is somewhere else you want to keep (for example Cloudflare), leave the nameservers alone and create records pointing to our server. The service page shows the exact records; typically:

| Type | Name | Value |
|---|---|---|
| A | `@` | your server IP |
| A | `www` | your server IP |
| MX | `@` | the mail server shown on your service page |

## How long does it take?

DNS changes usually take effect within a few hours, and can take up to 24 hours (occasionally 48). During that time some visitors may still see the old site.

You can check progress at any time:

```bash
nslookup yourdomain.com
```

When it returns our server's IP, you're done. Then turn on free SSL from cPanel (**SSL/TLS Status** → *Run AutoSSL*).
