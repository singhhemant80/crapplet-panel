---
title: How much RAM and CPU does my VPS need?
description: A practical VPS sizing guide for websites, WordPress, online stores, MT4/MT5, Tally, n8n, Minecraft and databases — plus how to tell when it's time to upgrade.
category: VPS basics
date: 2027-01-01
cta: linux
---
Buying too small a VPS means a slow server; buying too big means paying for resources you don't use. The good news is that a VPS can be [upgraded later](/kb/upgrade-vps-plan.html) without moving your data, so you only need a sensible starting point.

## The three resources

- **CPU (vCPU cores)** — how much work the server can do at once. More cores help with many simultaneous visitors, compiling, video and busy databases.
- **RAM (memory)** — how many things can run at once without slowing down. Running out of RAM is the most common cause of a slow server.
- **Storage (NVMe SSD)** — space for the operating system, your files, databases, logs and backups. Leave at least 20–30% free.

## Starting points

These are typical starting points, not hard rules — your traffic and software decide the rest.

| Workload | vCPU | RAM | Storage |
|---|---|---|---|
| One small website or blog (Linux) | 1 | 1–2 GB | 20–40 GB |
| WordPress / WooCommerce, moderate traffic | 2 | 4 GB | 40–80 GB |
| Several websites with a control panel | 2–4 | 4–8 GB | 80+ GB |
| MT4/MT5, 1–2 terminals (Windows) | 1–2 | 2 GB | 40 GB |
| MT4/MT5, 3–6 terminals (Windows) | 2–4 | 4–8 GB | 60 GB |
| Tally on Cloud, 1–3 users (Windows) | 2 | 4 GB | 60 GB |
| n8n automation (Linux, Docker) | 2 | 2–4 GB | 40 GB |
| Minecraft, 5–15 players | 2 | 4 GB | 40 GB |
| Minecraft, modded or 20+ players | 4 | 8 GB+ | 60 GB+ |
| Production database | 4+ | 8 GB+ | as needed |

> **Tip:** Windows uses more memory for itself than Linux. As a rule of thumb, give a Windows VPS at least 2 GB more RAM than you'd give Linux for the same job.

## Signs you need more

**RAM is short when…**

- the server gets slow over time and recovers after a reboot;
- `free -h` (Linux) shows almost no *available* memory and swap is in use;
- Task Manager (Windows) shows memory at 90%+ most of the time;
- your database or PHP processes get killed ("Out of memory" in logs).

**CPU is short when…**

- the CPU graph in the client area sits near 100% for long periods;
- `top` shows a load average higher than your number of cores;
- pages take long to generate even with few visitors.

**Storage is short when…**

- `df -h` shows more than 80% used — clean up logs and old backups, or upgrade.

## Before upgrading, optimise

Sometimes a quick fix beats a bigger plan:

- Turn on caching for WordPress (a page cache plugin plus Redis or OPcache).
- Limit the number of MT4/MT5 charts and EAs per terminal; close unused charts.
- Rotate and delete old log files.
- Check for runaway processes with `top` or Task Manager.

## Still unsure?

Start with the plan that matches the table, watch the graphs on your service page for a week, and upgrade if needed. Or tell us what you're running on [WhatsApp](https://wa.me/919039573607) and we'll recommend a size.
