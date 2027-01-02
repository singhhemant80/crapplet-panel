---
title: How to reinstall the operating system on your VPS
description: Reinstall your VPS with a fresh copy of Ubuntu, Debian, AlmaLinux, Windows Server or another OS from the client area.
category: VPS management
date: 2027-01-01
order: 24
---
Reinstalling gives you a completely fresh server. It's useful if something has gone badly wrong, if the server was compromised, or if you want to switch to a different operating system.

> **Warning:** Reinstalling **erases everything** on the VPS — files, databases, websites and settings. It can't be undone. Download anything you need first.

## Reinstall

1. Sign in and open your VPS under **Services**.
2. Click **Reinstall**.
3. Choose the operating system and version you want from the list.
4. Set the new root or Administrator password (or use the generated one).
5. Confirm. The reinstall starts straight away.

## How long does it take?

Most Linux images are ready in a few minutes. Windows takes longer — allow 10–20 minutes for Windows Server to finish its first-boot setup before connecting with RDP.

## After the reinstall

- Your **IP address stays the same**.
- When you connect with SSH, you may see a *host key changed* warning because the server is new. Run `ssh-keygen -R your.ip.address` on your computer and connect again.
- Re-apply your security basics — see [the first things to do on a new Linux VPS](/blog/secure-new-linux-vps.html).

## Can I switch between Linux and Windows?

Windows images appear only on plans that include a Windows licence. If you want to move from a Linux plan to Windows, [open a ticket](/kb/open-support-ticket.html) and we'll help you change the plan.
