# Self-hosting WorkDrive on your own server

This guide sets up WorkDrive on a computer your company owns. That computer stores every account, folder and
uploaded file, and nothing goes to an outside cloud. It covers the hardware, the install, reaching the server
from the office or from anywhere, nightly backups, updates and restores.

If you deploy with Coolify instead, follow [DEPLOY.md](DEPLOY.md). The image is the same and so is the advice on
backups below.

**What you need to know first**

- WorkDrive is one Docker container. It serves the app and its API on port **8080**.
- All company data lives in **one folder**, mounted into the container at `/app/data`:
  - `workdrive.db` (with `workdrive.db-wal` and `workdrive.db-shm`) is the database (SQLite): users, folders,
    sharing, settings and the activity log.
  - `files/` holds the uploaded files.
- **If that folder is lost, everything is lost.** The backup steps in this guide are not optional.

---

## 1. Hardware

| Part | Minimum (up to ~15 people) | Recommended (up to ~50 people) |
|---|---|---|
| CPU | 4 cores (Intel Core i3 / AMD Ryzen 3) | 6–8 cores (Core i5 / Ryzen 5) |
| RAM | 8 GB | 16 GB |
| System disk (OS, Docker) | 256 GB SSD | 500 GB NVMe SSD |
| Data disk (WorkDrive data) | 1 TB SSD | 2 × 2 TB SSDs, mirrored (RAID 1) |
| Backup disk | External USB drive at least as large as the data disk | Two external drives, swapped weekly, one kept off-site |
| Network | Wired gigabit Ethernet | Wired gigabit Ethernet |
| Power | — | UPS (battery backup), 600 VA or more |

Notes:

- **RAM does not store files.** It is working memory and is wiped at power-off. Files are kept on the data disk.
- Size the data disk from how much your team will upload. Leave room for 2–3 years of growth and never let it pass
  80% full.
- A business mini PC or small tower (refurbished is fine) is enough. You do not need a rack server.
- **RAID 1 is not a backup.** It survives one failed disk. It does not survive a deleted folder, ransomware, theft
  or fire. You still need step 6.
- Put the server somewhere cool and dry, on the UPS, with a wired network connection.

## 2. Operating system

Use **Ubuntu Server 24.04 LTS**. It is free, gets security updates until 2029 and runs Docker well.
(Windows with Docker Desktop works for a trial. It is a poor choice for production: it sleeps, restarts for updates
and starts Docker only after someone signs in.)

1. Install Ubuntu Server from a USB stick. During install:
   - create an admin user (for example `itadmin`) with a strong password;
   - tick **Install OpenSSH server** so you can manage it from another PC;
   - give the server a **fixed IP address** on your office network (or reserve one in your router).
2. Mount the data disk at `/srv/workdrive` so it is mounted on every boot. (In the installer's storage screen,
   choose the data disk and set its mount point to `/srv/workdrive`.)
3. After the first boot, sign in and update:

   ```bash
   sudo apt update && sudo apt full-upgrade -y
   sudo apt install -y unattended-upgrades git rsync
   sudo dpkg-reconfigure -plow unattended-upgrades   # answer Yes: security updates install automatically
   ```

4. Turn on the firewall and allow only SSH:

   ```bash
   sudo ufw allow OpenSSH
   sudo ufw enable
   ```

   (If you choose option A in step 4, you will also open port 8080 to the office network there.)

## 3. Install Docker and WorkDrive

1. **Install Docker** (the official script installs Docker Engine and Docker Compose):

   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER    # then sign out and back in
   docker version                   # check it works
   ```

2. **Get the code and create the data folder:**

   ```bash
   sudo mkdir -p /srv/workdrive/app /srv/workdrive/data
   sudo chown -R $USER /srv/workdrive/app
   sudo chown -R 1000:1000 /srv/workdrive/data     # the container runs as user 1000 ("node")
   git clone <your WorkDrive repository URL> /srv/workdrive/app
   cd /srv/workdrive/app
   ```

3. **Create `docker-compose.yml`** in `/srv/workdrive/app`. Which one depends on how people will reach WorkDrive
   (step 4). This is the version for **option B (Cloudflare Tunnel)**, the recommended one:

   ```yaml
   services:
     workdrive:
       build: .
       restart: unless-stopped
       environment:
         PUBLIC_URL: "https://drive.yourcompany.com"   # the address people open (links in emails)
         TRUST_PROXY: "1"       # behind the tunnel: real visitor addresses for sign-in limits and the activity log,
                                # and HTTPS-only cookies (believed only from proxy addresses: private networks, or
                                # TRUSTED_PROXIES). Without it every visitor shares the tunnel's address for limits.
         MAX_UPLOAD_MB: "1024"  # largest single file
       volumes:
         - /srv/workdrive/data:/app/data

     cloudflared:
       image: cloudflare/cloudflared:latest
       restart: unless-stopped
       command: tunnel run
       environment:
         TUNNEL_TOKEN: ${TUNNEL_TOKEN}
       depends_on:
         - workdrive
   ```

   For **option A (office network only)**, use just the `workdrive` service with these changes:

   ```yaml
   services:
     workdrive:
       build: .
       restart: unless-stopped
       environment:
         PUBLIC_URL: "http://workdrive.office.lan:8080"   # the address people open (links in emails)
         TRUST_PROXY: "0"       # nothing in front of WorkDrive
       ports:
         - "8080:8080"
       volumes:
         - /srv/workdrive/data:/app/data
   ```

4. **Build the image** (takes a few minutes the first time):

   ```bash
   docker compose build
   ```

   With the option B file, Compose warns that `TUNNEL_TOKEN` is not set. That is expected until step 4.

5. **Create the first admin before the site goes live.** (Opening the site with no accounts shows a setup screen
   that asks for the one-time setup token printed in `docker compose logs workdrive`; the command below is the
   simplest way.)

   ```bash
   docker compose run --rm workdrive node server/create-admin.js --email admin@yourcompany.com --name "Your Name"
   ```

   It asks for a password (8 characters or more). The same command resets an admin's password if every admin is
   ever locked out.

## 4. Make WorkDrive reachable

Pick one.

### Option A: office network only

Staff use WorkDrive only when connected to the office network (cable or office Wi-Fi). It is the simplest option
and nothing is exposed to the internet.

```bash
sudo ufw allow from 192.168.1.0/24 to any port 8080 proto tcp   # use your office network's range
docker compose up -d
```

Staff open `http://<server-ip>:8080`, for example `http://192.168.1.20:8080`.

Limits: no access from home or on mobile data, and traffic inside the office is not encrypted (plain HTTP). Any
device on the office network can see sign-in passwords on the wire, so keep guest Wi-Fi separate from the office
network.

### Option B: from anywhere, with Cloudflare Tunnel (recommended)

Staff use a normal address such as `https://drive.yourcompany.com` from the office, home or a phone. HTTPS is
automatic. No router ports are opened, and it works even when your internet provider does not give you a public
IP address (common on home and small-business lines).

You need a domain whose DNS is managed by Cloudflare (the free plan is enough).

1. In the Cloudflare dashboard: **Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared**. Name it
   `workdrive`.
2. Copy the **token** shown in the install command (the long string after `--token`). Save it on the server:

   ```bash
   cd /srv/workdrive/app
   echo "TUNNEL_TOKEN=<paste the token>" > .env
   chmod 600 .env
   ```

3. In the tunnel's **Public Hostname** tab, add:
   - Subdomain `drive`, domain `yourcompany.com`
   - Service type `HTTP`, URL `workdrive:8080`
4. Start both containers:

   ```bash
   docker compose up -d
   ```

5. Open `https://drive.yourcompany.com` and sign in with the admin from step 3.

Uploads are sent in 16 MB pieces, so Cloudflare's 100 MB request limit on the free plan does not limit file size.

### Option C: from anywhere, with your own public IP

If your internet line has a **static public IP**, you can put a reverse proxy such as Caddy in front of WorkDrive
instead. Caddy gets the HTTPS certificate itself. You forward ports 80 and 443 on the router to the server, point
your domain's A record at the public IP, and keep `TRUST_PROXY=1` (Caddy tells WorkDrive the visit was HTTPS). This exposes your office
connection directly, so prefer option B unless you have a reason not to.

## 5. Check it is working

```bash
docker compose ps                                  # workdrive should be "running (healthy)"
docker compose logs -f workdrive                   # Ctrl+C to stop following
docker compose exec workdrive wget -qO- http://127.0.0.1:8080/healthz   # prints "ok"
```

Then, in a browser:

1. Sign in as the admin.
2. Upload a file, then check it is on the data disk: `sudo ls /srv/workdrive/data/files`.
3. Add your staff in **Admin Console → Users → Add user**. With email set up (next section) each person gets a
   link to choose their password; without it, give each person their temporary password yourself.
4. Restart the server (`sudo reboot`) and check WorkDrive comes back on its own.

## Email (recommended)

WorkDrive can send email through any mail provider that offers SMTP (Microsoft 365, Google Workspace, Zoho Mail,
Amazon SES, Mailgun, Brevo, your ISP's relay…). With email set up:

- **Forgot password?** on the sign-in page emails a reset link (it works once, for one hour; using it signs the person
  out everywhere). Without email, the page tells people to ask an admin.
- A new account gets an email with a link to choose its password (seven days), instead of the admin handing out a
  temporary one (the temporary password still works too).
- People get emails when a file is shared with them, when they are @mentioned in a comment, when their approval is
  requested, and when their own request is approved or rejected. Owners hear a day before a share link expires.
  Each person can turn email off in **Settings → Notifications**.
- Admins get alert emails when a backup fails, disk space runs low or email keeps failing.

Set it in `docker-compose.yml` (or later in **Admin Console → Email**, which overrides these and has a **Send test
email** button):

```yaml
    environment:
      PUBLIC_URL: "https://drive.yourcompany.com"   # links in emails point here
      SMTP_HOST: "smtp.office365.com"               # your provider's SMTP server
      SMTP_PORT: "587"                              # 587 = STARTTLS, 465 = TLS from the start
      SMTP_USER: "workdrive@yourcompany.com"
      SMTP_PASS: "${SMTP_PASS}"                     # keep the password in a .env file next to docker-compose.yml
      SMTP_FROM: "WorkDrive <workdrive@yourcompany.com>"
      # SMTP_SECURE: "starttls"                     # optional: tls | starttls | none (default: TLS on 465, else STARTTLS)
```

Notes:

- The password is never sent over an unencrypted connection (except to a relay on the same machine). Use
  `SMTP_SECURE=none` only for a relay on a trusted network.
- Many providers need an "app password" or SMTP to be enabled for the mailbox. Use a mailbox made for WorkDrive.
- A password typed in the Admin Console is stored in the WorkDrive database (and so in its backups). If you'd rather
  not, set it with `SMTP_PASS` only.
- Messages wait in a queue in the database: if the mail server is down they are tried again (after 1, 5, 15 minutes,
  then hourly, for about a day). **Admin Console → Email** shows what is waiting and the last error.
- Set up SPF/DKIM for the sending domain at your provider, or emails may land in spam.

## 6. Backups (do this on day one)

Use the **3-2-1 rule**: 3 copies of the data, on 2 different devices, 1 of them away from the office.

- Copy 1: the data disk in the server.
- Copy 2: a nightly copy to an external USB drive plugged into the server.
- Copy 3: off-site, either a second USB drive swapped weekly and taken home or to another branch, or a cloud bucket
  (for example Backblaze B2 or Wasabi, using `rclone`).

### Nightly backups (built in)

WorkDrive backs itself up every night at 2:00, without stopping: the copying runs in the background, so people
keep working while it runs. Each night is a complete, browsable snapshot: a consistent copy of the database plus
exactly the stored files that copy lists, each checked against its recorded checksum (a file someone replaces or
deletes during the backup is kept aside until the backup has copied it). Files that didn't change are hard-linked
to the previous night's copy, so they take no extra space. The last 14 nights are kept. **Admin Console → Backups**
shows the last run and its progress, warns if backups are on the same disk as the data, and has a **Back up now**
button. A failed backup emails the admins (with email set up).

**Put the backups on a different disk from the data** (`BACKUP_DIR`). The default, inside the data folder, protects
against mistakes and bad updates, not against losing the disk; the server warns about it at start and in the Admin
Console.

Point the backups at the external drive:

1. Mount the external backup drive at `/mnt/backup` (add it to `/etc/fstab` so it mounts on boot), then
   `sudo mkdir -p /mnt/backup/workdrive && sudo chown 1000:1000 /mnt/backup/workdrive`.
2. In `docker-compose.yml`, add to the `workdrive` service:

   ```yaml
       environment:
         - BACKUP_DIR=/app/backups      # BACKUP_HOUR=2 and BACKUP_KEEP=14 are the defaults
       volumes:
         - /mnt/backup/workdrive:/app/backups
   ```

3. `docker compose up -d`, then press **Back up now** in Admin Console → Backups and check the result:
   `ls /mnt/backup/workdrive`.
4. Optional: a second copy after every run, for example to a network share mounted at `/mnt/nas`: mount it into the
   container (`- /mnt/nas/workdrive:/app/backup-copy`) and set `BACKUP_COPY_DIR=/app/backup-copy`. It keeps the same
   number of nights, with unchanged files hard-linked there too.
5. Look at Admin Console → Backups every week. A backup nobody checks is a backup that stopped working months ago.

### Off-site copy

With a cloud bucket, install `rclone`, run `rclone config` once to add the bucket (for example as `offsite`), then
add a cron line (`sudo crontab -e`) that runs after the nightly backup:

```bash
30 3 * * * rclone sync "$(ls -d /mnt/backup/workdrive/20*_* | tail -1)" offsite:workdrive-backup/latest >> /var/log/workdrive-offsite.log 2>&1
```

This sends only the newest night (the bucket doesn't understand the hard links, so sending every night would store
each file 14 times). Turn on the bucket's **versioning** or **object lock**: that keeps older nights off-site, and so a ransomware attack on the server can't also wipe the
off-site copy.

### Restore

Practise this once before you need it, ideally on a spare PC.

```bash
cd /srv/workdrive/app
docker compose run --rm workdrive node server/restore-backup.js                    # list the backups
docker compose stop workdrive
docker compose run --rm workdrive node server/restore-backup.js --restore latest  # or a name from the list
docker compose start workdrive
```

The restore first checks the backup (database integrity, every file present), and moves the current data aside to
`/srv/workdrive/data/before-restore-<time>/` instead of deleting it. Delete that folder once you are happy.

To move WorkDrive to a new server, do steps 2–3 on the new machine, copy a backup into its `/srv/workdrive/data`,
then start it.

## Monitoring

- **Admin Console → Monitoring** shows free disk space, the last backup, the email queue, the server's version and
  how long it has been running, and lists any problem. Admins also get an **alert email** (at most every 6 hours
  for the same problem) when a backup fails, no backup succeeded for 36 hours, free space drops below
  `ALERT_DISK_FREE_MB` (default 2048 MB), or email keeps failing.
- `GET /healthz` answers `ok` (200) while the database works and the disk isn't full, `503` otherwise. Docker uses it
  (`docker compose ps` shows "healthy"); point an uptime checker (UptimeRobot, Uptime Kuma…) at
  `https://drive.yourcompany.com/healthz` too.
- `GET /api/health` returns the same details as the Monitoring tab when an admin is signed in.
- **Prometheus:** set `METRICS_TOKEN` to a long random value and scrape `GET /metrics` with the header
  `Authorization: Bearer <token>`. Without `METRICS_TOKEN`, `/metrics` doesn't exist. Metrics include
  `workdrive_up`, `workdrive_uptime_seconds`, `workdrive_disk_free_bytes`, `workdrive_backup_last_ok`,
  `workdrive_backup_last_success_timestamp_seconds`, `workdrive_mail_queue_pending`, `workdrive_mail_failed_24h`.

## 7. Updating WorkDrive

```bash
# always back up first: Admin Console → Backups → Back up now
cd /srv/workdrive/app
git pull
docker compose up -d --build
docker compose ps                          # wait for "healthy"
```

The data folder is untouched by updates. People get the new version on their next visit. An open, installed app
shows "Update available — Reload".

## 8. Routine checklist

| When | What |
|---|---|
| Weekly | Look at Admin Console → Monitoring (backups, disk space, email). Swap the off-site USB drive. |
| Monthly | Restore one file from a backup to prove backups work. Apply WorkDrive updates. Review users in the Admin Console and remove people who have left. |
| Every 6 months | Do a full test restore on a spare PC. Check the UPS battery. Check disk health (`sudo smartctl -a /dev/sdX`, from the `smartmontools` package). |
| When a disk reaches 80% | Plan a bigger disk before it fills. |

## 9. Troubleshooting

| Problem | What to check |
|---|---|
| "Can't reach WorkDrive" in the browser | `docker compose ps`; `docker compose logs workdrive`. With option B, also `docker compose logs cloudflared` and the tunnel status in the Cloudflare dashboard. |
| Sign-in does nothing or keeps returning to the sign-in page | Cookies are marked Secure automatically when the request came over HTTPS. If you forced `COOKIE_SECURE=1`, the site must be opened over HTTPS; with option A (plain HTTP) remove it. |
| Every visitor in the activity log shows the same address, or one person's wrong passwords lock out the whole office | `TRUST_PROXY` must be `1` behind Cloudflare or Caddy (otherwise everyone shares the proxy's address for sign-in limits), and `0` without a proxy. If the proxy isn't on the same machine or a private network, list its address in `TRUSTED_PROXIES`. Never use `1` when the port is reachable without the proxy. The server warns at start when `PUBLIC_URL` is https but `TRUST_PROXY` isn't set. |
| Emails don't arrive | Admin Console → Email → **Send test email** shows the mail server's answer. Check the queue's last error there, the provider's SMTP settings (port 587 or 465), an app password, and SPF/DKIM for your domain. |
| "Forgot password" says to ask an admin | Email isn't set up, or `PUBLIC_URL` (the WorkDrive address in Admin Console → Email) is missing. |
| Container keeps restarting with a permission error | The data folder must belong to user 1000: `sudo chown -R 1000:1000 /srv/workdrive/data`. |
| Every admin is locked out | Run the `create-admin.js` command from step 3 with the admin's email. It resets the password. |
| Disk full | Uploads fail first. Free space or move to a bigger disk (copy the data folder, stopped, then point the volume at it). |
