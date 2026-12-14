const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

class Element {
  constructor() {
    this.children = [];
    this.value = "";
    this.textContent = "";
    this.style = {};
    this.classList = { toggle() {} };
  }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); }
  replaceChildren(...children) {
    this.children = children;
    this.value = children[0]?.value || "";
  }
  add(option) { this.children.push(option); }
  addEventListener() {}
  setAttribute() {}
  get options() { return this.children; }
  get selectedOptions() { return this.children.filter(option => option.value === this.value); }
}

class Option {
  constructor(text, value) { this.textContent = text; this.value = value; }
}

function setup(rows, accounts, activity = []) {
  const elements = new Map();
  const calls = [];
  const document = {
    addEventListener() {},
    createElement() { return new Element(); },
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element());
      return elements.get(id);
    }
  };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "owner" } }, error: null }) },
    from(table) {
      let owner;
      const query = {
        select() { return this; },
        eq(field, value) { assert.equal(field, "user_id"); owner = value; return this; },
        order() { return this; },
        async range(start, end) {
          calls.push({ table, owner, start, end });
          const data = table === "money_transactions" ? rows : table === "money_accounts" ? accounts : activity;
          return { data: data.slice(start, end + 1), error: null };
        }
      };
      return query;
    }
  };
  const context = vm.createContext({
    document, Option, window: { seshat: { supabase: client } },
    localStorage: { getItem() { return null; } },
    console, alert() {}, confirm() { return true; }
  });
  const html = fs.readFileSync("index.html", "utf8");
  vm.runInContext(html.match(/<script>\s*([\s\S]*?)<\/script>/)[1], context);
  document.getElementById("transactionPeriodFilter").value = "all";
  document.getElementById("reportPeriodSelect").value = "all";
  return { context, document, calls, client };
}

const accounts = [{ id: 1, name: "Chequing <main>" }, { id: 2, name: "Card" }, { id: 3, name: "Savings" }];
const rows = [
  { id: 1, account_id: 1, description: "Market", amount: -50, category: "Groceries", transaction_date: "2026-01-03" },
  { id: 2, account_id: 2, description: "Fuel", amount: -20, category: "Groceries", transaction_date: "2026-01-03" },
  { id: 3, account_id: 1, description: "Pay", amount: 100, category: "Income", transaction_date: "2026-01-04" },
  { id: 4, account_id: null, description: "Cash", amount: -10, category: "Other", transaction_date: "2026-01-04" },
  { id: 5, account_id: 99, description: "Old income", amount: 15, category: "Income", transaction_date: "2025-01-01" }
];

test("new transaction categories offer Gasoline rather than Fuel", () => {
  const { context } = setup([], []);
  const markup = context.transactionFormMarkup("", null, ["Gasoline"]);
  assert.match(markup, />Gasoline<\/option>/);
  assert.doesNotMatch(markup, />Fuel<\/option>/);
  assert.equal((markup.match(/>Gasoline<\/option>/g) || []).length, 1);
});

test("transactions show current account names and filter by account, including unavailable accounts", async () => {
  const { context, document } = setup(rows, accounts);
  await context.loadTransactions();
  const list = document.getElementById("transactionsList");
  assert.match(list.children[0].children[0].children[1].textContent, /Chequing <main>/);
  assert.match(list.children[3].children[0].children[1].textContent, /Unassigned account/);
  assert.match(list.children[4].children[0].children[1].textContent, /Account unavailable \(#99\)/);
  const filter = document.getElementById("transactionAccountFilter");
  assert.ok(filter.options.some(option => option.value === "account:3"));
  filter.value = "account:1";
  context.renderTransactions();
  assert.deepEqual(list.children.map(item => item.children[0].children[0].textContent), ["Market", "Pay"]);
  filter.value = "unassigned";
  context.renderTransactions();
  assert.equal(list.children[0].children[0].children[0].textContent, "Cash");
});

test("transactions show the latest recorded change without guessing older balances", async () => {
  const activity = [
    { transaction_id: 1, kind: "transaction_edited", accounts: [
      { name: "Chequing <main>", before: 100, after: 150 },
      { name: "Card", before: -20, after: -70 }
    ] },
    { transaction_id: 1, kind: "transaction_created", accounts: [{ name: "Old", before: 200, after: 150 }] },
    { transaction_id: 2, kind: "transaction_created", accounts: [{ name: "Card", before: 0, after: -20 }] },
    { kind: "transaction_created", accounts: [{ name: "Unlinked", before: 5, after: 0 }] }
  ];
  const { context, document } = setup(rows, accounts, activity);
  await context.loadTransactions();
  const list = document.getElementById("transactionsList");
  assert.match(list.children[0].children[0].children[2].textContent, /Latest edit · Chequing <main>: \$100\.00 → \$150\.00/);
  assert.match(list.children[0].children[0].children[3].textContent, /Card: -\$20\.00 → -\$70\.00/);
  assert.match(list.children[1].children[0].children[2].textContent, /When created · Card: \$0\.00 → -\$20\.00/);
  assert.match(list.children[2].children[0].children[2].textContent, /unavailable/);
  document.getElementById("transactionAccountFilter").value = "account:2";
  context.renderTransactions();
  assert.equal(list.children.length, 1);
  assert.match(list.children[0].children[0].children[2].textContent, /When created/);
});

test("reports combine filters, account spending, and income without adding income to spending", async () => {
  const { context, document } = setup(rows, accounts);
  await context.loadReports();
  const get = id => document.getElementById(id);
  assert.equal(get("reportTotalSpent").textContent, "$80.00");
  assert.equal(get("reportTransactions").children.length, 5);
  assert.equal(get("reportAccountBreakdown").children.length, 3);
  assert.ok(get("reportPeriodSelect").options.some(option => option.value === "month:2025-01"));
  get("reportAccountSelect").value = "account:1";
  context.renderReports();
  assert.equal(get("reportTotalSpent").textContent, "$50.00");
  assert.equal(get("reportTransactions").children.length, 2);
  assert.match(get("reportPeriodLabel").textContent, /Chequing <main>/);
  get("reportCategorySelect").value = "income";
  context.renderReports();
  assert.equal(get("reportTotalSpent").textContent, "$0.00");
  assert.equal(get("reportExpenseCount").textContent, "0");
  assert.equal(get("reportTransactions").children[0].children[0].children[0].textContent, "Pay");
  assert.match(get("reportAccountBreakdown").children[0].textContent, /No spending/);
});

test("loads all pages and clears account information when signed out", async () => {
  const manyRows = Array.from({ length: 501 }, (_, id) => ({ ...rows[0], id }));
  const { context, document, calls } = setup(manyRows, accounts);
  await context.loadReports();
  assert.deepEqual(calls.filter(call => call.table === "money_transactions").map(call => call.start), [0, 500]);
  assert.ok(calls.every(call => call.owner === "owner"));
  assert.equal(document.getElementById("reportExpenseCount").textContent, "501");
  context.showSignedOut("Signed out");
  assert.equal(document.getElementById("reportTransactions").children.length, 0);
  assert.deepEqual(document.getElementById("reportAccountSelect").options.map(option => option.textContent), ["All accounts"]);
  assert.equal(document.getElementById("reportPeriodLabel").textContent, "");
});

test("refresh preserves the selected account and uses its updated name", async () => {
  const updatedAccounts = accounts.map(account => ({ ...account }));
  const { context, document } = setup(rows, updatedAccounts);
  await context.loadReports();
  document.getElementById("reportAccountSelect").value = "account:1";
  updatedAccounts[0].name = "Renamed";
  await context.loadReports();
  assert.equal(document.getElementById("reportAccountSelect").value, "account:1");
  assert.match(document.getElementById("reportPeriodLabel").textContent, /Renamed/);
  assert.equal(document.getElementById("reportTotalSpent").textContent, "$50.00");
});

test("load errors are surfaced and late data cannot reappear after sign-out", async () => {
  const { context, document, client } = setup(rows, accounts);
  const from = client.from;
  client.from = table => {
    const query = from(table);
    if (table === "money_accounts") query.range = async () => ({ data: null, error: new Error("Accounts unavailable") });
    return query;
  };
  await assert.rejects(context.loadReports(), /Accounts unavailable/);

  let release;
  client.from = table => {
    const query = from(table);
    if (table === "money_transactions") {
      const range = query.range;
      query.range = (start, end) => new Promise(resolve => {
        release = async () => resolve(await range(start, end));
      });
    }
    return query;
  };
  const pending = context.loadReports();
  await new Promise(resolve => setImmediate(resolve));
  vm.runInContext("authRevision++", context);
  context.showSignedOut("Signed out");
  await release();
  await pending;
  assert.equal(document.getElementById("reportTransactions").children.length, 0);
  assert.deepEqual(document.getElementById("reportAccountSelect").options.map(option => option.textContent), ["All accounts"]);
});
