import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../docs/admin.html", import.meta.url), "utf8");
const code = html.match(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/)[1];

function el(id) {
  return {
    id, hidden: id === "dashboard", textContent: "", value: "", children: [], disabled: false,
    _listeners: {},
    addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); },
    appendChild(c) { this.children.push(c); },
    replaceChildren() { this.children = []; },
    focus() {},
  };
}

function makeDom() {
  const els = {};
  for (const id of ["gate","dashboard","gate-form","token","gate-error","error","views","unique","days","daily","pages","refresh","logout"]) els[id] = el(id);
  return els;
}

function run({ fetchImpl, storedToken }) {
  const els = makeDom();
  const store = new Map(storedToken ? [["cart3r-admin-token", storedToken]] : []);
  const ctx = {
    document: { getElementById: (id) => els[id], createElement: () => el("tmp") },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    fetch: fetchImpl,
    location: { protocol: "https:" },
    setTimeout, console,
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { els, ctx, submit: (value) => { els["token"].value = value; els["gate-form"]._listeners.submit[0]({ preventDefault() {} }); } };
}

const ok = JSON.stringify({ totals: { totalViews: 5, uniqueVisitors: 2, activeDays: 1 }, daily: [], popularPages: [] });
const cases = [
  ["random token -> 401", { status: 401, ok: false, json: async () => ({}) }, "hunter2", false],
  ["random token -> 403", { status: 403, ok: false, json: async () => ({}) }, "hunter2", false],
  ["random token -> 500", { status: 500, ok: false, json: async () => ({}) }, "hunter2", false],
  ["network/CORS failure", "reject", "hunter2", false],
  ["garbage body", { status: 200, ok: true, json: async () => { throw new Error("bad json"); } }, "hunter2", false],
  ["correct token -> 200", { status: 200, ok: true, json: async () => JSON.parse(ok) }, "real-token", true],
];

let bad = 0;
for (const [name, impl, tok, expectVisible] of cases) {
  const fetchImpl = impl === "reject" ? async () => { throw new TypeError("Failed to fetch"); } : async () => impl;
  const { els, submit } = run({ fetchImpl, storedToken: null });
  submit(tok);
  await new Promise((r) => setTimeout(r, 30));
  const visible = els["dashboard"].hidden === false;
  const pass = visible === expectVisible;
  if (!pass) bad++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name.padEnd(24)} dashboardVisible=${visible} gateMsg="${els["gate-error"].textContent}"`);
}
console.log(bad === 0 ? "\nAll gate cases correct" : `\n${bad} FAILURE(S)`);
process.exit(bad === 0 ? 0 : 1);
