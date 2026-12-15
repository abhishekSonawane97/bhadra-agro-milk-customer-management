const BAM = Object.freeze({
  pricePerLitre: 68,
  dailyCapacityLitres: 100,
  sheetNames: ['Leads', 'Follow-ups', 'Customers', 'Delivery', 'Payments', 'Bottle Tracking', 'Dashboard'],
  headers: {
    'Leads': ['Lead ID', 'Created At', 'Customer Name', 'Mobile Number', 'Address', 'Area', 'Daily Milk Requirement (Litres)', 'Lead Source', 'Lead Status', 'Last Contacted At', 'Next Follow-up Date', 'Notes', 'Assigned To', 'Converted Customer ID'],
    'Follow-ups': ['Follow-up ID', 'Lead ID', 'Customer Name', 'Mobile Number', 'Contact Date', 'Contact Method', 'Discussion Notes', 'Outcome', 'Next Follow-up Date', 'Follow-up Status', 'Created At'],
    'Customers': ['Customer ID', 'Lead ID', 'Customer Name', 'Mobile Number', 'Delivery Address', 'Area', 'Daily Milk Quantity', 'Selling Price Per Litre', 'Subscription Start Date', 'Preferred Delivery Time', 'Customer Status', 'Bottle Deposit', 'Bottles Issued', 'Notes'],
    'Delivery': ['Delivery Date', 'Customer ID', 'Customer Name', 'Mobile Number', 'Delivery Address', 'Required Quantity', 'Delivered Quantity', 'Delivery Status', 'Empty Bottles Collected', 'Notes'],
    'Payments': ['Transaction ID', 'Customer ID', 'Customer Name', 'Billing Period', 'Due Date', 'Quantity', 'Price Per Litre', 'Total Amount', 'Amount Paid', 'Outstanding Amount', 'Payment Date', 'Payment Method', 'Payment Status', 'Notes'],
    'Bottle Tracking': ['Record ID', 'Customer ID', 'Customer Name', 'Date', 'Bottles Issued', 'Empty Bottles Collected', 'Damaged Bottles', 'Missing Bottles', 'Current Customer Bottle Balance', 'Notes']
  },
  leadStatuses: ['New', 'Contacted', 'Not Reachable', 'Interested', 'Follow-up Required', 'Trial Requested', 'Trial Active', 'Converted', 'Not Interested', 'Lost'],
  leadSources: ['Website', 'WhatsApp', 'Phone Call', 'Housing Society', 'Referral', 'Walk-in', 'Other'],
  customerStatuses: ['Active', 'Paused', 'Cancelled', 'Inactive'],
  deliveryStatuses: ['Pending', 'Delivered', 'Partially Delivered', 'Skipped', 'Cancelled'],
  paymentStatuses: ['Paid', 'Partially Paid', 'Pending']
});

/** Create and format the seven tabs. Run once from the bound Apps Script project. */
function initializeSystem() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('This script must remain bound to the Bhadra Agro Milk spreadsheet.');

  const existingSheets = ss.getSheets();
  if (existingSheets.length === 1 && existingSheets[0].getLastRow() === 0 && !ss.getSheetByName('Leads')) {
    existingSheets[0].setName('Leads');
  }
  BAM.sheetNames.forEach(name => {
    if (!ss.getSheetByName(name)) ss.insertSheet(name);
  });

  Object.keys(BAM.headers).forEach(name => {
    const sheet = ss.getSheetByName(name);
    const headers = BAM.headers[name];
    const current = sheet.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
    if (current.some(Boolean) && current.join('\u0000') !== headers.join('\u0000')) {
      throw new Error('Unexpected headers on ' + name + '. Setup stopped to protect existing data.');
    }
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    styleDataSheet_(sheet, headers.length);
  });
  setupValidations_();
  setupDashboard_();
  setupConditionalFormatting_();
  return { spreadsheetId: ss.getId(), url: ss.getUrl(), tabs: BAM.sheetNames };
}

function doPost(e) {
  let data = {};
  let requestId = '';
  try {
    data = parseRequest_(e);
    requestId = String(data.requestId || '').slice(0, 100);
    if (String(data.company || data.website || '').trim()) {
      return submissionResponse_(false, requestId, 'Please check the form and try again.');
    }
    const lead = validateWebsiteLead_(data);
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    let leadId;
    try {
      const cache = CacheService.getScriptCache();
      const throttleKey = 'submission_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, lead.phone));
      if (cache.get(throttleKey)) throw new Error('We received a recent enquiry from this number. Please wait briefly before submitting again.');
      leadId = saveWebsiteLead_(lead);
      try {
        cache.put(throttleKey, String(Date.now()), 30);
      } catch (cacheError) {
        // The lead is already saved. A cache outage must not tell the customer to retry it.
        logError_('doPost_throttle_cache', cacheError, data);
      }
    } finally {
      lock.releaseLock();
    }
    return submissionResponse_(true, requestId, 'Thanks. Your enquiry was received.');
  } catch (error) {
    logError_('doPost', error, data);
    return submissionResponse_(false, requestId, userFacingError_(error));
  }
}

function addLead(data) {
  const lead = validateManualLead_(data || {});
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = getSheet_('Leads');
    if (findRow_(sheet, 4, lead.phone)) throw new Error('A lead with this mobile number already exists. Add a follow-up to preserve the contact history.');
    const id = nextId_(sheet, 'BAM-L-', 1);
    appendObject_(sheet, {
      'Lead ID': id,
      'Created At': new Date(),
      'Customer Name': lead.name,
      'Mobile Number': lead.phone,
      'Address': lead.address,
      'Area': lead.area,
      'Daily Milk Requirement (Litres)': lead.quantity,
      'Lead Source': lead.source,
      'Lead Status': 'New',
      'Notes': lead.notes,
      'Assigned To': lead.assignedTo
    });
    return id;
  } finally {
    lock.releaseLock();
  }
}

function updateLeadStatus(leadId, status, notes) {
  if (!BAM.leadStatuses.includes(status)) throw new Error('Invalid lead status.');
  const sheet = getSheet_('Leads');
  const row = findRow_(sheet, 1, leadId);
  if (!row) throw new Error('Lead not found: ' + leadId);
  sheet.getRange(row, 9).setValue(status);
  if (notes !== undefined) sheet.getRange(row, 12).setValue(cleanText_(notes, 1000));
  return { leadId: leadId, status: status };
}

function addFollowUp(data) {
  const item = data || {};
  const leadId = requiredText_(item.leadId, 'Lead ID', 40);
  const lead = getLead_(leadId);
  if (!lead) throw new Error('Lead not found: ' + leadId);
  const method = requiredText_(item.contactMethod, 'Contact method', 40);
  if (!['Phone', 'WhatsApp', 'In Person', 'Website'].includes(method)) throw new Error('Invalid contact method.');
  const sheet = getSheet_('Follow-ups');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const id = nextId_(sheet, 'BAM-F-', 1);
    const followUpStatus = item.followUpStatus || 'Pending';
    if (!['Pending', 'Completed', 'Cancelled'].includes(followUpStatus)) throw new Error('Invalid follow-up status.');
    appendObject_(sheet, {
      'Follow-up ID': id,
      'Lead ID': leadId,
      'Customer Name': lead.name,
      'Mobile Number': lead.phone,
      'Contact Date': parseDate_(item.contactDate) || new Date(),
      'Contact Method': method,
      'Discussion Notes': cleanText_(item.discussionNotes, 2000),
      'Outcome': cleanText_(item.outcome, 200),
      'Next Follow-up Date': parseDate_(item.nextFollowUpDate),
      'Follow-up Status': followUpStatus,
      'Created At': new Date()
    });
    return id;
  } finally {
    lock.releaseLock();
  }
}

function convertLeadToCustomer(leadId, customerData) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const leadSheet = getSheet_('Leads');
    const leadRow = findRow_(leadSheet, 1, leadId);
    if (!leadRow) throw new Error('Lead not found: ' + leadId);
    const row = leadSheet.getRange(leadRow, 1, 1, BAM.headers.Leads.length).getValues()[0];
    if (row[13]) return row[13];
    const customerSheet = getSheet_('Customers');
    const phone = row[3];
    const existingRow = findRow_(customerSheet, 4, phone);
    if (existingRow) {
      const existingId = customerSheet.getRange(existingRow, 1).getValue();
      leadSheet.getRange(leadRow, 9).setValue('Converted');
      leadSheet.getRange(leadRow, 14).setValue(existingId);
      return existingId;
    }
    const input = customerData || {};
    const quantity = input.dailyMilkQuantity == null || input.dailyMilkQuantity === '' ? Number(row[6]) : positiveNumber_(input.dailyMilkQuantity, 'Daily milk quantity', 100);
    const price = input.sellingPricePerLitre == null || input.sellingPricePerLitre === '' ? getAssumptions_().price : positiveNumber_(input.sellingPricePerLitre, 'Selling price per litre', 100000);
    const customerId = nextId_(customerSheet, 'BAM-C-', 1);
    appendObject_(customerSheet, {
      'Customer ID': customerId,
      'Lead ID': leadId,
      'Customer Name': cleanText_(input.customerName || row[2], 120),
      'Mobile Number': phone,
      'Delivery Address': cleanText_(input.deliveryAddress || row[4], 500),
      'Area': cleanText_(input.area || row[5], 120),
      'Daily Milk Quantity': quantity,
      'Selling Price Per Litre': price,
      'Subscription Start Date': parseDate_(input.subscriptionStartDate) || new Date(),
      'Preferred Delivery Time': cleanText_(input.preferredDeliveryTime, 80),
      'Customer Status': 'Active',
      'Bottle Deposit': nonNegativeNumber_(input.bottleDeposit, 'Bottle deposit'),
      'Bottles Issued': nonNegativeNumber_(input.bottlesIssued, 'Bottles issued'),
      'Notes': cleanText_(input.notes, 1000)
    });
    leadSheet.getRange(leadRow, 9).setValue('Converted');
    leadSheet.getRange(leadRow, 14).setValue(customerId);
    return customerId;
  } finally {
    lock.releaseLock();
  }
}

function getDashboardData() {
  const ss = getSpreadsheet_();
  const leads = getRows_(ss.getSheetByName('Leads'));
  const customers = getRows_(ss.getSheetByName('Customers'));
  const payments = getRows_(ss.getSheetByName('Payments'));
  const bottles = getRows_(ss.getSheetByName('Bottle Tracking'));
  const followUps = getRows_(ss.getSheetByName('Follow-ups'));
  const statuses = leads.reduce((out, row) => { out[row[8]] = (out[row[8]] || 0) + 1; return out; }, {});
  const active = customers.filter(row => row[10] === 'Active');
  const dailyLitres = active.reduce((sum, row) => sum + numeric_(row[6]), 0);
  const potentialDailyRevenue = active.reduce((sum, row) => sum + numeric_(row[6]) * numeric_(row[7]), 0);
  const outstanding = payments.reduce((sum, row) => sum + numeric_(row[9]), 0);
  const collected = payments.reduce((sum, row) => sum + numeric_(row[8]), 0);
  const issued = bottles.reduce((sum, row) => sum + numeric_(row[4]), 0);
  const collectedBottles = bottles.reduce((sum, row) => sum + numeric_(row[5]), 0);
  const damaged = bottles.reduce((sum, row) => sum + numeric_(row[6]), 0);
  const missing = bottles.reduce((sum, row) => sum + numeric_(row[7]), 0);
  return {
    acquisition: {
      totalLeads: leads.length,
      newLeads: statuses.New || 0,
      contactedLeads: statuses.Contacted || 0,
      interestedLeads: statuses.Interested || 0,
      trialCustomers: (statuses['Trial Requested'] || 0) + (statuses['Trial Active'] || 0),
      convertedCustomers: statuses.Converted || 0,
      lostLeads: statuses.Lost || 0,
      conversionRate: leads.length ? (statuses.Converted || 0) / leads.length : 0
    },
    customers: {
      active: active.length,
      paused: customers.filter(row => row[10] === 'Paused').length,
      cancelled: customers.filter(row => row[10] === 'Cancelled').length,
      subscribedDailyLitres: dailyLitres,
      remainingCapacityLitres: Math.max(0, getAssumptions_().capacity - dailyLitres)
    },
    financial: {
      potentialDailyRevenue: potentialDailyRevenue,
      potentialMonthlyRevenue: potentialDailyRevenue * getAssumptions_().daysPerMonth,
      outstandingPayments: outstanding,
      collectedPayments: collected
    },
    operations: {
      totalBottlesIssued: issued,
      totalBottlesCollected: collectedBottles,
      outstandingBottles: issued - collectedBottles - damaged - missing,
      damagedBottles: damaged,
      pendingFollowUps: followUps.filter(row => row[9] === 'Pending').length
    }
  };
}

function getDailyDeliveryList(date) {
  const targetDate = parseDate_(date) || new Date();
  const customers = getRows_(getSheet_('Customers'));
  return customers.filter(row => row[10] === 'Active').map(row => ({
    deliveryDate: targetDate,
    customerId: row[0],
    customerName: row[2],
    mobileNumber: row[3],
    deliveryAddress: row[4],
    requiredQuantity: numeric_(row[6]),
    preferredDeliveryTime: row[9] || ''
  }));
}

function recordBottleMovement(data) {
  const input = data || {};
  const customerId = requiredText_(input.customerId, 'Customer ID', 40);
  const customer = getCustomer_(customerId);
  if (!customer) throw new Error('Customer not found: ' + customerId);
  const issued = nonNegativeNumber_(input.bottlesIssued, 'Bottles issued');
  const returned = nonNegativeNumber_(input.emptyBottlesCollected, 'Empty bottles collected');
  const damaged = nonNegativeNumber_(input.damagedBottles, 'Damaged bottles');
  const missing = nonNegativeNumber_(input.missingBottles, 'Missing bottles');
  const sheet = getSheet_('Bottle Tracking');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const balance = latestBottleBalance_(sheet, customerId) + issued - returned - damaged - missing;
    if (balance < 0) throw new Error('Bottle returns or losses exceed the customer balance.');
    const id = nextId_(sheet, 'BAM-B-', 1);
    appendObject_(sheet, {
      'Record ID': id,
      'Customer ID': customerId,
      'Customer Name': customer[2],
      'Date': parseDate_(input.date) || new Date(),
      'Bottles Issued': issued,
      'Empty Bottles Collected': returned,
      'Damaged Bottles': damaged,
      'Missing Bottles': missing,
      'Current Customer Bottle Balance': balance,
      'Notes': cleanText_(input.notes, 1000)
    });
    return { recordId: id, balance: balance };
  } finally {
    lock.releaseLock();
  }
}

function recordPayment(data) {
  const input = data || {};
  const customerId = requiredText_(input.customerId, 'Customer ID', 40);
  const customer = getCustomer_(customerId);
  if (!customer) throw new Error('Customer not found: ' + customerId);
  const quantity = positiveNumber_(input.quantity, 'Quantity', 10000);
  const price = input.pricePerLitre == null || input.pricePerLitre === '' ? (numeric_(customer[7]) || getAssumptions_().price) : positiveNumber_(input.pricePerLitre, 'Price per litre', 100000);
  const total = roundMoney_(quantity * price);
  const amountPaid = nonNegativeNumber_(input.amountPaid, 'Amount paid');
  if (amountPaid > total) throw new Error('Amount paid cannot exceed the transaction total.');
  const outstanding = roundMoney_(total - amountPaid);
  const status = outstanding <= 0 ? 'Paid' : (amountPaid > 0 ? 'Partially Paid' : 'Pending');
  const sheet = getSheet_('Payments');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const id = nextId_(sheet, 'BAM-P-', 1);
    appendObject_(sheet, {
      'Transaction ID': id,
      'Customer ID': customerId,
      'Customer Name': customer[2],
      'Billing Period': cleanText_(input.billingPeriod, 80),
      'Due Date': parseDate_(input.dueDate),
      'Quantity': quantity,
      'Price Per Litre': price,
      'Total Amount': total,
      'Amount Paid': amountPaid,
      'Outstanding Amount': outstanding,
      'Payment Date': amountPaid > 0 ? (parseDate_(input.paymentDate) || new Date()) : '',
      'Payment Method': cleanText_(input.paymentMethod, 50),
      'Payment Status': status,
      'Notes': cleanText_(input.notes, 1000)
    });
    return { transactionId: id, totalAmount: total, outstandingAmount: outstanding, paymentStatus: status };
  } finally {
    lock.releaseLock();
  }
}

function setupDashboard_() {
  const sheet = getSheet_('Dashboard');
  const existingAssumptions = sheet.getRange('E3:E5').getValues().flat();
  sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(protection => {
    if (protection.getDescription() === 'Dashboard formulas, avoid accidental edits') protection.remove();
  });
  sheet.clear();
  sheet.getRange('A1:B1').merge().setValue('Bhadra Agro Milk | Customer Management Dashboard');
  sheet.getRange('A1:B1').setBackground('#263D2C').setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(16);
  sheet.getRange('A2:B2').merge().setValue('Updated automatically from the records in the tabs below.');
  const rows = [
    ['Acquisition', 'Value'],
    ['Total leads', '=COUNTA(Leads!A2:A)'],
    ['New leads', '=COUNTIF(Leads!I2:I,"New")'],
    ['Contacted leads', '=COUNTIF(Leads!I2:I,"Contacted")'],
    ['Interested leads', '=COUNTIF(Leads!I2:I,"Interested")'],
    ['Trial customers', '=COUNTIF(Leads!I2:I,"Trial Requested")+COUNTIF(Leads!I2:I,"Trial Active")'],
    ['Converted customers', '=COUNTIF(Leads!I2:I,"Converted")'],
    ['Lost leads', '=COUNTIF(Leads!I2:I,"Lost")'],
    ['Conversion rate', '=IF(B4=0,0,B9/B4)'],
    ['', ''],
    ['Customers', 'Value'],
    ['Active customers', '=COUNTIF(Customers!K2:K,"Active")'],
    ['Paused customers', '=COUNTIF(Customers!K2:K,"Paused")'],
    ['Cancelled customers', '=COUNTIF(Customers!K2:K,"Cancelled")'],
    ['Subscribed daily litres', '=SUMIF(Customers!K2:K,"Active",Customers!G2:G)'],
    ['Remaining capacity (see assumptions)', '=MAX(0,$E$3-B17)'],
    ['', ''],
    ['Financial', 'Value'],
    ['Potential daily revenue', '=SUMPRODUCT((Customers!K2:K="Active")*Customers!G2:G*Customers!H2:H)'],
    ['Potential monthly revenue (see assumptions)', '=B21*$E$4'],
    ['Outstanding payments', '=SUM(Payments!J2:J)'],
    ['Total collected payments', '=SUM(Payments!I2:I)'],
    ['', ''],
    ['Operations', 'Value'],
    ['Total bottles issued', '=SUM(\'Bottle Tracking\'!E2:E)'],
    ['Total bottles collected', '=SUM(\'Bottle Tracking\'!F2:F)'],
    ['Outstanding bottles', '=B27-B28-SUM(\'Bottle Tracking\'!G2:G)-SUM(\'Bottle Tracking\'!H2:H)'],
    ['Damaged bottles', '=SUM(\'Bottle Tracking\'!G2:G)'],
    ['Pending follow-ups', '=COUNTIF(\'Follow-ups\'!J2:J,"Pending")']
  ];
  sheet.getRange(3, 1, rows.length, 2).setValues(rows);
  const capacity = Number(existingAssumptions[0]) > 0 ? Number(existingAssumptions[0]) : BAM.dailyCapacityLitres;
  const daysPerMonth = Number(existingAssumptions[1]) > 0 ? Number(existingAssumptions[1]) : 30;
  const defaultPrice = resolveDashboardPrice_(existingAssumptions[2]);
  sheet.getRange('D3:E5').setValues([
    ['Daily capacity (litres)', capacity],
    ['Days per reporting month', daysPerMonth],
    ['Default selling price per litre', defaultPrice]
  ]);
  sheet.getRange('D3:D5').setFontWeight('bold').setBackground('#E8EEE7');
  sheet.getRange('E3:E5').setBackground('#FFF4D6');
  sheet.getRange('E3:E5').setNotes([
    ['Source: user-provided project brief.'],
    ['Source: reporting convention for a monthly estimate.'],
    ['Source: user-provided project brief.']
  ]);
  sheet.getRange('E5').setNumberFormat('₹#,##0.00');
  sheet.setColumnWidth(4, 240);
  sheet.setColumnWidth(5, 150);
  sheet.getRange('B11').setNumberFormat('0.0%');
  sheet.getRange('B21:B24').setNumberFormat('₹#,##0.00');
  sheet.setColumnWidth(1, 280);
  sheet.setColumnWidth(2, 150);
  sheet.setFrozenRows(3);
  [3, 13, 20, 26].forEach(row => sheet.getRange(row, 1, 1, 2).setBackground('#E8EEE7').setFontWeight('bold'));
  sheet.getRange('A1:B31').setVerticalAlignment('middle');
  sheet.getRange('A1:B31').setWrap(true);
  const protection = sheet.protect();
  protection.setDescription('Dashboard formulas, avoid accidental edits');
  protection.setWarningOnly(true);
}

/** Migrate the historical default, while preserving any other valid configured price. */
function resolveDashboardPrice_(existingValue) {
  const existingPrice = Number(existingValue);
  if (!Number.isFinite(existingPrice) || existingPrice <= 0 || existingPrice === 65) return BAM.pricePerLitre;
  return existingPrice;
}

function styleDataSheet_(sheet, columnCount) {
  sheet.setFrozenRows(1);
  sheet.setRowHeight(1, 36);
  sheet.getRange(1, 1, 1, columnCount).setBackground('#263D2C').setFontColor('#FFFFFF').setFontWeight('bold').setWrap(true).setVerticalAlignment('middle');
  sheet.setColumnWidths(1, columnCount, 150);
  if (!sheet.getFilter()) sheet.getRange(1, 1, sheet.getMaxRows(), columnCount).createFilter();
  const header = BAM.headers[sheet.getName()];
  const dateNames = ['Created At', 'Last Contacted At', 'Next Follow-up Date', 'Contact Date', 'Subscription Start Date', 'Delivery Date', 'Due Date', 'Payment Date', 'Date'];
  header.forEach((name, index) => {
    const col = index + 1;
    if (dateNames.includes(name)) sheet.getRange(2, col, sheet.getMaxRows() - 1, 1).setNumberFormat('dd-mmm-yyyy');
    if (['Daily Milk Requirement (Litres)', 'Daily Milk Quantity', 'Required Quantity', 'Delivered Quantity', 'Quantity'].includes(name)) sheet.getRange(2, col, sheet.getMaxRows() - 1, 1).setNumberFormat('0.0#');
    if (['Selling Price Per Litre', 'Price Per Litre', 'Total Amount', 'Amount Paid', 'Outstanding Amount', 'Bottle Deposit'].includes(name)) sheet.getRange(2, col, sheet.getMaxRows() - 1, 1).setNumberFormat('₹#,##0.00');
  });
}

function setupValidations_() {
  const lead = getSheet_('Leads');
  setListValidation_(lead, 8, BAM.leadSources);
  setListValidation_(lead, 9, BAM.leadStatuses);
  const follow = getSheet_('Follow-ups');
  setListValidation_(follow, 6, ['Phone', 'WhatsApp', 'In Person', 'Website']);
  setListValidation_(follow, 10, ['Pending', 'Completed', 'Cancelled']);
  setListValidation_(getSheet_('Customers'), 11, BAM.customerStatuses);
  setListValidation_(getSheet_('Delivery'), 8, BAM.deliveryStatuses);
  setListValidation_(getSheet_('Payments'), 12, ['Cash', 'UPI', 'Bank Transfer', 'Other']);
  setListValidation_(getSheet_('Payments'), 13, BAM.paymentStatuses);
}

function setupConditionalFormatting_() {
  const lead = getSheet_('Leads');
  lead.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($K2<>"",$K2<TODAY(),$I2<>"Converted",$I2<>"Lost")').setBackground('#FCE8E6').setFontColor('#9C1C13').setRanges([lead.getRange('K2:K1000')]).build()
  ]);
  const payments = getSheet_('Payments');
  payments.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($E2<>"",$E2<TODAY(),$J2>0)').setBackground('#FCE8E6').setFontColor('#9C1C13').setRanges([payments.getRange('E2:E1000'), payments.getRange('J2:J1000')]).build()
  ]);
}

function getAssumptions_() {
  const dashboard = getSheet_('Dashboard');
  const values = dashboard.getRange('E3:E5').getValues().flat();
  return {
    capacity: numeric_(values[0]) || BAM.dailyCapacityLitres,
    daysPerMonth: numeric_(values[1]) || 30,
    price: numeric_(values[2]) || BAM.pricePerLitre
  };
}

function setListValidation_(sheet, column, values) {
  const rule = SpreadsheetApp.newDataValidation().requireValueInList(values, true).setAllowInvalid(false).build();
  sheet.getRange(2, column, sheet.getMaxRows() - 1, 1).setDataValidation(rule);
}

function validateWebsiteLead_(data) {
  const name = requiredText_(data.name, 'Name', 120);
  const phone = normalizePhone_(requiredText_(data.phone, 'Mobile number', 30));
  const address = requiredText_(data.address, 'Address', 500);
  const quantityChoice = String(data.quantity || '').trim();
  let quantity = Number(data.dailyMilkRequirementLitres || (quantityChoice === 'more' ? data.quantityMoreLitres : quantityChoice));
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > BAM.dailyCapacityLitres) throw new Error('Enter a valid daily milk quantity up to 100 litres.');
  if (quantityChoice === 'more' && quantity <= 2) throw new Error('Enter an exact quantity greater than 2 litres.');
  // Keep the additions optional for older form clients; any value supplied must match the current form options.
  const deliveryPeriod = cleanText_(data.preferredDeliveryPeriod, 20);
  if (deliveryPeriod && !['Morning', 'Evening'].includes(deliveryPeriod)) throw new Error('Choose morning or evening delivery.');
  const trialInterest = cleanText_(data.trialInterest, 10);
  if (trialInterest && !['Yes', 'No'].includes(trialInterest)) throw new Error('Choose yes or no for the trial question.');
  return {
    name: name,
    phone: phone,
    address: address,
    area: cleanText_(data.area, 120),
    quantity: quantity,
    deliveryPeriod: deliveryPeriod,
    trialInterest: trialInterest,
    message: cleanMessage_(data.message)
  };
}

function validateManualLead_(data) {
  return {
    name: requiredText_(data.name, 'Name', 120),
    phone: normalizePhone_(requiredText_(data.phone, 'Mobile number', 30)),
    address: requiredText_(data.address, 'Address', 500),
    area: cleanText_(data.area, 120),
    quantity: positiveNumber_(data.quantity, 'Daily milk requirement', BAM.dailyCapacityLitres),
    source: BAM.leadSources.includes(data.source) ? data.source : 'Other',
    notes: cleanText_(data.notes, 1000),
    assignedTo: cleanText_(data.assignedTo, 120)
  };
}

function saveWebsiteLead_(lead) {
  const sheet = getSheet_('Leads');
  const existingRow = findRow_(sheet, 4, lead.phone);
  if (existingRow) {
    const existing = sheet.getRange(existingRow, 1, 1, BAM.headers.Leads.length).getValues()[0];
    sheet.getRange(existingRow, 3, 1, 5).setValues([[lead.name, lead.phone, lead.address, lead.area, lead.quantity]]);
    const followSheet = getSheet_('Follow-ups');
    const followId = nextId_(followSheet, 'BAM-F-', 1);
    appendObject_(followSheet, {
      'Follow-up ID': followId,
      'Lead ID': existing[0],
      'Customer Name': lead.name,
      'Mobile Number': lead.phone,
      'Contact Date': new Date(),
      'Contact Method': 'Website',
      'Discussion Notes': websiteLeadNotes_(lead, true),
      'Outcome': 'Repeat enquiry received',
      'Follow-up Status': 'Pending',
      'Created At': new Date()
    });
    return existing[0];
  }
  const id = nextId_(sheet, 'BAM-L-', 1);
  appendObject_(sheet, {
    'Lead ID': id,
    'Created At': new Date(),
    'Customer Name': lead.name,
    'Mobile Number': lead.phone,
    'Address': lead.address,
    'Area': lead.area,
    'Daily Milk Requirement (Litres)': lead.quantity,
    'Lead Source': 'Website',
    'Lead Status': 'New',
    'Notes': websiteLeadNotes_(lead, false)
  });
  return id;
}

function websiteLeadNotes_(lead, repeat) {
  const details = [];
  if (repeat) details.push('Repeat website enquiry');
  details.push(lead.quantity + ' L/day');
  if (lead.deliveryPeriod) details.push('Preferred delivery: ' + lead.deliveryPeriod);
  if (lead.trialInterest) details.push('Interested in paid 3-day trial: ' + lead.trialInterest);
  if (lead.message) details.push('Message: ' + lead.message);
  details.push('Address: ' + lead.address);
  return cleanText_(details.join('. '), 2000);
}

function cleanMessage_(value) {
  return cleanText_(value, 1000).replace(/\s+/g, ' ').trim();
}

function submissionResponse_(success, requestId, message) {
  const result = JSON.stringify({ type: 'BAM_ENQUIRY_RESULT', success: success, requestId: requestId, message: message }).replace(/</g, '\\u003c');
  return HtmlService.createHtmlOutput('<!doctype html><meta charset="utf-8"><script>top.postMessage(' + result + ', "*");</script>')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function parseRequest_(e) {
  const data = Object.assign({}, (e && e.parameter) || {});
  const body = e && e.postData && e.postData.contents;
  if (body && String(e.postData.type || '').indexOf('application/json') >= 0) {
    try { Object.assign(data, JSON.parse(body)); } catch (error) { throw new Error('Request data is not valid JSON.'); }
  }
  return data;
}

function getSpreadsheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Spreadsheet is not configured. Run initializeSystem first.');
  return ss;
}
function getSheet_(name) {
  const sheet = getSpreadsheet_().getSheetByName(name);
  if (!sheet) throw new Error('Missing sheet: ' + name + '. Run initializeSystem first.');
  return sheet;
}
function getRows_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
}
function appendObject_(sheet, values) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const row = headers.map(header => Object.prototype.hasOwnProperty.call(values, header) ? values[header] : '');
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length).setValues([row]);
}
function nextId_(sheet, prefix, column) {
  const lastRow = sheet.getLastRow();
  let max = 0;
  if (lastRow >= 2) {
    sheet.getRange(2, column, lastRow - 1, 1).getDisplayValues().flat().forEach(value => {
      const match = String(value).match(/(\d+)$/);
      if (match) max = Math.max(max, Number(match[1]));
    });
  }
  return prefix + String(max + 1).padStart(4, '0');
}
function findRow_(sheet, column, value) {
  if (sheet.getLastRow() < 2) return 0;
  const values = sheet.getRange(2, column, sheet.getLastRow() - 1, 1).getDisplayValues();
  const target = String(value).trim();
  const index = values.findIndex(row => String(row[0]).trim() === target);
  return index < 0 ? 0 : index + 2;
}
function getLead_(leadId) {
  const sheet = getSheet_('Leads');
  const row = findRow_(sheet, 1, leadId);
  if (!row) return null;
  const values = sheet.getRange(row, 1, 1, BAM.headers.Leads.length).getValues()[0];
  return { id: values[0], name: values[2], phone: values[3] };
}
function getCustomer_(customerId) {
  const sheet = getSheet_('Customers');
  const row = findRow_(sheet, 1, customerId);
  return row ? sheet.getRange(row, 1, 1, BAM.headers.Customers.length).getValues()[0] : null;
}
function latestBottleBalance_(sheet, customerId) {
  const rows = getRows_(sheet);
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i][1] === customerId) return numeric_(rows[i][8]);
  return 0;
}
function normalizePhone_(value) {
  let digits = String(value).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length !== 10 || !/^[6-9]/.test(digits)) throw new Error('Enter a valid 10-digit Indian mobile number.');
  return '+91' + digits;
}
function requiredText_(value, label, max) {
  const text = cleanText_(value, max);
  if (!text) throw new Error(label + ' is required.');
  return text;
}
function cleanText_(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || 500);
}
function positiveNumber_(value, label, max) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || (max && n > max)) throw new Error(label + ' must be greater than 0' + (max ? ' and no more than ' + max : '') + '.');
  return n;
}
function nonNegativeNumber_(value, label) {
  if (value === '' || value == null) return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(label + ' must be 0 or greater.');
  return n;
}
function numeric_(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
function parseDate_(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
function roundMoney_(value) { return Math.round((value + Number.EPSILON) * 100) / 100; }
function userFacingError_(error) {
  const message = String(error && error.message || 'The enquiry could not be saved.');
  return message.length > 200 ? 'The enquiry could not be saved. Please check the form and try again.' : message;
}
function logError_(where, error, data) {
  console.error(JSON.stringify({ where: where, message: String(error && error.stack || error), request: { phone: data && data.phone ? '[redacted]' : undefined } }));
}
