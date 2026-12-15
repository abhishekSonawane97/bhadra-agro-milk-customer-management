# Bhadra Agro Milk

Static multilingual website and Google Sheets based customer management system for Bhadra Agro Milk.

## Website

The site contains five static HTML pages in each language (15 direct-open routes total):

| Page | English | Marathi | Hindi |
|---|---|---|---|
| Home | `/` | `/mr/` | `/hi/` |
| Cow Milk | `/cow-milk/` | `/mr/cow-milk/` | `/hi/cow-milk/` |
| Milk Home Delivery | `/milk-home-delivery/` | `/mr/milk-home-delivery/` | `/hi/milk-home-delivery/` |
| Our Farm | `/our-farm/` | `/mr/our-farm/` | `/hi/our-farm/` |
| Contact | `/contact/` | `/mr/contact/` | `/hi/contact/` |

Every route has static localized copy, a unique title and description, a self-canonical URL, reciprocal language alternates, Open Graph metadata, and Organization/WebSite/WebPage JSON-LD. Assets are shared from `site/assets/`; `site/sitemap.xml` lists all 15 routes and language alternates.

The current Pages address is a project site (`https://abhisheksonawane97.github.io/bhadra-agro-milk-customer-management/`). The included `site/robots.txt` allows crawling and points to the project sitemap, but the file will be served under the repository path. Search engines require `robots.txt` at the host root, so this project file cannot control crawling at `abhisheksonawane97.github.io/robots.txt`; serving an effective host-root robots file requires a user Pages site or a custom domain.

GitHub Actions deploys to Pages when changes are pushed to `master`. The `workflow_dispatch` trigger remains available for manual deployment. Feature branch pushes do not publish the site.

## Enquiry form and Apps Script

The contact form is present on the English, Marathi, and Hindi contact pages. It keeps the existing Apps Script endpoint and core field names (`name`, `phone`, `address`, `area`, `quantity`, `quantityMoreLitres`, `dailyMilkRequirementLitres`, and `company`) and adds `preferredDeliveryPeriod`, `trialInterest`, and `message`.

`apps-script/Code.gs` now validates the three additional values and stores them in the existing Leads `Notes` column (and repeat-enquiry follow-up notes), without changing the sheet headers. During `initializeSystem()`, an empty/invalid price or the previous ₹65 default migrates to ₹68; any other positive configured price is preserved. The Apps Script source must be synchronized and redeployed separately, then `initializeSystem()` run once, before the live endpoint saves the new optional fields and migrates the old default. Until then, the existing endpoint can still process its original fields but ignores the new optional form fields. No Apps Script deployment or spreadsheet change was performed as part of this website branch.

The form uses the existing Apps Script web app response message through a hidden iframe and does not treat an opaque `no-cors` response as a successful submission. It retains validation, loading state, error handling, and the short success toast.

Apps Script source: `apps-script/Code.gs`. The spreadsheet setup is performed by running `initializeSystem()` from the bound Apps Script editor. The script uses the `spreadsheets.currentonly` scope and is written to access only its bound spreadsheet.

## Apps Script

The Apps Script project is bound to the private Google Spreadsheet. Local `.clasp.json` contains the project and spreadsheet IDs and is excluded from this public repository. Do not add account credentials, access tokens, deployment secrets, or customer data here.

Google may still display an unverified-app warning because this private Apps Script project has not completed Google's OAuth verification. That warning is about the app's verification status; the script's declared spreadsheet scope is limited to the spreadsheet containing the script.

## Food safety and publishing

Website copy identifies the product as raw and unpasteurized and warns that raw milk can contain harmful microorganisms. It makes no health, nutrition, testing, certification, or packaging claims. The site does not establish regulatory readiness for sale. Before accepting orders, verify the applicable FSSAI licensing, handling, transport, and sale requirements, and ensure the required `Raw` declaration appears on pre-packaged milk labels or the applicable sale container. See the [FSSAI dairy-products standard](https://www.fssai.gov.in/upload/uploadfiles/files/Chapter%202_1_Dairy%20products%20and%20analogues.pdf).

## Validation

Run the lightweight static-site checks with `python3 scripts/validate_site.py` and Apps Script logic checks with `node --test tests/apps_script.test.cjs`. The Apps Script tests use in-memory Sheets/cache/lock mocks and do not access the production spreadsheet or create CRM records.
