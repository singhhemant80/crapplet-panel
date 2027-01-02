---
title: How to connect to your Linux VPS with SSH
description: Log in to your Crapplet Linux VPS from Windows, macOS, Linux or your phone using SSH and the details in your client area.
category: VPS management
date: 2027-01-01
order: 20
cta: linux
---
SSH (Secure Shell) gives you a command line on your Linux VPS. You'll need three things, all on the service page in the client area:

- **IP address** — under Login details (Primary IP)
- **Username** — usually `root`
- **Password** — click **Show password**

## From Windows 10 or 11

Windows has SSH built in.

1. Press the Windows key, type **PowerShell** and open it.
2. Type the command below, replacing the IP with yours, and press Enter:

```bash
ssh root@203.0.113.10
```

3. The first time, you'll be asked to trust the server's fingerprint. Type `yes` and press Enter.
4. Paste your password (right-click pastes in PowerShell) and press Enter. Nothing appears while you type a password — that's normal.

You can also use **PuTTY**: put the IP in *Host Name*, keep port 22, click *Open* and log in as `root`.

## From macOS or Linux

Open **Terminal** and run the same command:

```bash
ssh root@203.0.113.10
```

## From Android or iPhone

Install an SSH app such as **Termius** or **JuiceSSH**, add a new host with your IP, username `root` and password, and connect.

## Can't connect?

| Message | What it means | What to do |
|---|---|---|
| `Connection timed out` | The server is off, still installing, or a firewall blocks port 22. | Check the VPS is **Online** in the client area. If you changed the SSH port or firewall, use the [browser console](/kb/vps-browser-console.html). |
| `Connection refused` | SSH isn't running or is on another port. | Log in with the [browser console](/kb/vps-browser-console.html) and start SSH: `systemctl start ssh` (or `sshd`). |
| `Permission denied` | Wrong username or password. | Copy the password again with **Show password**, or [reset the password](/kb/reset-vps-password.html). |
| `REMOTE HOST IDENTIFICATION HAS CHANGED` | You reinstalled the OS, so the server has a new key. | Run `ssh-keygen -R 203.0.113.10` and connect again. |

> **Tip:** Once you're in, follow our checklist of [the first things to do on a new Linux VPS](/blog/secure-new-linux-vps.html) — especially setting up SSH keys and a firewall.
