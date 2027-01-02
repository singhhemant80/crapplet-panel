---
title: How to run a Minecraft server on a VPS
description: Set up a Minecraft Java server on an Ubuntu VPS with Paper, keep it running 24/7 with systemd, open the port and back up your world.
category: Server guides
date: 2027-01-01
cta: minecraft
---
Running your own Minecraft server on a VPS means no lag from a home connection, a server that's online even when your PC is off, and full control over plugins and settings. This guide sets up a **Java Edition** server using **Paper**, a fast, plugin-friendly server build.

## What you need

- An Ubuntu VPS. For 5–15 players, 2 vCPU and 4 GB RAM is a good start; modded servers need more (see our [sizing guide](/blog/how-much-ram-cpu-vps.html)).
- The basics from [10 things to do after buying a Linux VPS](/blog/secure-new-linux-vps.html).

## 1. Install Java

Recent Minecraft versions need Java 21:

```bash
sudo apt update
sudo apt -y install openjdk-21-jre-headless screen
java -version
```

## 2. Create a user and folder

```bash
sudo adduser --disabled-password --gecos "" minecraft
sudo -iu minecraft
mkdir server && cd server
```

## 3. Download Paper

Get the download link for the latest build from [papermc.io/downloads](https://papermc.io/downloads) and download it:

```bash
wget -O paper.jar "PASTE-THE-DOWNLOAD-LINK-HERE"
```

## 4. First start and EULA

```bash
java -Xms2G -Xmx3G -jar paper.jar --nogui
```

The server stops and asks you to accept the EULA. Open `eula.txt`, change `eula=false` to `eula=true`, and start it again. When you see `Done`, type `stop`. Then type `exit` to go back to your sudo user.

> **Tip:** Set `-Xmx` to about 1 GB less than your VPS's total RAM, so the operating system has room to breathe.

## 5. Open the port

```bash
sudo ufw allow 25565/tcp
```

## 6. Run it 24/7 with systemd

Create `/etc/systemd/system/minecraft.service`:

```ini
[Unit]
Description=Minecraft server
After=network.target

[Service]
User=minecraft
WorkingDirectory=/home/minecraft/server
ExecStart=/usr/bin/java -Xms2G -Xmx3G -jar paper.jar --nogui
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now minecraft
sudo systemctl status minecraft
```

The server now starts by itself after a reboot and restarts if it crashes.

## 7. Connect

In Minecraft, go to **Multiplayer → Add Server** and enter your VPS IP. Want a nicer address like `play.example.com`? Add an **A record** pointing to the IP — see [managing DNS records](/kb/manage-dns-records.html).

## 8. Settings and plugins

- Edit `server.properties` for the MOTD, game mode, difficulty, max players and `view-distance` (lower it to reduce load).
- Drop plugin `.jar` files into the `plugins` folder and restart: `sudo systemctl restart minecraft`.
- Make yourself an operator from the console or with `op YourName`.

## 9. Back up your world

Stop the server, or use a backup plugin, and copy the `world` folders somewhere safe regularly:

```bash
sudo systemctl stop minecraft
sudo tar czf /root/mc-backup-$(date +%F).tar.gz -C /home/minecraft/server world world_nether world_the_end
sudo systemctl start minecraft
```

Keep copies off the server too — see [the 3-2-1 backup rule](/blog/server-backups-3-2-1.html).

Our [Minecraft VPS plans](/minecraft-vps-hosting.html) run on fast NVMe storage in Noida, with DDoS protection to keep griefers from knocking your server offline.
