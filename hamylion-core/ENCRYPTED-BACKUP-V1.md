# HAMYLION Encrypted Backup v1

## Design

The maintenance-only backup image includes `age`. PostgreSQL custom-format output is streamed directly into age encryption; plaintext dumps are never written to the mounted backup directory. Archives use the `.dump.age` suffix. SHA-256 is calculated over ciphertext and the encrypted output is checked for non-zero size before the completion marker is written. Full decrypt/restore verification is performed in a separate restore rehearsal, where the private identity is explicitly mounted.

## Key handling

1. Generate an age key pair on a trusted admin device. From `hamylion-core/`:
   ```sh
   mkdir -p secrets
   docker build -f backup/Dockerfile -t hamylion-backup .
   docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/secrets:/keys" --entrypoint age-keygen hamylion-backup -o /keys/age-identity
   docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/secrets:/keys:ro" --entrypoint age-keygen hamylion-backup -y /keys/age-identity
   ```
   The final command prints the public recipient. Store the private `secrets/age-identity` file in an independently protected/offline location.
2. Put only the public `age1...` recipient in the private server `.env` as `HAMYLION_BACKUP_AGE_RECIPIENT`. The `.gitignore` and build-context `.dockerignore` exclude `secrets/`, `backups/`, and `.env`.
3. Keep the private identity file offline or in a separately protected secret store. Never commit it, upload it to the backup volume, or expose it in CI logs.
4. Build the maintenance image: `docker compose --profile maintenance build backup`.
5. Create an encrypted backup: `docker compose --profile maintenance run --rm backup backup`.

## Restore rehearsal

Restore is separate and requires explicitly mounting the private identity for that one command. Create a new empty database with the existing `create-restore-db restore_<name>` command, then run:

```sh
docker compose --profile maintenance run --rm \
  -v "$PWD/secrets/age-identity:/run/age/identity:ro" \
  backup restore-verify /backups/hamylion_<timestamp>_<pid>.dump.age restore_<name>
```

The identity mount is read-only and is not part of the normal Compose service. The script decrypts to a mode-0600 temporary file, verifies the archive, restores only into an empty `restore_*` database, and removes the temporary plaintext file on exit. Do not mount the identity into API or worker services.

## Security boundary and remaining work

- Age encryption protects confidentiality of backup files at rest. SHA-256 detects corruption only when the checksum sidecar is trusted alongside the archive.
- The private identity must be backed up separately. Losing it makes encrypted archives unrecoverable.
- Local encrypted backups are not off-site backups. Off-site replication, retention policy, key rotation, scheduled restore drills, and measured RPO/RTO remain NOT IMPLEMENTED / NOT VERIFIED.
- The `age1...` recipient is safe for encryption configuration; the `AGE-SECRET-KEY-...` identity is secret material.
