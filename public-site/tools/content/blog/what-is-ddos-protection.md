---
title: "What is DDoS protection and how does it work?"
description: What DDoS attacks are, the common types, how mitigation and traffic scrubbing work, and what to look for in DDoS protection for your servers and websites.
category: Security
date: 2027-01-01
cta: ddos
---
A **DDoS (distributed denial-of-service) attack** floods a server or website with so much traffic that real visitors can't get through. The traffic comes from thousands of hijacked devices at once — infected computers, routers, cameras — which is what makes it "distributed" and hard to block by hand.

## Who gets attacked?

Anyone can be a target, but attacks are especially common against game servers, online stores during sales, trading platforms, betting and gaming sites, and businesses targeted by competitors or extortion. Attacks can be bought cheaply online, so even small sites get hit.

## Common types of attack

**Volumetric attacks** try to fill your network connection. UDP floods and amplification attacks (DNS, NTP, memcached) can generate huge amounts of traffic. If the traffic is bigger than your connection, everything stops.

**Protocol attacks** exhaust server or firewall resources — for example SYN floods, which open millions of half-finished connections.

**Application-layer (Layer 7) attacks** send requests that look legitimate — for example thousands of HTTP requests per second to your login or search page — to overload the application itself.

## How DDoS protection works

1. **Detection.** Traffic to your IP is monitored continuously. When it suddenly looks abnormal — in volume or pattern — mitigation starts automatically, usually within seconds.
2. **Scrubbing.** Traffic passes through filtering systems that drop attack packets and let legitimate traffic through. This needs network capacity larger than the attack.
3. **Clean delivery.** Only the clean traffic reaches your server, so your visitors notice little or nothing.

"Always-on" protection filters traffic all the time, so there's no delay while an attack is detected and rerouted.

## What DDoS protection can and can't do

Network-level protection is excellent against volumetric and protocol attacks. Application-layer attacks that imitate real users are harder; for websites, combine network protection with:

- a web application firewall or reverse proxy that can rate-limit and challenge suspicious visitors;
- caching, so pages are served without hitting your database;
- rate limits on expensive endpoints like login, search and checkout.

## What to look for

- **Included by default**, not a paid emergency add-on.
- **Automatic detection and mitigation**, with no manual steps.
- **Enough filtering capacity** for the attacks you're likely to face.
- **Protection for your protocol** — games often use UDP, which needs specific filtering.
- **Support that answers during an attack.**

## If you're under attack right now

Open an urgent [support ticket](/kb/open-support-ticket.html) with your server IP and what you're seeing. Meanwhile, check whether the problem is really an attack — a sudden spike in CPU from a broken script or a traffic surge from a viral post can look similar.

Learn more about [Crapplet DDoS protection](/ddos-protection.html).
