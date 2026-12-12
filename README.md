# Bhadra Agro Milk

Static website and Google Sheets based customer management system for Bhadra Agro Milk.

## Current status

- Website source: `site/index.html`
- Apps Script backend source: `apps-script/Code.gs`
- Spreadsheet setup: run `initializeSystem()` from the bound Apps Script editor after the Google account authorizes the requested spreadsheet scope.
- GitHub Pages deployment is intentionally held until the public enquiry endpoint is deployed and the live form can be verified.

The website form uses an Apps Script web app response message through a hidden iframe. It does not treat an opaque `no-cors` response as a successful submission.

## Apps Script

The Apps Script project is bound to the private Google Spreadsheet. Local `.clasp.json` contains the project and spreadsheet IDs and is excluded from this public repository. Do not add account credentials, access tokens, deployment secrets, or customer data here.
