---
title: How to self-host n8n on a VPS with Docker
description: Install n8n, the open-source workflow automation tool, on an Ubuntu VPS with Docker Compose and automatic HTTPS, then keep it updated and backed up.
category: Server guides
date: 2027-01-01
cta: n8n
---
[n8n](https://n8n.io) is an open-source workflow automation tool — think Zapier, but on your own server, with no per-task pricing. Self-hosting it on a VPS gives you unlimited workflows and executions and keeps your data under your control.

## What you need

- An Ubuntu VPS with at least **2 GB RAM** (4 GB if you'll run many or heavy workflows).
- A domain or subdomain, for example `n8n.example.com`, with an **A record** pointing to the VPS IP.
- The basics from [10 things to do after buying a Linux VPS](/blog/secure-new-linux-vps.html).

## 1. Install Docker

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
```

Log out and back in so the group change applies. Open the web ports:

```bash
sudo ufw allow 80,443/tcp
```

## 2. Create the project

```bash
mkdir ~/n8n && cd ~/n8n
```

Create `docker-compose.yml`:

```yaml
services:
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile
      - caddy_data:/data
  n8n:
    image: docker.n8n.io/n8nio/n8n
    restart: unless-stopped
    environment:
      - N8N_HOST=n8n.example.com
      - N8N_PROTOCOL=https
      - WEBHOOK_URL=https://n8n.example.com/
      - GENERIC_TIMEZONE=Asia/Kolkata
      - TZ=Asia/Kolkata
    volumes:
      - n8n_data:/home/node/.n8n
volumes:
  caddy_data:
  n8n_data:
```

Create `Caddyfile` (Caddy gets and renews the SSL certificate for you):

```text
n8n.example.com {
    reverse_proxy n8n:5678
}
```

Replace `n8n.example.com` with your own domain in both files.

## 3. Start it

```bash
docker compose up -d
```

After a minute, open `https://n8n.example.com` and create your owner account. That's it — n8n is running.

## 4. Update n8n

```bash
cd ~/n8n
docker compose pull
docker compose up -d
```

Check n8n's release notes before big version jumps.

## 5. Back up your workflows

All your workflows, credentials and settings live in the `n8n_data` volume. Back it up regularly, for example:

```bash
docker run --rm -v n8n_n8n_data:/data -v $PWD:/backup alpine tar czf /backup/n8n-$(date +%F).tar.gz -C /data .
```

Copy the archive off the server — see the [3-2-1 backup rule](/blog/server-backups-3-2-1.html). Keep the encryption key inside the data folder safe: without it, saved credentials can't be decrypted.

## Tips

- For heavy use, switch n8n's database from the default SQLite to **PostgreSQL**.
- Protect webhooks that trigger important actions with authentication.
- Watch memory in the client area graphs; workflows that handle large files need more RAM.

Don't want to manage Docker yourself? Our [n8n VPS plans](/n8n-vps-hosting.html) are built for exactly this.
