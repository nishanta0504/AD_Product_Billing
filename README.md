# AKAI Distributors · Dealer Billing — Setup (about 10 minutes)

## Files
| File | Goes where |
|---|---|
| `index.html`, `sw.js`, `manifest.json`, `icon-192.png`, `icon-512.png` | A new GitHub repository (GitHub Pages) |
| `Code.gs` | Apps Script of a NEW Google Sheet (your master sheet) |

## 1. Master Google Sheet
1. Create a new blank Google Sheet named **AKAI Dealer Billing – MASTER**.
2. Open **Extensions → Apps Script**, delete everything, paste all of `Code.gs`, then save.
3. Choose the **setup** function and click **Run**. Allow the permissions (Sheets and Drive).
   This creates the DASHBOARD, BILLS, BILL ITEMS, DEALERS and PRODUCTS tabs and the "AKAI Dealer Sheets" Drive folder.
4. **Deploy → New deployment → Web app**. Set Execute as to **Me** and Who has access to **Anyone**. Click Deploy.
5. Copy the **Web app URL** (it ends with `/exec`).

## 2. Website
1. Open `index.html`. Near the top of the script, find `CONFIG`:
   - `API_URL:` paste the `/exec` URL.
   - `DISTRIBUTOR:` add your address, phone and GSTIN. These print on every bill.
   - `BILL:` change the bill title, notes and thank-you line.
2. Upload the 5 website files to a new GitHub repo and turn on **Settings → Pages**.
3. Send dealers the Pages link. You can also prefill a dealer's details:
   `https://YOURNAME.github.io/REPO/?code=D101&name=Sharma%20Electronics&phone=9800000000`

## 3. Products (scan → column A → row details)
The PRODUCTS tab uses your own layout:

| A | B | C | D | E | F |
|---|---|---|---|---|---|
| **EAN / UID** (scanned) | **Variant** (on bill) | Qty | **MRP (UCP)** (price) | stock ucp (not used) | **Brand** (on bill) |

- Paste your data from row 2 down. Column A is set to plain text so codes stay exactly as typed.
- A code that appears twice turns **red**. Keep each code only once, because the first row is the one used.
- **Already have this data in another Google Sheet?** In `Code.gs`, set `CFG.PRODUCTS.SHEET_ID` to that sheet's ID and `TAB` to its tab name. The app then reads it directly, so there's nothing to copy.
- If your columns are in a different order, change the `COL_…` numbers in `CFG.PRODUCTS` (A=1, B=2, …).

**How matching works (exact, no guessing)**
- The scanned code must equal a code in column A. Capital/small letters, spaces, hidden copy-paste characters and leading zeros on number-only codes are ignored. Nothing else is.
- A partial code (for example `1001715022SQ` instead of `1001715022SQ/P`) is **not** matched. The dealer is asked to pick the item instead.
- The camera must read the same code twice in a row before it is accepted. Holding the camera on one barcode adds it **once**. Move away and scan again to add another unit (or press +).
- If a code isn't in the phone's saved list, the app checks the Google Sheet live, so items you added a minute ago are found.
- Product or Spare comes from the button the dealer used (Scan Product / Scan Spare Part). Tap the tag on an item to switch it.

## Making changes later
- **Bill layout:** edit `billHTML()` and the `.bill` CSS in `index.html`.
- **After you update index.html:** change `VERSION` in `sw.js` (for example `v2`) so phones load the new version.
- **Apps Script changes:** use Deploy → Manage deployments → Edit → New version, so the URL stays the same.

## Admin
- **Block or unblock a dealer:** use the menu, or change Status in DEALERS. A blocked dealer's app stops working right away.
- **Dealer sheets:** each dealer's personal sheet link is in DEALERS → *Dealer Sheet*. All of them are in the "AKAI Dealer Sheets" Drive folder.
