# Licensing (modules sold as one-time licences)

Veridian is sold as **OPD plus optional modules**. A facility pays once; the licence key switches on what it bought.
The key is checked on the facility's own PC and works without internet.

| Module id | What it unlocks |
|---|---|
| `opd` | Base product: registration, consultation, vitals, lab, scans, pharmacy and stock, billing (cash), reports. Always included. |
| `ipd` | Admissions, wards and beds, nursing station, theatre, inpatient visits. |
| `nhis` | G-DRG tariffs, NHIS settings, NHIS claims, claim batches and tracking. |
| `insurance` | Private and corporate insurance claims, corporate accounts. |
| `claimsVetting` | Clinical checks on visits and the claims audit. Needs `nhis` or `insurance`. |

Bundles used by the issuing tool: `opd`, `opd-ipd` (cash clinic with wards), `opd-nhis`, `opd-nhis-insurance`, `hospital` (opd+ipd+nhis), `hospital-plus` (everything).

## One-time vendor setup (on YOUR computer)

```bash
cd backend
npm run license:keygen
```

This creates the private signing key in `~/.veridian-license/private.pem` (outside the repository) and writes the matching
public key into `src/modules/license/licensePublicKey.ts`.

* **Back up `private.pem` offline.** If it is lost you cannot issue licences. If it leaks, anyone can.
* **Never commit it.** Commit only `licensePublicKey.ts`, then build the installer.
* Do not run `license:keygen` again once customers hold keys: their keys would stop working.

## Selling a licence

```bash
npm run license:issue -- --facility "Fuo Community Hospital" --bundle hospital-plus --workstations 10 --code <NHIS facility code>
```

Options: `--modules ipd,nhis` (instead of `--bundle`), `--major 1` (highest major version covered; later majors are a paid upgrade),
`--support-months 12`. The command prints the key and logs it in `~/.veridian-license/issued.log`. Send the key to the facility.

## What the facility sees

1. Installs the app and finishes the database setup as before.
2. The first screen is **Activate Veridian**: paste the key. Nothing else opens until it is accepted.
3. Later, **Settings > Licence** shows the licence and lets an administrator paste a new key to add a module.

The key is stored in the PC's data folder (`veridian.license`), so reinstalling the app keeps the activation.

## Testing each module in development

Development builds (`NODE_ENV` not `production`) start with every module on.

* **Settings > Licence**: tick or untick modules to try the app as a facility that bought only those. The switch does not exist in production.
* Or start the backend with `LICENSE_DEV_MODULES=ipd,nhis` (also `opd`, `all`).
* To test the real key flow, issue a key and paste it in Settings > Licence; an installed key then governs, as in production.

## What is and is not enforced

* Enforced: unactivated copy (API answers 402), modules not bought (API answers 403 `MODULE_NOT_LICENSED`), keys signed by anyone but you,
  edited keys, a key issued for a different NHIS facility code, and an app major version newer than the licence covers.
* Shown but **not enforced**: the number of computers (`maxWorkstations`) and the support end date. The software keeps working after support ends.
* The licence is an honest-user control, not copy protection: a determined person with the source could remove it. The contract is the real protection.
