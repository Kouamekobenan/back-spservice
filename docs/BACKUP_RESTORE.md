# Guide Sauvegarde Automatique & Restauration (PostgreSQL)

Ce dépôt inclut un workflow GitHub Actions (`.github/workflows/db-backup.yml`) qui effectue **chaque nuit à 02h00 UTC** un `pg_dump` de la base PostgreSQL de production, le compresse (`.sql.gz`) et le **chiffre en AES-256-CBC (PBKDF2)** avant de le stocker pendant **30 jours** dans les GitHub Actions Artifacts.

---

## 1. Configuration initiale sur GitHub (2 minutes)

Dans ton dépôt GitHub (`Settings` → `Secrets and variables` → `Actions` → `New repository secret`), ajoute ces **2 secrets obligatoires** :

| Secret | Valeur |
| --- | --- |
| `PROD_DATABASE_URL` | L'URL PostgreSQL externe Render (`postgresql://user:pass@host/db`) |
| `BACKUP_ENCRYPTION_KEY` | Une phrase secrète longue et aléatoire (ex: 32+ caractères). **Conserve-la en lieu sûr** (gestionnaire de mots de passe), sans elle la sauvegarde est illisible. |

### Optionnel (plus tard, pour Cloudflare R2 / Backblaze B2 / AWS S3)
Si tu ajoutes ces 4 secrets plus tard, le workflow enverra automatiquement une copie externe en plus de GitHub Artifacts :
- `S3_BUCKET` (nom du bucket)
- `S3_ENDPOINT_URL` (ex: `https://<account_id>.r2.cloudflarestorage.com`)
- `S3_ACCESS_KEY_ID`
- `S3_SECRET_ACCESS_KEY`

### Tester immédiatement
Va dans l'onglet **Actions** → **Nightly Encrypted PostgreSQL Backup** → **Run workflow**.

---

## 2. Procédure de Restauration en cas d'urgence

1. Télécharge l'artefact `pg-backup-<run_id>` depuis GitHub Actions (il contient `sp_service_....sql.gz.enc` et son fichier `.sha256`).
2. Vérifie l'intégrité du fichier :
   ```bash
   sha256sum -c sp_service_XXXX.sql.gz.enc.sha256
   ```
3. Déchiffre le fichier avec ta clé `BACKUP_ENCRYPTION_KEY` :
   ```bash
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 \
     -in sp_service_XXXX.sql.gz.enc \
     -out sp_service_XXXX.sql.gz
   ```
4. Restaure dans une base PostgreSQL cible (toujours tester d'abord sur une base vide ou de staging) :
   ```bash
   gunzip -c sp_service_XXXX.sql.gz | psql "postgresql://USER:PASS@HOST:5432/TARGET_DB"
   ```
