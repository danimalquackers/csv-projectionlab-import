# csv-projectionlab-import

A Node.js CLI tool that converts CSV account balance exports into a [ProjectionLab](https://app.projectionlab.com) Plugin API script. Paste the generated script into the ProjectionLab browser console to import current account balances.

## CSV Format

The tool expects a CSV with at least three columns:

| Column    | Description                       | Example        |
|-----------|-----------------------------------|----------------|
| `Date`    | Balance date (optional)           | `2024-03-21`   |
| `Balance` | Account balance                   | `12345.67`     |
| `Account` | Account name (must match mapping) | `Roth IRA`     |

> Column names can be overridden with `--date-field`, `--balance-field`, and `--account-field` if your CSV file uses different headers. If multiple entries exist for the same account, the chronologically newest entry wins. If dates are missing or tie, the later entry in the file wins.

## Prerequisites

- [Node.js](https://nodejs.org/) 18 or newer
- A ProjectionLab account with **Plugins enabled** (Settings → Plugins → Enable Plugins)
- Your ProjectionLab **Plugin API Key** (Settings → Plugins → Plugin API Key)

## Installation

```bash
git clone <this-repo>
cd csv-projectionlab-import
npm install
```

## Quick Start

### 1. Find your ProjectionLab Account IDs

You can use the built-in `--list-accounts` flag to discover your account IDs:

```bash
node index.js --list-accounts --key YOUR_API_KEY
```

This will output a browser console script. Paste it into ProjectionLab to see a table of your accounts and a JSON mapping snippet.

### 2. Create your account mapping file

Edit `accounts.json` to map each CSV account name to its ProjectionLab account ID:

```json
{
  "Roth IRA": "24b7048f-5e31-4909-811e-b0a674f14bcc",
  "401k": "a7cc5c7b-c375-480f-90a6-1be536582887",
  "Visa Card": "-b460d34f-8c40-4c2d-9303-a0a3f3a4b180"
}
```

- **Debt Accounts**: Prefix the ID with `-`. The tool will update the correct account field since it differs from assets.
- **Ignoring Accounts**: Map an account to `"skip"`, `"ignore"`, or `"manual"` to silently exclude it.

### 3. Run the tool

```bash
node index.js \
  --input Balances.csv \
  --mapping accounts.json \
  --key YOUR_API_KEY
```

### 4. Paste into ProjectionLab

1. Open [app.projectionlab.com](https://app.projectionlab.com) in your browser.
2. Press **F12** to open the developer console.
3. Paste the generated JavaScript and press **Enter**.

## CLI Reference

```
Usage: csv-projectionlab-import [options]

Options:
  -i, --input <file>          Path to the input CSV file
  -m, --mapping <file>        Path to the JSON account mapping
  -k, --key [apiKey]          ProjectionLab Plugin API key
  -o, --output <file>         Write script to file (default: stdout)
  --list-accounts             Generate script to list PL accounts
  --pretty                    Output human-readable (indented) JSON
  --date-field <name>         CSV column name for dates          [default: Date]
  --balance-field <name>      CSV column name for balances       [default: Balance]
  --account-field <name>      CSV column name for account names  [default: Account]
  -V, --version               Print version number
  -h, --help                  Show help
```

## API Key: Environment Variable

Instead of passing `--key` every time, set the `PROJECTIONLAB_API_KEY` environment variable:

```bash
export PROJECTIONLAB_API_KEY="your-api-key-here"
node index.js --input Balances.csv --mapping accounts.json
```

Or inline:

```bash
PROJECTIONLAB_API_KEY="your-api-key" node index.js -i Balances.csv -m accounts.json
```

## How It Works

1. **Parse CSV** — Identifies the chronologically most recent balance/amount for each account. If the date is missing or ties, the entry appearing latest in the file wins.
2. **Apply mapping** — Translates CSV names to PL IDs. Applies debt logic (prefix `-`).
3. **Absolute Values** — All values are converted to absolute (positive) numbers as required by ProjectionLab.
4. **Generate script** — Creates a snippet calling `window.projectionlabPluginAPI.updateAccount()` for each mapped account.

### Example Output

```js
// ProjectionLab Account Balance Import
(async () => {
  const apiKey = "your-api-key";

  // Roth IRA (balance: 54321)
  await window.projectionlabPluginAPI.updateAccount("abc123def456", { "balance": 54321 }, { key: apiKey });

  // BECU Visa (amount: 1234.56)
  await window.projectionlabPluginAPI.updateAccount("bd796e54-...", { "amount": 1234.56 }, { key: apiKey });

  console.log('✅ Import complete: updated 2 account(s).');
})();
```

## References & Acknowledgments

- **Inspiration**: This project was inspired by [georgeck/projectionlab-monarchmoney-import](https://github.com/georgeck/projectionlab-monarchmoney-import).
- **API Documentation**: [ProjectionLab Plugin API (`.updateAccount`)](https://app.projectionlab.com/docs/module-PluginAPI.html#.updateAccount)

---

**AI Disclosure**: This tool and its documentation were generated with the assistance of an AI coding assistant.

## License

MIT

