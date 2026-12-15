const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');

class MemorySheet {
  constructor(name, headers, rows = []) {
    this.name = name;
    this.headers = [...headers];
    this.rows = [this.headers, ...rows.map(row => [...row])];
    this.failWrites = false;
  }
  getName() { return this.name; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return this.headers.length; }
  getRange(row, col, rowCount = 1, colCount = 1) {
    const sheet = this;
    return {
      getValues() { return sheet.read(row, col, rowCount, colCount); },
      getDisplayValues() { return sheet.read(row, col, rowCount, colCount).map(line => line.map(value => value == null ? '' : String(value))); },
      setValues(values) {
        if (sheet.failWrites) throw new Error('simulated write failure');
        values.forEach((line, offset) => {
          const targetRow = row + offset - 1;
          while (sheet.rows.length <= targetRow) sheet.rows.push(Array(sheet.headers.length).fill(''));
          line.forEach((value, cellOffset) => { sheet.rows[targetRow][col + cellOffset - 1] = value; });
        });
      }
    };
  }
  read(row, col, rowCount, colCount) {
    return Array.from({ length: rowCount }, (_, rowOffset) =>
      Array.from({ length: colCount }, (_, colOffset) => this.rows[row + rowOffset - 1]?.[col + colOffset - 1] ?? '')
    );
  }
}

function makeHarness({ seedLead = false, failLeadWrite = false, failCachePut = false } = {}) {
  const context = { console: { error() {} } };
  vm.runInNewContext(source, context, { filename: 'Code.gs' });
  const headers = vm.runInContext('BAM.headers', context);
  const existingLead = seedLead ? [[
    'BAM-L-0001', new Date('2026-01-01T00:00:00Z'), 'Old name', '+919876543210',
    'Old address', 'Old area', 1, 'Website', 'New', '', '', '', '', ''
  ]] : [];
  const sheets = {
    Leads: new MemorySheet('Leads', headers.Leads, existingLead),
    'Follow-ups': new MemorySheet('Follow-ups', headers['Follow-ups'])
  };
  sheets.Leads.failWrites = failLeadWrite;
  const cache = new Map();
  const lock = { acquired: 0, released: 0, waitLock() { this.acquired++; }, releaseLock() { this.released++; } };
  context.SpreadsheetApp = { getActiveSpreadsheet: () => ({ getSheetByName: name => sheets[name] || null }) };
  context.LockService = { getScriptLock: () => lock };
  context.CacheService = { getScriptCache: () => ({
    get: key => cache.get(key) || null,
    put: (key, value) => {
      if (failCachePut) throw new Error('simulated cache failure');
      cache.set(key, value);
    }
  }) };
  context.Utilities = {
    DigestAlgorithm: { SHA_256: 'sha256' },
    computeDigest: (_algorithm, value) => Buffer.from(String(value)),
    base64EncodeWebSafe: value => Buffer.from(value).toString('base64url')
  };
  context.HtmlService = {
    XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
    createHtmlOutput: body => ({ body, setXFrameOptionsMode() { return this; } })
  };
  return { context, sheets, cache, lock };
}

function decodeResponse(response) {
  const match = response.body.match(/top\.postMessage\((.*), "\*"\);/);
  assert.ok(match, 'response should post a result message');
  return JSON.parse(match[1]);
}

function request(overrides = {}) {
  return { parameter: {
    requestId: 'qa-request-1', name: 'Test customer', phone: '9876543210',
    address: 'Test street, Aurangabad', area: 'Test area', quantity: 'more',
    quantityMoreLitres: '2.5', dailyMilkRequirementLitres: '2.5',
    preferredDeliveryPeriod: 'Morning', trialInterest: 'Yes',
    message: 'Please contact in the morning.', ...overrides
  } };
}

test('dashboard price migrates 65 and invalid values to 68, preserving other positive prices', () => {
  const { context } = makeHarness();
  const resolve = value => vm.runInContext(`resolveDashboardPrice_(${JSON.stringify(value)})`, context);
  for (const oldValue of [65, '65', '', 'invalid', 0, -5, null]) assert.equal(resolve(oldValue), 68);
  for (const configured of [68, 72, 72.5, '85.25']) assert.equal(resolve(configured), Number(configured));
  assert.equal(vm.runInContext('BAM.pricePerLitre', context), 68);
});

test('legacy form fields still create a lead and the response echoes its request ID', () => {
  const { context, sheets, lock } = makeHarness();
  const result = decodeResponse(context.doPost(request({ preferredDeliveryPeriod: undefined, trialInterest: undefined })));
  assert.equal(result.success, true);
  assert.equal(result.requestId, 'qa-request-1');
  assert.equal(sheets.Leads.getLastRow(), 2);
  assert.equal(sheets.Leads.rows[1][6], 2.5);
  assert.equal(sheets.Leads.rows[1][7], 'Website');
  assert.equal(lock.acquired, 1);
  assert.equal(lock.released, 1);
});

test('Indian mobile numbers normalize consistently and invalid numbers are rejected', () => {
  const { context, sheets } = makeHarness();
  const formatted = context.validateWebsiteLead_(request({ phone: '+91 (987) 654-3210' }).parameter);
  assert.equal(formatted.phone, '+919876543210');
  const result = decodeResponse(context.doPost(request({ phone: '5123456789', requestId: 'bad-phone' })));
  assert.equal(result.success, false);
  assert.equal(result.requestId, 'bad-phone');
  assert.match(result.message, /valid 10-digit Indian mobile number/);
  assert.equal(sheets.Leads.getLastRow(), 1);
});

test('new lead notes include the delivery, trial, and normalized message values', () => {
  const { context, sheets } = makeHarness();
  const result = decodeResponse(context.doPost(request({ message: '  First line\u0000 second line  ' })));
  assert.equal(result.success, true);
  const notes = sheets.Leads.rows[1][11];
  assert.match(notes, /Preferred delivery: Morning/);
  assert.match(notes, /Interested in paid 3-day trial: Yes/);
  assert.match(notes, /Message: First line second line/);
  assert.ok(notes.length <= 1000);
});

test('delivery and trial values are allow-listed; invalid input never writes a lead', () => {
  const { context, sheets, lock } = makeHarness();
  for (const [field, value] of [['preferredDeliveryPeriod', 'Night'], ['trialInterest', 'Maybe']]) {
    const result = decodeResponse(context.doPost(request({ [field]: value })));
    assert.equal(result.success, false);
    assert.equal(result.requestId, 'qa-request-1');
    assert.match(result.message, /Choose/);
    assert.equal(sheets.Leads.getLastRow(), 1);
  }
  assert.equal(lock.acquired, 0);
});

test('each allowed delivery period and trial choice is accepted', () => {
  const { context } = makeHarness();
  for (const preferredDeliveryPeriod of ['Morning', 'Evening']) {
    for (const trialInterest of ['Yes', 'No']) {
      const lead = context.validateWebsiteLead_(request({ preferredDeliveryPeriod, trialInterest }).parameter);
      assert.equal(lead.deliveryPeriod, preferredDeliveryPeriod);
      assert.equal(lead.trialInterest, trialInterest);
    }
  }
});

test('honeypot submissions fail with the request ID and do not write a lead', () => {
  const { context, sheets, lock } = makeHarness();
  const result = decodeResponse(context.doPost(request({ company: 'bot-filled', requestId: 'honeypot' })));
  assert.equal(result.success, false);
  assert.equal(result.requestId, 'honeypot');
  assert.equal(sheets.Leads.getLastRow(), 1);
  assert.equal(lock.acquired, 0);
});

test('repeat enquiry writes all new details into the follow-up record', () => {
  const { context, sheets } = makeHarness({ seedLead: true });
  const lead = context.validateWebsiteLead_(request().parameter);
  assert.equal(context.saveWebsiteLead_(lead), 'BAM-L-0001');
  assert.equal(sheets.Leads.getLastRow(), 2);
  assert.equal(sheets['Follow-ups'].getLastRow(), 2);
  const followup = sheets['Follow-ups'].rows[1];
  const notes = followup[6];
  assert.equal(followup[5], 'Website');
  assert.match(notes, /Repeat website enquiry/);
  assert.match(notes, /Preferred delivery: Morning/);
  assert.match(notes, /Interested in paid 3-day trial: Yes/);
  assert.match(notes, /Message: Please contact in the morning\./);
});

test('message is control-character normalized and limited to 1000 characters', () => {
  const { context } = makeHarness();
  const lead = context.validateWebsiteLead_(request({ message: 'x'.repeat(1001) }).parameter);
  assert.equal(lead.message.length, 1000);
  assert.equal(context.validateWebsiteLead_(request({ message: 'a\u0000b' }).parameter).message, 'a b');
});

test('a maximum-length message does not truncate delivery details from the CRM note', () => {
  const { context, sheets } = makeHarness();
  const result = decodeResponse(context.doPost(request({ message: 'x'.repeat(1000), address: 'Verified end of address' })));
  assert.equal(result.success, true);
  const notes = sheets.Leads.rows[1][11];
  assert.ok(notes.length <= 2000);
  assert.ok(notes.includes('Message: ' + 'x'.repeat(1000)));
  assert.ok(notes.endsWith('Address: Verified end of address'));
});

test('throttled duplicate receives failure and does not write a second lead', () => {
  const { context, sheets, lock } = makeHarness();
  assert.equal(decodeResponse(context.doPost(request({ requestId: 'first' }))).success, true);
  const result = decodeResponse(context.doPost(request({ requestId: 'duplicate' })));
  assert.equal(result.success, false);
  assert.equal(result.requestId, 'duplicate');
  assert.match(result.message, /recent enquiry/);
  assert.equal(sheets.Leads.getLastRow(), 2);
  assert.equal(lock.acquired, 2);
  assert.equal(lock.released, 2);
});

test('cache failure after a successful save still reports the enquiry as received', () => {
  const { context, sheets, lock } = makeHarness({ failCachePut: true });
  const result = decodeResponse(context.doPost(request({ requestId: 'cache-failure' })));
  assert.equal(result.success, true);
  assert.equal(result.requestId, 'cache-failure');
  assert.equal(sheets.Leads.getLastRow(), 2);
  assert.equal(lock.acquired, 1);
  assert.equal(lock.released, 1);
});

test('script lock is released after save failure and response reports failure', () => {
  const { context, sheets, lock } = makeHarness({ failLeadWrite: true });
  const result = decodeResponse(context.doPost(request({ requestId: 'write-failure' })));
  assert.equal(result.success, false);
  assert.equal(result.requestId, 'write-failure');
  assert.equal(sheets.Leads.getLastRow(), 1);
  assert.equal(lock.acquired, 1);
  assert.equal(lock.released, 1);
});

test('existing sheet headers are unchanged', () => {
  const { context } = makeHarness();
  const headers = vm.runInContext('BAM.headers', context);
  assert.deepEqual(Array.from(headers.Leads), [
    'Lead ID','Created At','Customer Name','Mobile Number','Address','Area','Daily Milk Requirement (Litres)',
    'Lead Source','Lead Status','Last Contacted At','Next Follow-up Date','Notes','Assigned To','Converted Customer ID'
  ]);
  assert.equal(Array.from(headers['Follow-ups']).length, 11);
});
