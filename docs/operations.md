# Operations: deploy, back up, restore

One small VPS runs everything with Docker Compose: Caddy (HTTPS and the web
app), the API, and PostgreSQL. Nightly backups go off-site, encrypted.

> **Not yet run on a real server.** The Compose file validates, each image's
> build steps were run outside Docker, and the backup/restore scripts passed a
> drill against a local database. A first real deployment is the remaining
> step of milestone 1.0; expect to adjust this guide during it.

## 1. Server

* **VPS:** 2 vCPU, 4 GB RAM, 40 GB disk or more (about $5–7/month: for example
  Hetzner CX22, a DigitalOcean or Vultr basic droplet). Ubuntu 24.04 LTS.
* **DNS:** an `A` record (and `AAAA` if the VPS has IPv6) for your chosen
  name, e.g. `library.example.org`, pointing at the server.
* **Access:** SSH keys only. Create a non-root user with sudo, then disable
  password and root login in `/etc/ssh/sshd_config`.
* **Firewall:** allow 22, 80 and 443 only.

  ```bash
  sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp && sudo ufw enable
  ```

* **Updates:** turn on unattended security upgrades.

  ```bash
  sudo apt-get install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades
  ```

* **Docker:** install Docker Engine and the Compose plugin from Docker's own
  apt repository (docs.docker.com/engine/install/ubuntu).

## 2. First start

```bash
git clone https://github.com/stormcloakjefre/biblehistory.git && cd biblehistory
```

```bash
cp deploy/.env.example deploy/.env && chmod 600 deploy/.env
```

Edit `deploy/.env`: set `DOMAIN`, and two long random passwords
(`openssl rand -base64 32 | tr -d '/+='`). Keep a copy of `deploy/.env` in
your password manager: a restore needs it.

```bash
docker compose -f deploy/compose.yaml up -d --build
```

On the first start Postgres creates the database and the `rlw_app` role, the
`migrate` service applies `db/migrations` and exits, then the API starts.
Caddy fetches a TLS certificate for `DOMAIN` (ports 80 and 443 must be
reachable).

Create your account. You are asked for the password twice; it must be at
least 12 characters.

```bash
docker compose -f deploy/compose.yaml exec api node dist/admin.js create-owner --email you@example.org --name "Your Name"
```

Change a password later with `set-password --email ...`. It also signs out
every device.

Each account may upload up to 2 GB of its own books and papers (its shelf).
Change that with `set-quota --email ... --gb 5`. Uploaded originals live in the
`library_files` volume with every other original, so the backup (§4) copies
them; deleting an upload keeps its file there, as files are shared by content.

## 3. Updating

```bash
git pull && docker compose -f deploy/compose.yaml up -d --build
```

Migrations run before the new API starts. If one fails, the old containers
keep serving and `docker compose -f deploy/compose.yaml logs migrate` shows
why. Take a backup before any update that adds a migration.

## 4. Backups

`scripts/backup.sh` dumps the database, checks that the dump is readable,
copies it off-site with rclone, and keeps:

* daily copies for 30 days,
* a monthly copy (the 1st of each month) for a year,
* the last 7 dumps on the server itself, in `/var/backups/rlw`.

### Set up the off-site copy

1. Create a bucket at Backblaze B2 or Cloudflare R2 (both cost cents a month
   at this size), and an application key limited to that bucket.
2. Install rclone, then run `rclone config` to add:
   * a remote for the bucket (e.g. `b2`), and
   * a **crypt** remote on top of it (e.g. `b2crypt`, pointing at
     `b2:your-bucket/library`). The dumps contain your notes and writing, so
     they are encrypted before they leave the server.

   Save both crypt passwords in your password manager. Without them, the
   backups cannot be read.
3. Set `BACKUP_REMOTE=b2crypt:` in `deploy/.env`.
4. Test it:

   ```bash
   sudo scripts/backup.sh
   ```

5. Schedule it nightly at 03:17 (`sudo crontab -e`):

   ```
   17 3 * * * cd /home/you/biblehistory && scripts/backup.sh >> /var/log/rlw-backup.log 2>&1
   ```

The same script copies the library's stored files (imported originals and
terms snapshots, later your uploads) to `files/` on the remote. They never
change once stored, so only new files are sent, and nothing is deleted
off-site.

### Restore

```bash
docker compose -f deploy/compose.yaml stop api
```

```bash
scripts/restore.sh b2crypt:daily/rlw-2026-01-01T0317Z.dump
```

```bash
docker compose -f deploy/compose.yaml start api
```

`restore.sh` takes a local file or an rclone path, asks you to type
`restore`, and replaces the database contents in a single transaction.

### Restore drill

A backup is only proven by restoring it. `scripts/restore-check.sh` does this
automatically: it fetches the newest dump from the remote, restores it into a
throwaway Postgres container beside the running stack (the live database is
not touched), checks that accounts, editions, passages and writing came back,
that the dump is under two days old, and that a sample of library files is on
the remote. Run it once by hand, then monthly (`sudo crontab -e`):

```
41 4 2 * * cd /home/you/biblehistory && scripts/restore-check.sh >> /var/log/rlw-restore-check.log 2>&1
```

To be told when it fails, set `ALERT_URL` in `deploy/.env` to an
[ntfy.sh](https://ntfy.sh) topic (`https://ntfy.sh/<a-long-random-name>`, and
subscribe to it in the ntfy app) or any webhook that takes a plain-text POST.

Every few months, also do a full drill by hand: on your laptop or a throwaway
VPS, bring up the stack with the same `deploy/.env`, restore last night's
dump, sign in, and check that recent notes are there. Write the date here.

| Date | Dump restored | Result |
|---|---|---|
| | | |

## 5. Monitoring

* **Uptime:** a free external monitor (e.g. UptimeRobot, Better Stack) on
  `https://DOMAIN/api/health`. It returns 200 when the API can reach the
  database and 503 when it cannot. Docker checks the same endpoint every 30
  seconds; `docker compose -f deploy/compose.yaml ps` shows the API as
  `unhealthy` when it fails.
* **Errors on devices:** the app reports unexpected errors (sync failures,
  crashes) to the server: the message, where it happened and the build, never
  your text. Read the last week's:

  ```bash
  docker compose -f deploy/compose.yaml exec api node dist/admin.js errors --days 7
  ```

  A sync error that repeats is worth a look before it costs writing. Reports
  are kept 90 days.
* **Backup restores:** the monthly restore check (section 4) alerts
  `ALERT_URL` when the newest backup does not restore.
* **Backups:** check `/var/log/rlw-backup.log` now and then, or add a
  heartbeat monitor (e.g. healthchecks.io) by appending
  `&& curl -fsS https://hc-ping.com/<your-id>` to the cron line.
* **Logs:**

  ```bash
  docker compose -f deploy/compose.yaml logs --since 1h api
  ```

* **Disk:** Postgres and backups grow slowly. Check `df -h` monthly.

## 6. Moving to another server

Bring up the stack on the new server (section 2, without `create-owner`),
restore the latest dump (section 4), point DNS at the new server, and shut
down the old one once the new one serves the library.

## 7. Importing texts

The library starts empty. The importer downloads each source, keeps the
original file and a snapshot of its terms, and loads the text. List the
sources:

```bash
docker compose -f deploy/compose.yaml run --rm importer
```

Import all of them (a quarter of an hour or so; create your owner account
first, because the CCEL volumes are kept private to it):

```bash
docker compose -f deploy/compose.yaml run --rm --build importer all
```

The list of sources is built into the importer image, so `--build` matters after a `git pull`: without it the importer runs with the old list and finds nothing new.

After an update that adds books, import just those. `new` skips every source
already in the library without downloading it again, so it takes minutes
rather than the better part of an hour:

```bash
docker compose -f deploy/compose.yaml run --rm --build importer new
```

Running it again is safe: unchanged sources are skipped. (`all` still downloads each one to check it; run it now and then to pick up corrections at the sources.) If a source has
changed since it was imported, the importer refuses and leaves the existing
text alone. Re-importing changed text needs the re-anchoring step (architecture
§4.4), so that no highlight or citation points at moved text.

| Key | Edition | Rights |
|---|---|---|
| `eng-kjv` | King James Version (1769) | Public domain (outside the UK) |
| `eng-web` | World English Bible | Public domain; the name is a trademark, so the text is locked |
| `eng-bsb` | Berean Standard Bible | Public domain |
| `eng-brenton` | Brenton Septuagint (1851) | Public domain; Septuagint numbering |
| `grc-rp2018` | Robinson-Pierpont Byzantine Textform 2018 | Public domain |
| `grc-sblgnt` | SBL Greek New Testament | CC BY 4.0, credited on every page that shows it |
| `hbo-mt` | Hebrew Old Testament, Masoretic Text (eBible) | Public domain |
| `spa-rv1909` | Santa Biblia, Reina-Valera 1909 (Spanish) | Public domain (eBible.org). The 1909 text numbers a few verses differently, so 18 English verse numbers have no Spanish verse |
| `jpn-freedom` | フリーダム・バイブル, Japanese Freedom Bible | Public domain (eBible.org). Postgres has no Japanese word splitter, so search by words is weak; search by meaning works |
| `anf-01` … `anf-09`, `npnf1-01` … `npnf1-14`, `npnf2-01` … `npnf2-14` | Ante-Nicene, Nicene and Post-Nicene Fathers (CCEL): the whole Schaff set except the ANF 10 index. ANF 1 has the Apostolic Fathers, ANF 7 the Didache, NPNF² 1 Eusebius's *Church History* | CCEL terms (personal, educational, non-profit); private to the owner |
| `schaff-creeds1` … `schaff-creeds3` | Schaff, *The Creeds of Christendom* (1877): the history of creeds; the Greek and Latin creeds (Apostles', Nicene, Chalcedonian, Athanasian) with translations; the Protestant confessions (Augsburg, Heidelberg, Belgic, Thirty-Nine Articles, Dort, Westminster), CCEL | Public domain text, CCEL terms for the files; private to the owner |
| `schaff-hcc1` … `schaff-hcc3` | Schaff, *History of the Christian Church*, vols. 1–3 (to A.D. 600), CCEL | Public domain text, CCEL terms for the files; private to the owner |
| `henry-mhc1` … `henry-mhc6`, `wesley-notes`, `wesley-sermons`, `spurgeon-morneve`, `spurgeon-grace`, `bunyan-pilgrim`, `bunyan-grace`, `edwards-affections`, `owen-mort`, `owen-pneum`, `ryle-holiness`, `ryle-matthew`, `torrey-pray`, `torrey-work-holy-spirit`, `murray-prayer`, `murray-surrender`, `murray-true-vine`, `murray-waiting`, `meyer-guidance` | Protestant and devotional classics (CCEL), all first published before 1931 | Public domain text, CCEL terms for the files; private to the owner |
| `pg-…` (46 books: `pg-bunyan-pilgrim`, `pg-moody-way-to-god`, `pg-muller-narrative-1` … `-4`, `pg-taylor-retrospect`, `pg-murray-humility`, `pg-spurgeon-treasury-1`, `-2`, …; `importer` with no arguments lists them all) | Protestant and devotional classics from Project Gutenberg | Public domain: published before 1931 and every credited author or editor died before 1956. Shared with every account; the Project Gutenberg licence is kept as the terms snapshot |
| `pg-josephus-antiquities`, `-wars`, `-apion`, `-life`, `pg-gwatkin-arian`, `pg-newman-development` | Josephus (Whiston translation), Gwatkin's *The Arian Controversy*, Newman's *Development of Christian Doctrine* (Project Gutenberg) | Public domain; shared with every account |
| `pg-didache`, `pg-apostolic-fathers`, `pg-clement-alex-1`, `-2`, `pg-origen-1`, `-2`, `pg-hippolytus-1`, `-2`, `pg-augustine-confessions`, `pg-augustine-city-1`, `-2`, `pg-chrysostom-leaves`, `pg-boethius-consolation`, `pg-beaven-irenaeus`, `pg-forbes-athanasius` | Early church writings from Project Gutenberg: the Didache (Greek and English, 1884), the Ante-Nicene Christian Library volumes of the Apostolic Fathers, Clement of Alexandria and Origen, Hippolytus, Augustine, Chrysostom, Boethius, and two studies | Public domain: translated before 1931 by translators who died before 1956. Shared with every account |
| `ia-gwatkin-early-church-1`, `-2`, `ia-ramsay-church-roman-empire` | Early church history scanned by the Internet Archive: Gwatkin, *Early Church History to A.D. 313* (1909/1912, 2 vols); Ramsay, *The Church in the Roman Empire before A.D. 170* (1893) | Public domain (authors died 1916 and 1939). Text from the scans' text recognition; shared with every account |
| `ia-wigglesworth-faith`, `ia-simpson-healing`, `ia-mcpherson-this-is-that` | Early Pentecostal and healing books scanned by the Internet Archive: Wigglesworth, *Ever-Increasing Faith* (1924); Simpson, *The Gospel of Healing* (1915); McPherson, *This Is That* (1919) | Public domain: published before 1931, authors died before 1956. Text comes from the scan's text recognition, so expect the odd misread word; shared with every account |

`all` also refreshes the list of **sources elsewhere**: authors and works the
library links to but does not hold (in copyright, or not yet verified). Refresh
just that list with `importer links`. Nothing but metadata and a link is
stored for them.

`all` also loads two **study datasets**, which can be loaded on their own:

* `importer crossrefs` loads OpenBible.info's cross-references (about 340,000,
  CC BY), shown as *Related passages* in the Passage Guide. Check the licence
  on openbible.info/labs/cross-references before the first import.
* `importer lexicon` loads Strong's Hebrew and Greek dictionaries (Open
  Scriptures, CC BY-SA) for word study.
* `importer versification` loads SIL's versification mappings (MIT licence):
  how the Hebrew Bible and the Septuagint number verses compared with English
  Bibles (Septuagint Psalm 22 is Psalm 23; Hebrew psalm titles are verse 1;
  Malachi 4 is Malachi 3:19–24). The Passage Guide, parallel editions, Ask
  and cross-references then line these Bibles up verse by verse. Without it,
  only whole Septuagint psalms and a few chapters are matched.

Readers can download the cross-references and lexicons together as **study
helps** (Offline reading → Study helps), so the Passage Guide and word study
work offline too. A device offers an update when either is re-imported.

Word study also needs Bibles with Strong's numbers kept. A KJV imported before
word study was added gets them by running `importer eng-kjv` again: the
source is unchanged, so only its formatting is updated ("formatting updated in
N passages") and the text, with every highlight and citation on it, stays as
it is. After an update that adds these features:

```bash
git pull && docker compose -f deploy/compose.yaml up -d --build   # runs the new migrations
docker compose -f deploy/compose.yaml run --rm importer crossrefs lexicon versification eng-kjv
```

Each book stands on a shelf (Scripture, Ante-Nicene Fathers, Church History,
Devotional and Sermons …), and the volumes of a multi-volume work stack
together. Both are set in `packages/importers/src/shelves.ts`. Every import
run (`new` included) writes the catalogue's titles, shelves, series and
authors onto the books already imported, so a change there shows without
importing anything again.

Where a source has a cover picture (a Gutenberg book that carries a scan of
its cover, or an Internet Archive scan), the importer keeps it and the
library shelf shows it; other books keep their drawn covers. Running the
importer again adds covers to books imported before covers were kept.

Project Gutenberg sometimes answers with a server error (504); the importer
retries a few times, and running the command again picks up anything left.

During local development the same command is:

```bash
pnpm --filter @rlw/importers run import all
```

## 8. Semantic search

Search finds passages by meaning as well as by their words (milestone 4.1).
The embedding model (multilingual-e5-small, about 130 MB) runs inside the
API and is downloaded into the `models` volume the first time it is needed,
so the server must be able to reach huggingface.co then.

After importing texts, embed the shared library once:

```bash
docker compose exec api node dist/embed.js
```

It does only the editions that are new or changed since the last run, one
edition at a time, so it can be stopped and run again. The whole initial
library takes a few hours on a small server (about 25 chunks a second on
four cores; the KJV is 4,389 chunks). Your own uploads are embedded by the
API in the background after each upload, correction or re-read.

To turn semantic search off (for a very small server), set `EMBEDDINGS=off`
for the `api` service; search then works by words only.

During local development:

```bash
pnpm --filter @rlw/api embed
```

On a machine whose outbound traffic goes through a proxy, Node needs
`NODE_USE_ENV_PROXY=1` to download the model.

## 9. Ask (AI answers)

Ask answers questions from passages in the library (milestone 4.2). It
needs at least one provider key on the `api` service; without one, the
panel says Ask is not set up and nothing is sent anywhere.

- `GROQ_API_KEY`: Groq's free tier (tried first; the server must reach
  api.groq.com).
- `ANTHROPIC_API_KEY`: Claude Haiku, used when Groq is busy or the question
  is too big for it, within each user's monthly limit (default $2; the
  owner sets it per user in `ai.budget`).

The owner sees everyone's AI spending and sets limits in Ask → Usage
(spending only; nobody's questions are shown). "Ask first" makes Ask check
with that person before each paid answer.

Put them in `deploy/.env` (never in the repository) and restart the `api`
service. Providers, models and prices are rows in `ai.provider`; set
`enabled = false` to stop using one. Spending is in `ai.usage`:

```sql
select user_id, provider_id, sum(cost_usd) from ai.usage
 where created_at >= date_trunc('month', now()) group by 1, 2;
```

