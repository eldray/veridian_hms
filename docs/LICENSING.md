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

## One-time vendor setup (on YOUR computer, before you sell anything)

You hold two signing keys. The app trusts both.

| Key | Used for | Where it lives |
|---|---|---|
| **Main** | Every licence you issue day to day | `~/.veridian-license/private.pem` (Windows: `C:\Users\<you>\.veridian-license\private.pem`) |
| **Recovery** | Only if the main key is lost or leaked | `~/.veridian-license/RECOVERY-move-offline/recovery-private.pem`, then moved offline |

Steps:

1. `cd backend` then `npm run license:keygen`. It creates both key pairs and writes the two **public** keys into
   `src/modules/license/licensePublicKey.ts`. It refuses to run again once keys exist.
2. **Back up the main key** (`private.pem`): copy it to a flash drive and to encrypted storage such as a password manager. Keep 2 or 3 copies in different places.
3. **Move the recovery key offline**: copy `recovery-private.pem` to a flash drive, keep it somewhere very safe (safe-deposit box, or sealed with someone you trust),
   then **delete it from the computer**. You should never need it.
4. Commit and push **only** `licensePublicKey.ts`. Never commit a `.pem` private key.
5. Build the installer. Do this after step 1: an installer built earlier has no public keys and shows "no vendor licence key configured".
6. Back up `~/.veridian-license/issued.log` now and then: it is your record of who holds which licence.

Do not run `license:keygen` again once customers hold licences: their keys would stop working.

## Selling a licence (every time)

1. Agree the modules and get most of the payment (aim for about 80%). **A key cannot be switched off remotely**, so issue it late.
2. Run, from `backend/`:

```bash
npm run license:issue -- --facility "Fuo Community Hospital" --bundle hospital-plus --workstations 10 --code <NHIS facility code>
```

   | Option | Meaning |
   |---|---|
   | `--bundle` | `opd`, `opd-ipd`, `opd-nhis`, `opd-nhis-insurance`, `hospital`, `hospital-plus` |
   | `--modules ipd,nhis` | A custom mix, used instead of `--bundle` (OPD is always included) |
   | `--code` | Optional NHIS facility code. The app then refuses the key on a hospital record with a different code |
   | `--workstations` | Computers included in the price (shown to the facility, not enforced) |
   | `--support-months` | Included support window, default 12 (shown, not enforced) |
   | `--major` | Highest major version covered, default current. A later major version needs a new key (your paid upgrade) |

3. The command prints the key and adds a line to `issued.log`. Send the key to the facility (WhatsApp or email).
4. To check any key a customer sends you: `npm run license:check -- "<key>"` shows whether it is valid, who it was issued to and what it contains.

Adding a module later: issue a new key with the bigger bundle. The facility pastes it in Settings > Licence.

## If the main key is lost or leaked

Facilities already activated keep working: their keys are still valid.

1. Fetch the recovery key from its safe place.
2. Issue licences with it: `npm run license:issue -- --facility "..." --bundle ... --key <path to recovery-private.pem>`.
   Installed apps already trust the recovery key, so nobody needs a new installer.
3. If the main key was **leaked** (not just lost), also release a new version whose `licensePublicKey.ts` lists the recovery key and a fresh main key
   (generate a new pair by hand and replace the first entry). Apps on that version stop accepting anything signed by the leaked key;
   reissue those facilities' licences, signed with the recovery key, when they update. Until a facility updates, its app still trusts the old main key.
4. Make a new recovery key for the next emergency, as part of that release.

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
