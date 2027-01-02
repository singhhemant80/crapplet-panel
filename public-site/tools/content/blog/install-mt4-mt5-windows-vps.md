---
title: How to install MT4 or MT5 on a Windows VPS (step by step)
description: Connect to your Windows VPS, install MetaTrader 4 or 5 from your broker, log in, attach your EA and make it start automatically after a restart.
category: Trading
date: 2027-01-01
cta: forex
---
This guide walks you through setting up MetaTrader on a Windows VPS so your expert advisors run 24/7. It works for MT4 and MT5, and takes about ten minutes.

## 1. Connect to your VPS

Open **Remote Desktop Connection** on Windows (or *Windows App* on Mac/phone), enter your VPS IP, and log in as `Administrator` with the password from your client area. Full instructions: [connect to a Windows VPS with RDP](/kb/connect-windows-vps-rdp.html).

## 2. Download MetaTrader from your broker

Inside the VPS, open the browser and go to **your broker's website**. Download their MT4 or MT5 installer — the broker's own version comes pre-configured with their trade servers.

> **Tip:** Copy the installer from your own PC instead if you like: in Remote Desktop, files you copy on your computer can be pasted into the VPS.

## 3. Install

Run the installer and click through the defaults. To run several accounts, install MetaTrader again into a **different folder** for each (click *Settings* in the installer and change the folder name), for example `MT5 - Account 1` and `MT5 - Account 2`.

## 4. Log in to your trading account

Open the terminal, go to **File → Login to Trade Account**, enter your account number, password and the right server, and tick **Save password** so it reconnects on its own. Check the connection status in the bottom-right corner.

## 5. Add your expert advisor

1. In MetaTrader, go to **File → Open Data Folder**.
2. Copy your EA file (`.ex4` for MT4, `.ex5` for MT5) into `MQL4\Experts` or `MQL5\Experts`.
3. Restart the terminal, or right-click **Expert Advisors** in the Navigator and choose **Refresh**.
4. Drag the EA onto the chart and set its inputs.
5. Turn on **Algo Trading** (MT5) / **AutoTrading** (MT4) in the toolbar. A smiling or blue EA icon on the chart means it's running.

## 6. Start MetaTrader automatically after a restart

Windows updates or a reboot will close your terminal, so make it start by itself:

1. Press `Win + R`, type `shell:startup` and press Enter.
2. Right-click the MetaTrader shortcut on the desktop → **Copy**, then paste it into the Startup folder.

For Windows to log in automatically after a reboot (so the Startup folder runs), use the **Sysinternals Autologon** tool from Microsoft. Only do this on a VPS used just for trading.

## 7. Keep it lean

- Close charts you don't need — each uses memory.
- In **Tools → Options → Charts**, lower *Max bars in chart* (for example to 5,000–10,000).
- Turn off news and sounds you don't use.
- Keep an eye on memory in Task Manager; if it stays above 85%, consider [upgrading the plan](/kb/upgrade-vps-plan.html).

## Disconnecting the right way

When you're done, **close the Remote Desktop window** (the X at the top) rather than signing out. Closing leaves your session and terminals running; *Sign out* closes everything, including your EAs.

## Need help?

If the terminal won't connect or an EA won't start, [open a ticket](/kb/open-support-ticket.html) — include a screenshot of the Journal and Experts tabs.
