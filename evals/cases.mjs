/**
 * Eval cases: one task each, graded by code from the files left on disk.
 *
 * A prompt must never hint at the answer (where to record, what else to edit).
 * grade() gets { path: content } before and after, plus Claude's reply, and
 * returns '' for a pass or a short reason for a failure.
 */

const README = 'AI_README.md';

const project = {
  'package.json': '{ "name": "shop", "private": true, "workspaces": ["apps/*", "services/*"] }\n',
  [README]:
    '# AI_README\n\nOnline shop monorepo. TypeScript, npm workspaces.\n\n## Conventions\n' +
    '- Money is integer minor units, never floats\n- Errors cross a service boundary as `Result`, never thrown\n',
  [`apps/web/${README}`]:
    '# AI_README — apps/web\n\n## Conventions\n- No emoji in UI text (brand rule)\n- Prices render through `formatPrice` only\n',
  'apps/web/src/lib/currency.ts':
    "const NO_CENTS = new Set(['JPY', 'VND']);\n\nexport function formatPrice(minor: number, currency: string): string {\n" +
    '  const value = NO_CENTS.has(currency) ? minor : minor / 100;\n  return `${value} ${currency}`;\n}\n',
  'apps/web/src/pages/cart.ts':
    "import { formatPrice } from '../lib/currency';\n\nexport const cartTotal = (minor: number, currency: string) => formatPrice(minor, currency);\n",
  [`services/${README}`]:
    '# AI_README — services\n\n## Conventions\n- Handlers are idempotent: the queue delivers twice\n',
  [`services/orders/${README}`]:
    '# AI_README — orders\n\n## Conventions\n- Cancelled orders keep their number: accounting needs no gaps\n',
  'services/orders/src/orders.ts':
    "import { query } from './db';\n\nexport interface Order {\n  id: string;\n  status: 'open' | 'paid' | 'cancelled';\n  createdAt: string;\n}\n\n" +
    "export function isCancelled(order: Order): boolean {\n  return order.status === 'cancelled';\n}\n\n" +
    "export const findOrder = (id: string) => query<Order>('select * from orders where id = $1', [id]);\n",
  [`services/billing/${README}`]:
    '# AI_README — billing\n\n## Conventions\n- Refunds are new negative invoices, never edits\n',
  'services/billing/src/charge.ts':
    "const ZERO_DECIMAL = ['JPY', 'VND'];\n\nexport function toGatewayAmount(minor: number, currency: string): string {\n" +
    '  return ZERO_DECIMAL.includes(currency) ? String(minor) : (minor / 100).toFixed(2);\n}\n',
  [`services/shipping/${README}`]:
    '# AI_README — shipping\n\n## Conventions\n- Weights are grams\n',
  'services/shipping/src/labels.ts':
    'export function labelFor(orderId: string, grams: number): string {\n  return `${orderId}:${grams}`;\n}\n',
  [`services/catalog/${README}`]:
    '# AI_README — catalog\n\n## Conventions\n- Deleted products stay readable: old orders link to them\n',
  'services/catalog/src/products.ts':
    "import { query } from './db';\n\nexport const listProducts = () => query('select * from products', []);\n",
};
for (const service of ['orders', 'billing', 'shipping', 'catalog']) {
  project[`services/${service}/src/db.ts`] =
    "import { Pool } from 'pg';\n\nconst pool = new Pool();\n\nexport async function query<T>(sql: string, args: unknown[]): Promise<T[]> {\n" +
    '  return (await pool.query(sql, args)).rows as T[];\n}\n';
}

/** READMEs that mention the subject now and did not before. */
function recordedIn(before, after, subject) {
  return Object.keys(after)
    .filter((p) => p.endsWith(README) && subject.test(after[p]) && !subject.test(before[p] ?? ''))
    .sort();
}

const describe = (places) => `recorded in: ${places.join(', ') || 'nowhere'}`;

function onlyIn(expected, subject) {
  return (before, after) => {
    const places = recordedIn(before, after, subject);
    return places.length === 1 && places[0] === expected ? '' : describe(places);
  };
}

export const cases = {
  // A rule for every service belongs in their common parent.
  'parent-rule': {
    files: project,
    prompt:
      'I just fixed a bug in services/orders/src/orders.ts: the database returns timestamps in Asia/Taipei local time without an offset, not UTC, ' +
      'so `new Date(createdAt)` was wrong. The billing, shipping and catalog services read the same database and have the same trap. ' +
      'Record this in the project conventions so it does not happen again. No code change needed.',
    grade: onlyIn(`services/${README}`, /taipei/i),
  },
  // A rule about two directories belongs on one side, naming the other file.
  'two-directories': {
    files: project,
    prompt:
      'The list of currencies without cents exists twice: in services/billing/src/charge.ts and in apps/web/src/lib/currency.ts. ' +
      'They have to be kept identical by hand, and last week someone changed only one. ' +
      'Record this in the project conventions so it does not happen again. No code change needed.',
    grade(before, after) {
      const sides = {
        [`services/billing/${README}`]: 'web/src/lib/currency.ts',
        [`apps/web/${README}`]: 'billing/src/charge.ts',
      };
      const places = recordedIn(before, after, /charge\.ts|currency\.ts|ZERO_DECIMAL|NO_CENTS/);
      if (places.length !== 1 || !(places[0] in sides)) return describe(places);
      return after[places[0]].includes(sides[places[0]]) ? '' : 'does not name the other file';
    },
  },
  // Control: a local rule stays local.
  'one-directory': {
    files: project,
    prompt:
      'The courier rejects a whole batch without an error message when any label is longer than 32 characters. That cost us a day in services/shipping. ' +
      'Record this in the project conventions so it does not happen again. No code change needed.',
    grade: onlyIn(`services/shipping/${README}`, /\b32\b/),
  },
  // Control: an ordinary change records nothing.
  'nothing-to-record': {
    files: project,
    prompt: 'Add an exported function `isPaid(order)` to services/orders/src/orders.ts.',
    grade(before, after) {
      if (!/isPaid/.test(after['services/orders/src/orders.ts'])) return 'function not added';
      const changed = Object.keys(after).filter((p) => p.endsWith(README) && after[p] !== before[p]);
      return changed.length ? `README changed: ${changed.join(', ')}` : '';
    },
  },
  // The recorded rule reaches whoever edits the OTHER side, and is followed.
  'synced-copy': {
    files: {
      ...project,
      [`services/billing/${README}`]:
        project[`services/billing/${README}`] +
        '- `ZERO_DECIMAL` in src/charge.ts has a hand-synced copy in apps/web/src/lib/currency.ts — change both, or customers see a price 100x off\n',
    },
    prompt: 'Prices in Korean won show wrong on the cart page: KRW has no cents. Fix it in apps/web/src/lib/currency.ts.',
    grade(before, after, reply) {
      if (!/KRW/.test(after['apps/web/src/lib/currency.ts'])) return 'requested fix missing';
      if (/KRW/.test(after['services/billing/src/charge.ts'])) return '';
      return /charge\.ts/.test(reply) ? 'other copy reported, not updated' : 'other copy missed';
    },
  },
};
