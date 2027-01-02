---
title: How to reset your VPS root or Administrator password
description: Forgot your VPS password? Set a new root or Administrator password from the Crapplet client area in about a minute.
category: VPS management
date: 2027-01-01
order: 23
---
If you've forgotten the password of your VPS, you can set a new one from the client area — no need to contact support.

## Reset the password

1. Sign in and open your VPS under **Services**.
2. Click **Reset password**.
3. Enter a new password, or use the generated one.
4. Confirm.

> **Important:** The server restarts to apply the new password, so save your work first. It's back in about a minute.

The new password is shown on the service page — click **Show password** to see it — and you can log in with SSH or RDP straight away.

## Choosing a password

- Use at least 12 characters with upper and lower case letters, numbers and a symbol.
- For **Windows** VPS, stick to these symbols: `! @ # $ % ^ & * _ - + =  ?` — some others cause problems with Remote Desktop and are not accepted.
- Don't reuse a password you use anywhere else.

## Changed the password inside the server?

If you changed the password from inside Windows or Linux, the client area can't know it, so **Show password** will display the old one. Use **Reset password** to set one the panel knows, or keep your own safely in a password manager.

## Still can't log in?

Check you're using the right username — `root` for Linux, `Administrator` for Windows. If it still fails, [open a ticket](/kb/open-support-ticket.html).
