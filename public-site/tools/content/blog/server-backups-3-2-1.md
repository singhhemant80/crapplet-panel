---
title: "Server backups made simple: the 3-2-1 rule"
description: How to back up a VPS or website properly — the 3-2-1 rule, what to back up, how often, tools for Linux and Windows, and testing that restores actually work.
category: Security
date: 2027-01-01
cta: linux
---
Hardware fails, people make mistakes, updates go wrong and ransomware exists. A good backup turns any of these from a disaster into an inconvenience. The classic way to get it right is the **3-2-1 rule**.

## The 3-2-1 rule

- **3 copies** of your data — the live copy plus two backups.
- **2 different types of storage** — for example, the server's disk and object storage.
- **1 copy off-site** — somewhere completely separate from your server, so one incident can't destroy everything.

A backup stored only on the same server isn't really a backup: if the server is deleted, hacked or its disk fails, the backup goes with it.

## What to back up

- **Databases** — usually your most important data. Use proper dumps (`mysqldump`, `pg_dump`) rather than copying database files while they're running.
- **Website and application files** — especially uploads (for WordPress, the `wp-content` folder).
- **Configuration** — Nginx/Apache configs, `.env` files, crontabs, SSL and application settings.
- **Email**, if you host it yourself.

You usually don't need to back up the operating system itself — you can [reinstall it](/kb/reinstall-vps-os.html) in minutes. Keep notes or scripts of how you set the server up.

## How often?

Ask: *how much work can I afford to lose?* If the answer is "one day", back up daily. Busy stores and apps may need database backups every hour. Keep several versions — for example 7 daily, 4 weekly and 3 monthly — so you can go back to before a problem started.

## Tools

**Linux**

- `mysqldump` / `pg_dump` in a nightly cron job for databases.
- **restic** or **BorgBackup** — encrypted, deduplicated backups to object storage or another server.
- **rsync** for simple file copies to another machine.

A minimal nightly database backup with cron:

```bash
0 2 * * * mysqldump --single-transaction --all-databases | gzip > /backup/db-$(date +\%F).sql.gz
```

Then sync `/backup` off the server with restic or rsync.

**Windows**

- **Windows Server Backup** for system and file backups.
- Sync important folders to cloud storage, or use a backup agent.
- For Tally, copy the Tally Data folder daily.

**cPanel hosting**

- Use cPanel's **Backup** tool (or JetBackup, if available) to download full backups regularly, in addition to the host's own backups.

## Encrypt and protect

- Encrypt backups that leave the server — restic and Borg do this automatically.
- Use separate credentials for backup storage, so an attacker who gets into the server can't delete your backups too.

## Test your restores

A backup you've never restored is a hope, not a plan. Every few months, restore a backup to a spare VPS and check that the site or app actually works. Time how long it takes — that's how long a real recovery will take.

## Quick checklist

- Automatic daily backups of databases and files
- At least one copy off the server
- Several versions kept, not just the latest
- Backups encrypted
- A restore tested in the last three months

If you'd like help planning backups for your VPS or dedicated server, [talk to our team](/kb/open-support-ticket.html).
