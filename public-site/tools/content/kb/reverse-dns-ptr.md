---
title: How to set reverse DNS (PTR) for your VPS IP
description: Set a reverse DNS (PTR) record for your VPS IP address from the client area — important if you send email from your server.
category: VPS management
date: 2027-01-01
order: 26
---
Reverse DNS maps your IP address back to a hostname (for example `203.0.113.10` → `mail.example.com`). Mail servers such as Gmail check it, so if you send email from your VPS, a correct PTR record helps your mail reach the inbox.

## Before you start

Create an **A record** for the hostname pointing to your VPS IP at whoever hosts your domain's DNS. For example:

```text
mail.example.com.   A   203.0.113.10
```

The PTR must match an A record that points back to the same IP, otherwise it's rejected.

## Set the PTR

1. Sign in and open your VPS under **Services**.
2. Find **Reverse DNS**.
3. Enter the hostname, for example `mail.example.com`.
4. Save.

The change usually shows up within a few minutes to an hour. You can check it from any computer:

```bash
nslookup 203.0.113.10
```

## Tips for sending email

A PTR record is one piece of the puzzle. For good delivery also set up **SPF**, **DKIM** and **DMARC** records for your domain, and make sure the server's hostname matches the PTR.

> **Note:** Sending bulk or unsolicited email breaks our [terms of service](/terms-and-conditions.html) and gets the IP blocklisted. Use a proper email service for newsletters.
