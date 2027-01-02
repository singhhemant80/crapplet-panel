---
title: How to create a professional email address in cPanel
description: Create an email address like you@yourdomain.com on your Crapplet web hosting, read it in webmail, and set it up on your phone or Outlook.
category: Web hosting & domains
date: 2027-01-01
order: 33
cta: shared
---
Your web hosting includes email on your own domain, such as `sales@yourbusiness.in`.

## Create the address

1. [Log in to cPanel](/kb/login-cpanel.html) from the client area.
2. Open **Email Accounts** and click **+ Create**.
3. Enter the part before the @ (for example `sales`), choose the domain, and set a strong password.
4. Choose a storage limit or leave it as is, then click **Create**.

## Read email in the browser

From the client area, click **Webmail** on your hosting service, or go to `yourdomain.com/webmail` and log in with the full email address and its password.

## Set it up on your phone or Outlook

In cPanel → **Email Accounts**, click **Connect Devices** next to the address. It shows the exact settings for your account. They look like this:

| Setting | Value |
|---|---|
| Username | your full email address |
| Incoming (IMAP) | `mail.yourdomain.com`, port **993**, SSL |
| Outgoing (SMTP) | `mail.yourdomain.com`, port **465**, SSL |
| Authentication | required, same username and password |

Choose **IMAP** (not POP3) so your mail stays in sync across your phone, laptop and webmail.

## Emails going to spam?

Make sure your domain uses our nameservers, or that the SPF, DKIM and MX records from cPanel (**Email Deliverability**) are added at your DNS provider. cPanel shows a warning next to any record that's missing.
