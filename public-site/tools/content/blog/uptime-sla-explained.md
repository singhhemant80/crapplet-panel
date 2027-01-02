---
title: "Uptime and SLAs explained: what 99.9% really means"
description: What uptime percentages mean in hours and minutes of downtime, what an SLA covers, and how to build a website or service that stays online.
category: Infrastructure
date: 2027-01-01
cta: dedicated
---
Hosting companies advertise uptime as a percentage: 99.9%, 99.95%, 99.99%. The numbers look almost the same, but the difference in actual downtime is large.

## Uptime percentages in real time

| Uptime | Downtime per month | Downtime per year |
|---|---|---|
| 99% | ~7 hours 18 minutes | ~3 days 15 hours |
| 99.5% | ~3 hours 39 minutes | ~1 day 20 hours |
| 99.9% | ~44 minutes | ~8 hours 46 minutes |
| 99.95% | ~22 minutes | ~4 hours 23 minutes |
| 99.99% | ~4 minutes 23 seconds | ~52 minutes |

Each extra "nine" cuts allowed downtime by a factor of ten — and costs more to achieve, because it needs redundancy at every level.

## What an SLA is

A **Service Level Agreement (SLA)** is the provider's commitment about uptime, and what happens if they miss it — usually a **service credit** on your next invoice. Read an SLA for:

- **What's covered** — usually the network and power to your server, not the software you run on it.
- **What's excluded** — scheduled maintenance, attacks, problems caused by your own configuration.
- **How to claim** — often you need to open a ticket within a set period.

## What the provider controls — and what you control

The data centre provides redundant power, cooling and network. But many outages happen **inside** the server:

- a full disk stops the database;
- a plugin update breaks the site;
- an expired SSL certificate or domain;
- memory leaks crash an application;
- a compromised server gets suspended.

An SLA can't protect you from those, so good habits matter as much as the provider.

## How to keep your service online

1. **Monitor it.** Use an uptime monitor that checks your site every minute and alerts you by email, SMS or WhatsApp.
2. **Watch resources.** Keep disk usage under 80% and check memory and CPU graphs in the client area.
3. **Automate renewals.** Keep [wallet credit with auto-renew](/kb/auto-renew.html) on so services and domains never lapse.
4. **Test updates** on a staging copy before production.
5. **Keep backups off the server** — see the [3-2-1 rule](/blog/server-backups-3-2-1.html).
6. **Add redundancy for critical services** — two servers behind a load balancer, database replication, or a standby server you can switch to.

## Planned maintenance

Even the best infrastructure needs occasional maintenance. Good providers announce it in advance and schedule it at quiet hours. Keep your contact email up to date so you get those notices.

Our infrastructure is backed by a 99.99% uptime SLA. See our [dedicated servers](/dedicated-hosting.html) and [VPS plans](/linux-vps-hosting.html).
