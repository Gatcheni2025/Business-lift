# Teyza national business directory

The existing public function is named `teyzaPlaces`. Its replacement serves an immutable South African Overture snapshot. Updated clients use `/directory-search` and `/directory-contact`. Existing installed clients can reach the independent data through the original discovery and contact URLs after the backend cutover.

The GitHub artifact contains source and offline tests. It requires the reviewed national database and its release-specific notices before deployment. From the repository root, use Node 22.13+ to run:

```powershell
npm ci --prefix services/teyza-places-v34
npm test --prefix services/teyza-places-v34
```

Place the original national snapshot at `services/teyza-places-v34/data/open-directory.sqlite` and its complete reviewed attribution, licence texts and upstream notices at `data/ATTRIBUTION.txt` in the same service. The directory service exposes that document at `/attribution`. Run `node services/teyza-places-v34/verify-package.cjs` locally. The Firebase predeploy hook runs the same check and stops if the database differs from the recorded SHA-256. The source-name check confirms presence only. The release owner must confirm the contents and Overture-signals attribution.

Before a coordinated release, confirm containment of the old refresh worker, Places cost controls in both projects and the availability of Firebase. See [the migration record](../../docs/TEYZA_OPEN_DIRECTORY_20261204.md). The existing provider compatibility URLs change behaviour only after the new function is deployed. Verify the directory with `./VERIFY-PLACES.ps1`, then verify authenticated Admin and NBC access, registration and nearby listings against the matching mobile backend. Retain the reviewed data package privately.
