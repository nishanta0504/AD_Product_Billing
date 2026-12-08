# AKAI Distributors · Dealer Billing (Watches) — Setup

## Files
| File | Where it goes |
|---|---|
| `index.html`, `sw.js`, `manifest.json`, `icon-192.png`, `icon-512.png` | Your GitHub repository (GitHub Pages) |
| `Code.gs` | Apps Script of a **new** Google Sheet (your master sheet) |

## 1. Master Google Sheet
1. Create a blank Google Sheet. Open **Extensions → Apps Script**, delete everything there, paste all of `Code.gs` and save.
2. Choose **setup** and click **Run**. Allow the permissions it asks for (Sheets and Drive).
   This creates exactly 5 tabs:
   - **DASHBOARD**: live numbers, plus **⚙ BILL SETTINGS** in the yellow cells on the right.
   - **DEALER LIST**: you fill it in. Each row has a Dealer Code, a Dealer Name, one or more mobile numbers (comma separated), and a Status (Active/Blocked).
   - **STOCK LIST**: you fill it in. The columns are EAN / UID, Variant, Qty, MRP (UCP), stock ucp and Brand.
   - **LOGIN INFO**: filled automatically when a dealer logs in. You can edit the name, address, pin, phone and bill start number.
   - **SALES**: every watch sold, one row per watch. The **Bill Total** column is filled only on the first row of each bill.
3. **Deploy → New deployment → Web app**. Set **Execute as: Me** and **Who has access: Anyone**, then click Deploy.
4. Copy the URL that ends with `/exec`.

## 2. Website
1. In `index.html`, near the top of the script, paste that URL into `API_URL: ''`.
2. Upload the 5 website files to GitHub Pages and share the link with your dealers.
3. **Whenever you upload a new `index.html`**, change `VERSION` in `sw.js` (for example to `v4`) so phones pick up the update.

## Who can log in
- The dealer code and mobile number must match a row in DEALER LIST. If you've filled in a dealer name there, it must match too (capital letters, spaces and dots are ignored).
- To let a dealer use several phones, put several mobile numbers in the same cell, or add another row with the same code.
- Setting Status to **Blocked** stops that dealer the next time the app opens or syncs.
- Logging out and back in, or logging in on another phone, keeps the same Google Sheet and brings back the bill history.

## Bill settings (DASHBOARD → yellow cells)
- CGST %, SGST %
- GST calculation: **Included in MRP** takes GST out of the price. **Added on top of price** adds GST to the price.
- Whether GST shows on the bill, the bill title, and the line under the dealer name
- Whether EAN / UID shows on the bill
- What happens when the same code is scanned twice
- Discount buttons, terms lines 1–5, the thank-you line, and the WhatsApp message (`{customer} {dealer} {billno} {amount} {date}`)
- The **GST CALCULATION CHECK** box uses the exact same maths as the app. Change the example MRP and discount to see the result.
- Dealers' apps pick up changes within about 2 minutes.

## Month end
- **Dealer (app → Month End):** the dealer picks From and To dates. A PDF downloads to their phone and those bills are cleared from **their** sheet. Your SALES tab is never cleared, and a copy of the PDF is saved in your Drive folder "AKAI Month End Reports".
- **You (⚡ AKAI Billing → Month End…):** pick a date range and either one dealer or all dealers.
  - With one dealer selected, you get that dealer's PDF.
  - With all dealers selected, you get a summary PDF of each dealer's totals.
  - Tick "Also clear…" to clear those bills from the dealer sheets as well.

## Speed with large data
- The stock list (10,000+ rows) is saved on each phone and only downloaded again when it changes, so scans are instant.
- New bills are added to the end of SALES without any heavy formulas, so the sheet stays fast at 10,000 or 100,000+ rows.
- **Rebuild Dashboard** recalculates the dealer totals in LOGIN INFO. Your settings are kept.
