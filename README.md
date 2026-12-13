# Bhadra Agro Milk

Static website and Google Sheets based customer management system for Bhadra Agro Milk.

## Current status

- Website source: `site/index.html`
- Apps Script backend source: `apps-script/Code.gs`
- Spreadsheet setup: run `initializeSystem()` from the bound Apps Script editor. The script uses the `spreadsheets.currentonly` scope and is written to access only its bound spreadsheet.
- GitHub Pages deployment is intentionally held until the public enquiry endpoint is deployed and the live form can be verified.

The website form uses an Apps Script web app response message through a hidden iframe. It does not treat an opaque `no-cors` response as a successful submission.

## Apps Script

The Apps Script project is bound to the private Google Spreadsheet. Local `.clasp.json` contains the project and spreadsheet IDs and is excluded from this public repository. Do not add account credentials, access tokens, deployment secrets, or customer data here.

Google may still display an unverified-app warning because this private Apps Script project has not completed Google's OAuth verification. That warning is about the app's verification status; the script's declared spreadsheet scope is limited to the spreadsheet containing the script.
