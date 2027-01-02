---
title: What is VPS hosting? A plain-English guide
description: What a virtual private server is, how it differs from shared hosting, what you can run on one, and how to tell if you need one.
category: VPS basics
date: 2027-01-01
cta: linux
---
A **VPS (virtual private server)** is a slice of a powerful physical server that behaves like a computer of your own. You get a guaranteed share of CPU, memory (RAM) and storage, your own operating system, and full administrator access — without the cost of renting a whole machine.

## How a VPS works

A physical server in a data centre has many CPU cores, a lot of RAM and fast NVMe drives. Software called a **hypervisor** (we use KVM) divides that machine into several isolated virtual servers. Each one:

- runs its **own operating system** — Ubuntu, Debian, AlmaLinux, Windows Server and so on;
- has **dedicated resources** that other customers can't borrow;
- has its **own public IP address**;
- can be **rebooted, reinstalled or reconfigured** without affecting anyone else.

From the inside, it looks and feels like a real server. You log in with SSH (Linux) or Remote Desktop (Windows) and install whatever you like.

## VPS vs shared hosting

With **shared hosting**, hundreds of websites share one server and one set of software. It's cheap and easy, but you can't install your own software, and a busy neighbour can slow you down.

With a **VPS**, the resources are yours and so is the control. The trade-off is that you're responsible for the software on it — updates, security and configuration — unless you pay for a managed service.

| | Shared hosting | VPS | Dedicated server |
|---|---|---|---|
| Resources | Shared with many sites | Guaranteed slice | Whole machine |
| Root / admin access | No | Yes | Yes |
| Install any software | No | Yes | Yes |
| Typical use | Small websites, blogs | Apps, busy sites, trading, tools | Heavy workloads |
| Price | Lowest | Medium | Highest |

For a deeper comparison, read [VPS vs shared vs dedicated hosting](/blog/vps-vs-shared-vs-dedicated.html).

## What people run on a VPS

- **Websites and web apps** that have outgrown shared hosting, including WooCommerce stores and Laravel or Node.js apps.
- **Trading platforms** such as MetaTrader 4/5 with expert advisors running 24/7 — see [what is a Forex VPS](/blog/what-is-forex-vps.html).
- **Business software** like [Tally on Cloud](/blog/tally-on-cloud-benefits.html), accessed by the whole team from anywhere.
- **Automation** tools such as [n8n](/blog/self-host-n8n-docker.html).
- **Game servers** — [Minecraft](/blog/minecraft-server-on-vps.html) is a popular one.
- **VPNs, databases, CI runners, bots** and development environments.

## Linux or Windows?

Linux VPS plans cost less and are the standard for websites, databases and most server software. Windows VPS plans include a Windows Server licence and are the right choice when you need Windows-only software — MT4/MT5, Tally, desktop apps or ASP.NET. We compare them in [Linux vs Windows VPS](/blog/linux-vs-windows-vps.html).

## How much power do you need?

For a small website or a couple of trading terminals, 2 GB of RAM is a comfortable start; busier sites and databases want 4–8 GB or more. The nice thing about a VPS is that you can [upgrade later](/kb/upgrade-vps-plan.html) without moving your data. Our [sizing guide](/blog/how-much-ram-cpu-vps.html) goes into detail.

## Is a VPS right for you?

A VPS is a good fit if any of these are true:

- Your site is slow on shared hosting or keeps hitting resource limits.
- You need software that shared hosting won't let you install.
- Something must run 24/7, even when your own computer is off.
- You want a fixed public IP address.

If you just need a simple website and email, [shared hosting](/shared-hosting.html) is easier and cheaper. If you need a VPS, ours run in a Tier III data centre in Noida, so latency to users across India is low — [see the Linux VPS plans](/linux-vps-hosting.html).
