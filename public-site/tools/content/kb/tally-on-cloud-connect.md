---
title: How to connect to Tally on Cloud
description: Open Tally on Cloud from Windows, Mac or your phone with Remote Desktop, print from it, and move your company data.
category: VPS management
date: 2027-01-01
order: 28
cta: tally
---
Tally on Cloud runs Tally on a secure Crapplet server. You connect to it with **Remote Desktop**, so Tally looks and works exactly as it does on your own computer — from anywhere.

## Your login details

You'll find the **server address**, **username** and **password** on the service page in the client area (click **Show password**), and in the welcome email.

## Connect from Windows

1. Open **Remote Desktop Connection** (press `Win + R`, type `mstsc`, press Enter).
2. Enter the server address and click **Connect**.
3. Enter your username and password.
4. Open Tally from the desktop.

## Connect from Mac, Android or iPhone

Install **Windows App** (Microsoft Remote Desktop), add a PC with the server address, then connect with your username and password. See [connecting with RDP](/kb/connect-windows-vps-rdp.html) for step-by-step help.

## Printing

In Remote Desktop Connection, click **Show Options** → **Local Resources** and make sure **Printers** is ticked. Your own printer then appears in Tally's print dialog.

## Moving your existing company data

1. On your computer, find your Tally **Data** folder (in Tally: *Help → Settings → Data Configuration* shows the path).
2. Copy the company folder — for example `10000` — into a ZIP file.
3. Connect to the server with drives shared (**Show Options → Local Resources → More…**, tick your drive) and copy the ZIP across.
4. Unzip it into the Data folder on the server and open the company in Tally.

If you'd rather we do it, [open a ticket](/kb/open-support-ticket.html) and we'll help.

## Multiple users

Each user should have their own login so their sessions don't clash. Ask us to add users for your team.
