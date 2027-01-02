---
title: 10 things to do after buying a Linux VPS
description: A step-by-step checklist to secure and set up a new Ubuntu or Debian VPS — updates, a sudo user, SSH keys, firewall, Fail2ban, automatic updates and backups.
category: Server guides
date: 2027-01-01
cta: linux
---
A brand-new VPS is connected to the internet from its first second, and automated bots start trying passwords within minutes. Spend 20 minutes on these steps and your server will be far safer than most. Commands are for **Ubuntu and Debian**; notes for AlmaLinux/Rocky are included where they differ.

## 1. Log in and update everything

[Connect with SSH](/kb/connect-linux-vps-ssh.html) as `root`, then update:

```bash
apt update && apt -y upgrade
```

On AlmaLinux/Rocky: `dnf -y upgrade`. Reboot if a new kernel was installed: `reboot`.

## 2. Set the hostname and time zone

```bash
hostnamectl set-hostname server1.example.com
timedatectl set-timezone Asia/Kolkata
```

## 3. Create a normal user with sudo

Working as root all the time is risky. Create your own user:

```bash
adduser deploy
usermod -aG sudo deploy      # on AlmaLinux/Rocky: usermod -aG wheel deploy
```

## 4. Use SSH keys instead of passwords

On **your own computer**, create a key if you don't have one and copy it to the server:

```bash
ssh-keygen -t ed25519
ssh-copy-id deploy@your.server.ip
```

On Windows, `ssh-copy-id` isn't available — open the public key (`C:\Users\you\.ssh\id_ed25519.pub`) and paste its contents into `/home/deploy/.ssh/authorized_keys` on the server.

Test that you can log in as `deploy` **with the key** before continuing.

## 5. Lock down SSH

Edit `/etc/ssh/sshd_config` (or add a file in `/etc/ssh/sshd_config.d/`):

```text
PermitRootLogin no
PasswordAuthentication no
```

Then restart SSH: `systemctl restart ssh` (`sshd` on AlmaLinux/Rocky).

> **Warning:** Keep your current session open and test a new login in a second window before closing it. If you lock yourself out, the [browser console](/kb/vps-browser-console.html) in the client area always works.

## 6. Turn on a firewall

Allow only what you need:

```bash
ufw allow OpenSSH
ufw allow 80,443/tcp     # only if you run a website
ufw enable
ufw status
```

On AlmaLinux/Rocky, use `firewall-cmd` instead.

## 7. Install Fail2ban

Fail2ban blocks IPs that keep failing to log in:

```bash
apt -y install fail2ban
systemctl enable --now fail2ban
```

The default settings protect SSH straight away.

## 8. Turn on automatic security updates

```bash
apt -y install unattended-upgrades
dpkg-reconfigure -plow unattended-upgrades
```

## 9. Add swap on small plans

On 1–2 GB plans, a little swap prevents crashes when memory spikes:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile
mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## 10. Plan your backups

A server without backups is one mistake away from disaster. Follow the [3-2-1 backup rule](/blog/server-backups-3-2-1.html): keep copies of your important data somewhere other than the server itself — for example, nightly database dumps synced to object storage or another server.

## What next?

Your server is now ready for real work. If you're hosting a website, continue with [how to host a website on a VPS with Nginx and free SSL](/blog/host-website-on-vps-nginx-ssl.html).
