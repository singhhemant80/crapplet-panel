---
title: How to start, reboot or shut down your VPS
description: Use the power controls in the client area — start, reboot, shutdown, power off and hard reset — and when to use each.
category: VPS management
date: 2027-01-01
order: 22
---
Open your VPS under **Services** and find **Power & performance**. The live status (Online / Offline) is shown at the top.

| Button | What it does | Use it when |
|---|---|---|
| **Start** | Powers the VPS on. | The VPS is offline. |
| **Reboot** | Asks the operating system to restart cleanly. | After updates, or if things feel slow. |
| **Shutdown** | Asks the operating system to shut down cleanly. | You want the server off for a while. |
| **Power off** | Cuts power straight away, like pulling the plug. | The VPS doesn't respond to Shutdown. |
| **Hard reset** | Cuts power and starts it again immediately. | The VPS is frozen and doesn't respond to Reboot. |

> **Warning:** Power off and Hard reset don't give the operating system time to save files. Use them only when Reboot or Shutdown doesn't work, or you may lose unsaved data.

## How long does it take?

A Linux VPS usually reboots in under a minute. Windows can take a few minutes, longer if updates are installing. The status badge updates by itself.

## The VPS is online but I still can't connect

Open the [browser console](/kb/vps-browser-console.html). It shows the server's screen directly, so you can see if it's stuck at boot, installing updates, or if a firewall setting is blocking you.

## Graphs

Below the buttons you'll find **CPU** and **network** graphs for the last 24 hours. A CPU line stuck at 100% often explains a slow server — check which process is using it with `top` (Linux) or Task Manager (Windows).
