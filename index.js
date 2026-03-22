#!/usr/bin/env node
'use strict';

/**
 * csv-projectionlab-import
 *
 * Converts a CSV file with historical account balances into a ProjectionLab
 * Plugin API script that can be pasted into the browser console.
 *
 * CSV format expected:
 *   Date,Balance,Account
 *   2024-01-01,10000.00,My Checking
 *   ...
 */

const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');
const { program } = require('commander');

// ---------------------------------------------------------------------------
// CLI Setup
// ---------------------------------------------------------------------------

program
    .name('csv-projectionlab-import')
    .description(
        'Convert a CSV of account balances into a ProjectionLab Plugin API browser console script.'
    )
    .version('1.0.0')
    .option(
        '-i, --input <file>',
        'Path to the input CSV file (columns: Date, Balance, Account)'
    )
    .option(
        '-m, --mapping <file>',
        'Path to the JSON account mapping file (CSV account name → ProjectionLab account ID)'
    )
    .option(
        '-k, --key [apiKey]',
        'ProjectionLab Plugin API key (can also be set via PROJECTIONLAB_API_KEY env var)'
    )
    .option(
        '-o, --output <file>',
        'Write the generated script to a file instead of stdout'
    )
    .option(
        '--list-accounts',
        'Generate a browser console snippet that lists all ProjectionLab accounts and their IDs',
        false
    )
    .option(
        '--pretty',
        'Output human-readable (indented) JSON in the generated script (default: minified)',
        false
    )
    .option(
        '--date-field <name>',
        'Name of the date column in the CSV',
        'Date'
    )
    .option(
        '--balance-field <name>',
        'Name of the balance column in the CSV',
        'Balance'
    )
    .option(
        '--account-field <name>',
        'Name of the account column in the CSV',
        'Account'
    );

program.parse(process.argv);
const opts = program.opts();

// ---------------------------------------------------------------------------
// Resolve API key (flag > env var)
// ---------------------------------------------------------------------------

const apiKey = (typeof opts.key === 'string' ? opts.key : '') || process.env.PROJECTIONLAB_API_KEY || '';

if (!apiKey) {
    console.error(
        'Error: ProjectionLab API key is required.\n' +
        'Provide it with --key <apiKey> or set the PROJECTIONLAB_API_KEY environment variable.'
    );
    process.exit(1);
}

// ---------------------------------------------------------------------------
// --list-accounts mode: generate a console snippet to discover account IDs
// ---------------------------------------------------------------------------

if (opts.listAccounts) {
    const listScript = [
        `// ProjectionLab Account Listing`,
        `// Paste this into the ProjectionLab browser console (app.projectionlab.com).`,
        `// It will print a table of all accounts with their IDs, and log a JSON mapping`,
        `// snippet you can use as a starting point for your accounts.json mapping file.`,
        `(async () => {`,
        `  const data = await window.projectionlabPluginAPI.exportData({ key: ${JSON.stringify(apiKey)} });`,
        `  const allAccounts = Object.entries(data.today || {}).flatMap(([groupName, items]) => `,
        `    Array.isArray(items) ? items.map(a => ({ ...a, isDebt: groupName === 'debts' })) : []`,
        `  ).filter(a => a && a.id);`,
        `  console.table(allAccounts.map(a => ({ name: a.name, id: a.id, type: a.type, isDebt: a.isDebt })));`,
        `  const mapping = Object.fromEntries(allAccounts.map(a => [a.name, (a.isDebt ? '-' : '') + a.id]));`,
        `  console.log('\\n// accounts.json mapping (copy into your mapping file):');`,
        `  console.log(JSON.stringify(mapping, null, 2));`,
        `})();`,
    ].join('\n');

    if (opts.output) {
        const outPath = path.resolve(opts.output);
        fs.writeFileSync(outPath, listScript, 'utf8');

        process.stderr.write(`Account listing script written to: ${outPath}\n`);
    } else {
        process.stdout.write(listScript + '\n');
    }

    process.exit(0);
}

// ---------------------------------------------------------------------------
// Import mode: validate that -i and -m are provided
// ---------------------------------------------------------------------------

if (!opts.input || !opts.mapping) {
    console.error('Error: --input <file> and --mapping <file> are required.');

    process.exit(1);
}

// ---------------------------------------------------------------------------
// Load and validate the account mapping
// ---------------------------------------------------------------------------

const mappingPath = path.resolve(opts.mapping);
if (!fs.existsSync(mappingPath)) {
    console.error(`Error: Mapping file not found: ${mappingPath}`);

    process.exit(1);
}

let mapping;
try {
    const raw = fs.readFileSync(mappingPath, 'utf8');
    mapping = JSON.parse(raw);
} catch (err) {
    console.error(`Error: Failed to parse mapping file: ${err.message}`);
    process.exit(1);
}

// Strip internal comment keys (prefixed with _)
mapping = Object.fromEntries(
    Object.entries(mapping).filter(([k]) => !k.startsWith('_'))
);

// ---------------------------------------------------------------------------
// Parse the CSV
// ---------------------------------------------------------------------------

const recordsPath = path.resolve(opts.input);
if (!fs.existsSync(recordsPath)) {
    console.error(`Error: Input CSV file not found: ${recordsPath}`);
    process.exit(1);
}

let records;
try {
    const csvContent = fs.readFileSync(recordsPath, 'utf8');

    records = parse(csvContent, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        bom: true, // handle BOM if present
    });
} catch (err) {
    console.error(`Error: Failed to parse CSV: ${err.message}`);

    process.exit(1);
}

const dateField = opts.dateField;
const balanceField = opts.balanceField;
const accountField = opts.accountField;

// Validate that the expected columns exist
if (records.length > 0) {
    const firstRow = records[0];
    for (const col of [balanceField, accountField]) {
        if (!(col in firstRow)) {
            console.error(
                `Error: Column "${col}" not found in CSV. ` +
                `Available columns: ${Object.keys(firstRow).join(', ')}\n` +
                `Use --date-field, --balance-field, --account-field to override column names.`
            );

            process.exit(1);
        }
    }
}

// ---------------------------------------------------------------------------
// Group records by account
//
// historicalBalances format expected by ProjectionLab:
//   [{ balance: number }, ...]
//
// We keep the last seen balance for each account
// ---------------------------------------------------------------------------

/**
 * @typedef {{ balance: number }} BalanceEntry
 * @type {Map<string, number>}  accountName → balance
 */
const accountData = new Map();

/**
 * @type {Map<string, number>} accountName → Date timestamp (ms)
 */
const accountDates = new Map();

/**
 * @type {Map<string, { plAccountId: string, isDebt: boolean }>}
 */
const accountMeta = new Map();
let unmappedAccounts = new Set();

for (const row of records) {
    const accountName = row[accountField];
    const balanceRaw = row[balanceField];
    const dateRaw = row[dateField];

    if (!accountName || balanceRaw === undefined || balanceRaw === '') {
        continue; // skip incomplete rows
    }

    // Force absolute value
    const balance = Math.abs(parseFloat(balanceRaw));
    if (isNaN(balance)) {
        process.stderr.write(`Warning: Could not parse balance "${balanceRaw}" on row for ${accountName}, skipping.\n`);

        continue;
    }

    // Check if no mapping exists for this account
    if (!(accountName in mapping)) {
        unmappedAccounts.add(accountName);

        continue;
    }

    const rawId = mapping[accountName];

    // Silently skip accounts
    if (['ignore', 'manual', 'skip'].includes(rawId) ||
        !rawId || rawId.trim() === '') {
        continue;
    }

    // A leading '-' on the ID marks this as a debt account (uses 'amount' instead of 'balance')
    const isDebt = rawId.startsWith('-');
    const plAccountId = isDebt ? rawId.slice(1) : rawId;

    // Ensure we keep the chronologically latest balance.
    // Default to timestamp 0 if the date field is missing or unparseable.
    const dateMs = dateRaw ? (Date.parse(dateRaw) || 0) : 0;
    const existingDateMs = accountDates.get(accountName);

    // If we have an existing entry and the new row is strictly older, skip it.
    // If they have the same timestamp (e.g. both 0), the later row wins (>= logic).
    if (existingDateMs !== undefined && dateMs < existingDateMs) {
        continue; // Skip this older entry
    }

    accountMeta.set(accountName, { plAccountId, isDebt });
    accountData.set(accountName, balance);
    accountDates.set(accountName, dateMs);
}

if (unmappedAccounts.size > 0) {
    process.stderr.write(
        `Warning: The following accounts appear in the CSV but are not in the mapping file and will be skipped:\n` +
        [...unmappedAccounts].map((a) => `  - "${a}"`).join('\n') + '\n'
    );
}

if (accountData.size === 0) {
    console.error('Error: No accounts with valid mappings were found in the CSV. Nothing to import.');

    process.exit(1);
}

// ---------------------------------------------------------------------------
// Build the console script
// ---------------------------------------------------------------------------

const accountEntries = [...accountData.entries()];

// Collect script lines
const lines = [];

lines.push(`// ProjectionLab Account Balance Import`);
lines.push(`// Generated by csv-projectionlab-import on ${new Date().toISOString()}`);
lines.push(`// Source CSV: ${path.basename(recordsPath)}`);
lines.push(`// Accounts: ${accountEntries.length}`);
lines.push(``);
lines.push(`(async () => {`);
lines.push(`  const apiKey = ${JSON.stringify(apiKey)};`);
lines.push(``);

// Add account balances to the script
for (const [accountName, balance] of accountEntries) {
    const { plAccountId, isDebt } = accountMeta.get(accountName);
    const balanceKey = isDebt ? 'amount' : 'balance';
    const data = { [balanceKey]: balance };

    const dataJson = opts.pretty
        ? JSON.stringify(data, null, 2)
            .split('\n')
            .map((l, i) => (i === 0 ? '    ' + l : '    ' + l))
            .join('\n')
        : JSON.stringify(data);

    if (opts.pretty) {
        lines.push(`  // ${accountName} (${balanceKey}: ${balance})`);
        lines.push(`  await window.projectionlabPluginAPI.updateAccount(`);
        lines.push(`    ${JSON.stringify(plAccountId)},`);
        lines.push(`${dataJson},`);
        lines.push(`    { key: apiKey }`);
        lines.push(`  );`);
        lines.push(``);
    } else {
        lines.push(
            `  await window.projectionlabPluginAPI.updateAccount(${JSON.stringify(plAccountId)},${dataJson},{key:apiKey}); // ${accountName}`
        );
    }
}

lines.push(
    `  console.log('✅ Import complete: updated ${accountEntries.length} account(s).');`
);
lines.push(`})();`);

const script = lines.join('\n');

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

if (opts.output) {
    const outPath = path.resolve(opts.output);
    fs.writeFileSync(outPath, script, 'utf8');

    process.stderr.write(`Script written to: ${outPath}\n`);
    process.stderr.write(`Paste the contents into the ProjectionLab browser console to import.\n`);
} else {
    process.stdout.write(script + '\n');
}
