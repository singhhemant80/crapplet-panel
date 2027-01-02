---
title: How to connect to your Windows VPS with Remote Desktop (RDP)
description: Connect to your Crapplet Windows VPS from a Windows PC, Mac, Android phone or iPhone using Remote Desktop.
category: VPS management
date: 2027-01-01
order: 21
cta: windows
---
Remote Desktop (RDP) shows your Windows VPS desktop on your own screen. You'll need the **IP address**, **username** (usually `Administrator`) and **password** from the service page — click **Show password** to see it.

## From a Windows PC

1. Press the Windows key, type **Remote Desktop Connection** and open it (or press `Win + R`, type `mstsc` and press Enter).
2. In **Computer**, enter your VPS IP address and click **Connect**.
3. Enter the username `Administrator` and your password. Tick **Remember me** if it's your own computer.
4. If a certificate warning appears, tick *Don't ask me again* and click **Yes**. This is normal for a new server.

## From a Mac

1. Install **Windows App** (previously *Microsoft Remote Desktop*) from the Mac App Store.
2. Click **+** → **Add PC**, enter the IP address and save.
3. Double-click the PC, enter `Administrator` and the password, and accept the certificate.

## From Android or iPhone

Install **Windows App** (Microsoft Remote Desktop) from the Play Store or App Store, add a PC with your IP, and connect with the same username and password.

## Copy files to your VPS

In Remote Desktop Connection on Windows, click **Show Options** → **Local Resources** → **More…** and tick the drives you want to share. They appear in *This PC* on the VPS. Copy and paste of files and text also works during a session.

## Can't connect?

- **"Remote Desktop can't connect to the remote computer"** — check that the VPS shows **Online** in the client area. A new VPS or a reinstall needs a few minutes to finish setting up Windows.
- **Wrong password** — copy it again with **Show password**. Passwords are case-sensitive. If you changed it and forgot it, [reset it from the client area](/kb/reset-vps-password.html).
- **It worked before but stopped** — a Windows update may be installing. Wait ten minutes, or open the [browser console](/kb/vps-browser-console.html) to see what the server is doing.
- **Firewall changes** — if you changed Windows Firewall or the RDP port, use the browser console to undo it.

> **Tip:** Change the default password after your first login, and don't leave your desktop logged in on shared computers.
