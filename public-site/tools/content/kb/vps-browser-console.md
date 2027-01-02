---
title: How to use the browser console (VNC) for your VPS
description: See and control your VPS screen directly from your browser — even when SSH or RDP isn't working.
category: VPS management
date: 2027-01-01
order: 25
---
The console shows your VPS's screen exactly as if a monitor and keyboard were plugged into it. It works even when the network inside the server is broken, so it's the best way to fix a firewall mistake, a failed boot or a forgotten network change.

## Open the console

1. Sign in and open your VPS under **Services**.
2. Click **Open console**.
3. The console opens in a new page. Click inside it to type.

On Linux you'll see a login prompt — log in as `root` with your password. On Windows you'll see the lock screen.

## Tips

- **Ctrl + Alt + Del** (Windows) — use the button in the console toolbar; pressing it on your keyboard would act on your own computer.
- **Pasting passwords** — most consoles can't paste. Type the password, or use the clipboard/"send text" button if the toolbar has one.
- **Keyboard layout** — the console uses a US layout. If symbols come out wrong, that's why.
- The console is for fixing things. For everyday work, [SSH](/kb/connect-linux-vps-ssh.html) and [RDP](/kb/connect-windows-vps-rdp.html) are faster and support copy and paste.

## Common fixes from the console

- **Locked yourself out with a firewall (Linux):** `ufw disable` or `iptables -F`, then fix the rules.
- **SSH not running:** `systemctl restart ssh` (Debian/Ubuntu) or `systemctl restart sshd` (AlmaLinux/Rocky).
- **Windows firewall blocking RDP:** open *Windows Defender Firewall* and allow *Remote Desktop*.

If the console screen is black, press a key to wake it. If it doesn't load at all, [open a ticket](/kb/open-support-ticket.html).
