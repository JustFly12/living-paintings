# Pilot architecture

## Deployment decision · 29 November 2026

Develop the pilot locally. Use a single private Hetzner service as the deployment target, with one HTTPS origin for the curator, API and artwork. The Pi pulls approved revisions over HTTPS and owns its playback history. This keeps a frame change independent of connectivity and leaves a single service to back up. A separate Vercel frontend has no identified requirement in this pilot.

```mermaid
flowchart LR
  Mac["Mac · intake and review"] -->|reviewed masters and metadata| Admin["Private admin · planned"]
  Curator["Curator"] -->|authenticated HTTPS| Admin
  Admin --> Catalog["Catalogue and private assets"]
  Catalog -->|publish immutable revision| Library["Manifest and approved panel assets"]
  Pi["Pi · active revision and playback journal"] -->|authenticated pull| Library
  Weather["Forecast cache · provider open"] -->|timestamped context| Pi
  Pi -->|scheduled still| Frame["E-ink display"]
```

## Discovery

On 29 November a read-only SSH check found Ubuntu 22.04.5, Docker 29.1.3 and Compose 2.40.3. The root filesystem had 28 GiB available out of 38 GiB. Approximately 3.1 GiB of 3.7 GiB RAM was available, with no swap. One unrelated bot container was running. The only public-facing listener found was SSH. No active HTTP reverse proxy, application route or backup destination was identified. The inspection did not change the server.

The named project folders under `~/evg-repoz`, `~/Documents/ChatGPT`, and other conventional local checkout locations yielded no matching admin application. The older Live art checkout had no commits or remote. An existing admin may still be in another account or checkout. Reassess its framework and database if recovered.

## Ownership and first deployment

| Owner | Data and responsibility |
| --- | --- |
| Creator’s Mac | Original source bytes, corrected references and content preparation. Human review determines which generated masters are eligible for publication. |
| Hosted service, planned | Dedicated Compose project, SQLite catalogue on a persistent volume and private files. Authenticate each curator operation. Authenticate device reads and restrict them to the device’s approved manifest and assets. |
| Raspberry Pi, planned | Stage and verify a complete revision before switching, retain the preceding revision and keep the playback journal in separate local storage. Back and Current operate on recorded history. |

Keep curator sessions, device credentials and provider keys outside snapshots. Before a hosted pilot, choose a hostname or private network route reachable by both the curator and Pi, configure TLS, provision distinct credentials and select an off-host backup destination. Provider snapshots, a domain and the Pi model remain unverified. The [server runbook](../../knowledge-base/infrastructure/hetzner.md) covers current host access.

## Space budget for 200 paintings

The four supplied photos total 15,565,886 bytes. At that mean size, 200 source photos need about 0.72 GiB. The four corrected PNG references total 41,479,909 bytes, implying about 1.93 GiB for 200. For planning, allow 5 MiB for each generated master and 1 MiB per panel derivative. With five approved variations and six derivatives per work, the library would occupy about 8.71 GiB including sources and references. Two extra full copies of panel assets for published revisions would add 2.34 GiB. The estimate excludes rejected attempts, reshoots, image generation scratch space and backups. Measure all of these against the pilot before expanding.

## Recovery rehearsal for the hosted design

The [local curator recovery guide](../admin/recovery.md) covers a separate studio backup and restore on the Mac. The hosted procedure below also covers service configuration, off-host storage and authenticated device recovery.

1. Put the service in maintenance mode and finish outstanding writes. Make a consistent SQLite backup and capture private files, published manifests, deployment configuration and secret material from the same recovery point. Store secrets separately with restricted access.
2. Copy to the selected encrypted off-host destination. Record checksums and revision IDs. A second folder on the Hetzner root disk cannot cover host loss.
3. Restore into a disposable directory and separate database. Run SQLite integrity checks, resolve each published manifest reference and compare each asset’s byte length and hash. Authenticate a test device and fetch the restored revision.
4. Test a rollback to the preceding revision and the frame's playback journal across recovery. Record the commands and revision tested in the project runbook after the service exists.

The local studio recovery procedure was rehearsed on 30 November 2026. Restoring a fresh catalogue recovered all nine private reviews and reproduced the prepared frame revision. A disposable frame also fetched the restored revision through the authenticated loopback TLS service. Hosted deployment, off-host storage and physical-device recovery still require a rehearsal. [Local recovery guide](../admin/recovery.md)
