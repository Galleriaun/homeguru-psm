/**
 * Lets a Node fixture load and call a REAL Supabase Edge Function file.
 *
 * An Edge Function runs on Deno: it reads `Deno.env`, hands its handler to
 * `Deno.serve`, and imports its dependencies as `npm:` specifiers. None of
 * that exists in Node — and there is no Deno on the machines these fixtures
 * run on. So this module is three stand-ins in one:
 *
 *   - `Deno`                       a global with env + serve (serve only keeps
 *                                  the handler, so the fixture can call it)
 *   - 'npm:@supabase/supabase-js'  createClient() over the in-memory `world`
 *   - 'npm:web-push'               records what would have been pushed
 *
 * The function's own text is not touched: Node strips its types and runs it.
 * The stand-in client answers like PostgREST where it matters here — a SELECT
 * that names a column the table does not have is an error, and a SELECT that
 * names columns returns ONLY those columns.
 */
import { registerHooks } from 'node:module';

export const world = {
  /** table name → rows */
  tables: {},
  /** table name → column names the database does NOT have (a missing migration) */
  missingColumns: {},
  /** endpoint → HTTP status the push service answers with (default: delivered) */
  pushStatus: {},
  /** every push handed to web-push: { endpoint, keys, payload } */
  pushes: [],
  /** every query the function ran: { table, op, columns } */
  calls: [],
  /** console.warn lines the function wrote */
  warnings: [],
  vapid: null,
};

export function reset(tables = {}) {
  world.tables = structuredClone(tables);
  world.missingColumns = {};
  world.pushStatus = {};
  world.pushes = [];
  world.calls = [];
}

// ───── 'npm:@supabase/supabase-js' ─────
class Query {
  constructor(table) {
    this.table = table;
    this.op = 'select';
    this.columns = '*';
    this.filters = [];
    this.rows = null;
  }
  select(columns = '*') {
    this.columns = columns;
    return this;
  }
  insert(rows) {
    this.op = 'insert';
    this.rows = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }
  eq(column, value) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  in(column, values) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  then(resolve, reject) {
    return Promise.resolve().then(() => this.run()).then(resolve, reject);
  }
  run() {
    world.calls.push({ table: this.table, op: this.op, columns: this.columns });
    const rows = (world.tables[this.table] ??= []);
    if (this.op === 'insert') {
      rows.push(...this.rows.map((row) => ({ ...row })));
      return { data: null, error: null };
    }
    const hit = rows.filter((row) => this.filters.every((test) => test(row)));
    if (this.op === 'delete') {
      world.tables[this.table] = rows.filter((row) => !hit.includes(row));
      return { data: null, error: null };
    }
    if (this.columns === '*') return { data: hit.map((row) => ({ ...row })), error: null };
    const names = this.columns.split(',').map((name) => name.trim());
    for (const name of names) {
      if (world.missingColumns[this.table]?.includes(name)) {
        return {
          data: null,
          error: { message: `column ${this.table}.${name} does not exist`, code: '42703' },
        };
      }
    }
    return { data: hit.map((row) => Object.fromEntries(names.map((name) => [name, row[name]]))), error: null };
  }
}

export function createClient() {
  return { from: (table) => new Query(table) };
}

// ───── 'npm:web-push' ─────
const webPush = {
  setVapidDetails(...details) {
    world.vapid = details;
  },
  async sendNotification(subscription, payload) {
    world.pushes.push({
      endpoint: subscription.endpoint,
      keys: subscription.keys,
      payload: JSON.parse(payload),
    });
    const status = world.pushStatus[subscription.endpoint];
    if (status) {
      const error = new Error(`push service answered ${status}`);
      error.statusCode = status;
      throw error;
    }
  },
};
export default webPush;

// ───── loading the function ─────
const SELF = import.meta.url;
let hooked = false;

/**
 * Imports the Edge Function at `fileUrl` with `env` as its environment and
 * returns the handler it gave to Deno.serve. `tag` makes a separate instance
 * of the module, for a function that reads its environment once at load.
 */
export async function loadFunction(fileUrl, env, tag = '') {
  if (!hooked) {
    hooked = true;
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier.startsWith('npm:@supabase/supabase-js') || specifier.startsWith('npm:web-push')) {
          return { url: SELF, shortCircuit: true };
        }
        return nextResolve(specifier, context);
      },
    });
  }
  let handler = null;
  globalThis.Deno = {
    env: { get: (name) => env[name] },
    serve: (fn) => {
      handler = fn;
    },
  };
  const warn = console.warn;
  console.warn = (...parts) => world.warnings.push(parts.map(String).join(' '));
  try {
    await import(tag ? `${fileUrl}?${tag}` : fileUrl);
  } finally {
    console.warn = warn;
  }
  if (typeof handler !== 'function') throw new Error(`${fileUrl} did not call Deno.serve(handler)`);
  // The handler logs through console.warn while it runs too; keep that quiet.
  return async (request) => {
    console.warn = (...parts) => world.warnings.push(parts.map(String).join(' '));
    try {
      return await handler(request);
    } finally {
      console.warn = warn;
    }
  };
}
