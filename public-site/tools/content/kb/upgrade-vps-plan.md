---
title: How to upgrade your VPS plan
description: Move your VPS to a bigger plan with more CPU, RAM and storage — you only pay the difference for the rest of the billing period.
category: VPS management
date: 2027-01-01
order: 27
---
If your VPS is running out of memory, CPU or disk, you can move it to a bigger plan without reinstalling. Your data and IP address stay the same.

## Upgrade

1. Sign in and open your VPS under **Services**.
2. Click **Upgrade plan**.
3. Pick the new plan. You only pay the difference for the days left in your current billing period, and the page shows the amount before you confirm.
4. Pay the upgrade invoice.

Once it's paid, the new resources are applied. The VPS restarts to pick up the extra CPU and RAM, so plan the upgrade for a quiet time.

## Extra disk space

When disk is increased, the new space may need to be added to your partition:

- **Windows:** open *Disk Management*, right-click the C: drive and choose **Extend Volume**.
- **Linux:** check with `df -h`. If it still shows the old size after a reboot, [open a ticket](/kb/open-support-ticket.html) and we'll help you grow the partition.

## Not sure what you need?

Read [how much CPU and RAM your VPS needs](/blog/how-much-ram-cpu-vps.html), or ask us — tell us what you're running and we'll suggest a plan.

## Downgrading

Downgrades usually need a smaller disk, which can't be done in place. [Open a ticket](/kb/open-support-ticket.html) and we'll advise the safest way.
