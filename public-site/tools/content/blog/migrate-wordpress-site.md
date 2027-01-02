---
title: How to move a WordPress site to a new host without downtime
description: A safe, step-by-step way to migrate a WordPress website to new hosting — backup, copy, test before switching DNS, and fix common problems afterwards.
category: Domains & websites
date: 2027-01-01
cta: wordpress
---
Moving a WordPress site sounds scary, but with the right order of steps your visitors won't notice a thing. The key idea: **set up and test the site on the new host first, and only then switch your domain over.**

> **Tip:** With our WordPress hosting, migration is free and handled by our team. If you'd rather not do it yourself, just [open a ticket](/kb/open-support-ticket.html) after ordering.

## 1. Take a full backup

Before touching anything, back up the old site — both the **files** (especially `wp-content`) and the **database**. Download the backup to your computer. This is your safety net.

## 2. Choose a method

**Option A — a migration plugin (easiest).** Plugins such as *All-in-One WP Migration*, *Duplicator* or *Migrate Guru* package your site and unpack it on the new host. Check the plugin's size limits for large sites.

**Option B — manual.** Copy the files over FTP/SFTP or cPanel File Manager, export the database from phpMyAdmin (or `mysqldump`), import it on the new host, and update `wp-config.php` with the new database name, user and password.

## 3. Set up the new host

1. In the new cPanel, create a **database and user** (MySQL Database Wizard) — not needed if your plugin creates it.
2. Install a fresh WordPress if your plugin requires one.
3. Import your site with the plugin, or upload files and import the database.

## 4. Test before switching DNS

Your domain still points to the old host, so preview the new copy by editing the **hosts file** on your own computer:

```text
203.0.113.10   example.com www.example.com
```

(Use the new server's IP. The file is `C:\Windows\System32\drivers\etc\hosts` on Windows, `/etc/hosts` on Mac/Linux.)

Now browse your site — only your computer sees the new host. Check pages, images, forms, logins, the checkout, and the admin area. Remove the line when you're done.

## 5. Lower the TTL and switch

A day before, lower the TTL of your domain's DNS records (for example to 300 seconds) so the change spreads faster. Then [point your domain to the new hosting](/kb/point-domain-nameservers.html).

> **Warning:** Don't make changes on the old site after you've copied it (new posts, orders, comments) — they won't be on the new host. For shops, pick a quiet time or briefly pause orders.

## 6. After the switch

- **Turn on SSL** on the new host (cPanel → SSL/TLS Status → Run AutoSSL) once DNS has updated.
- **Re-save permalinks** (Settings → Permalinks → Save) to fix any 404s.
- **Check email** — if your mail was hosted on the old server, recreate the accounts and update MX records.
- **Clear caches** — plugin cache, CDN and browser.
- Keep the old hosting for a week before cancelling, just in case.

## Common problems

| Problem | Fix |
|---|---|
| "Error establishing a database connection" | Check DB name, user, password and host in `wp-config.php`. |
| Images missing or pointing to old URLs | Use a search-replace tool (e.g. *Better Search Replace*) for old URLs. |
| Mixed content warnings after SSL | Replace `http://` with `https://` in the database. |
| White screen | Rename the `plugins` folder to find a faulty plugin; check PHP version. |
