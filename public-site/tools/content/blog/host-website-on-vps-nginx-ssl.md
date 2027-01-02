---
title: How to host a website on a VPS with Nginx and free SSL
description: Step-by-step — point your domain, install Nginx, upload your site and add a free Let's Encrypt SSL certificate on an Ubuntu VPS.
category: Server guides
date: 2027-01-01
cta: linux
---
This guide takes you from an empty Ubuntu VPS to a live website on your own domain with **https**. It assumes you've done the basics in [10 things to do after buying a Linux VPS](/blog/secure-new-linux-vps.html) and are logged in as a user with `sudo`.

## 1. Point your domain to the VPS

At your DNS provider (or under **Domains** in the Crapplet client area if the domain is with us), create two records:

| Type | Name | Value |
|---|---|---|
| A | `@` | your VPS IP |
| A | `www` | your VPS IP |

See [managing DNS records](/kb/manage-dns-records.html) for help. DNS can take a little while to update; check with `nslookup example.com` until it returns your IP.

## 2. Install Nginx

```bash
sudo apt update
sudo apt -y install nginx
sudo ufw allow 'Nginx Full'
```

Open `http://your.vps.ip` in a browser — you should see the *Welcome to nginx* page.

## 3. Create a folder for your site

```bash
sudo mkdir -p /var/www/example.com
sudo chown -R $USER:$USER /var/www/example.com
echo '<h1>It works!</h1>' > /var/www/example.com/index.html
```

Replace `example.com` with your domain everywhere in this guide.

## 4. Add an Nginx server block

Create `/etc/nginx/sites-available/example.com`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name example.com www.example.com;

    root /var/www/example.com;
    index index.html index.php;

    location / {
        try_files $uri $uri/ =404;
    }
}
```

Enable it and reload:

```bash
sudo ln -s /etc/nginx/sites-available/example.com /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

Visit `http://example.com` — you should see *It works!*

## 5. Add free SSL with Let's Encrypt

```bash
sudo apt -y install certbot python3-certbot-nginx
sudo certbot --nginx -d example.com -d www.example.com
```

Certbot asks for an email address, gets the certificate and updates your Nginx config to redirect http to https. Certificates renew automatically; you can test renewal with:

```bash
sudo certbot renew --dry-run
```

## 6. Upload your website

Copy your files into `/var/www/example.com`. The easiest tools:

- **SFTP** with FileZilla or WinSCP — host `your.vps.ip`, port 22, your SSH user.
- **rsync** from your computer: `rsync -avz ./site/ deploy@your.vps.ip:/var/www/example.com/`
- **git** — clone your repository straight into the folder.

## Running PHP or WordPress?

Install PHP-FPM and MariaDB:

```bash
sudo apt -y install php-fpm php-mysql php-xml php-curl php-gd php-mbstring php-zip mariadb-server
```

Then add a PHP block inside your `server { }` (check the PHP version in `/run/php/`):

```nginx
location ~ \.php$ {
    include snippets/fastcgi-php.conf;
    fastcgi_pass unix:/run/php/php8.3-fpm.sock;
}
```

Reload Nginx, create a database with `sudo mysql`, and install WordPress as usual.

## Prefer not to manage a server?

If this feels like more than you want to look after, [WordPress hosting](/wordpress-hosting.html) or [cPanel web hosting](/shared-hosting.html) gives you all of this — SSL, email, backups — with no command line.
