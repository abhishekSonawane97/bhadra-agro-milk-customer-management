# Bhadra Agro Milk

Static multilingual website and Google Sheets based customer management system for Bhadra Agro Milk.

## Website

- English: `site/index.html`
- Marathi: `site/mr/index.html`
- Hindi: `site/hi/index.html`
- Shared styles and scripts: `site/assets/`
- Sitemap: `site/sitemap.xml`

The three pages use language-specific static HTML, metadata, canonical URLs, reciprocal `hreflang` links, and visible language switching. The website is served from the existing GitHub Pages project site.

GitHub Actions deploys to Pages when changes are pushed to `master`. The `workflow_dispatch` trigger remains available for manual deployment. Feature branch pushes do not publish the site.

## Enquiry form and Apps Script

The website form uses the existing Apps Script web app response message through a hidden iframe. It does not treat an opaque `no-cors` response as a successful submission. The endpoint and form field names are shared by all three language pages.

Apps Script source: `apps-script/Code.gs`. The spreadsheet setup is performed by running `initializeSystem()` from the bound Apps Script editor. The script uses the `spreadsheets.currentonly` scope and is written to access only its bound spreadsheet.

## Apps Script

The Apps Script project is bound to the private Google Spreadsheet. Local `.clasp.json` contains the project and spreadsheet IDs and is excluded from this public repository. Do not add account credentials, access tokens, deployment secrets, or customer data here.

Google may still display an unverified-app warning because this private Apps Script project has not completed Google's OAuth verification. That warning is about the app's verification status; the script's declared spreadsheet scope is limited to the spreadsheet containing the script.
