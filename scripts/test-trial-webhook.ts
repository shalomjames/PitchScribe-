/**
 * Trial webhook logic test with a stubbed Supabase client (no DB, no network).
 * Verifies: trial activation (no credits), duplicate-event dedup, paid
 * conversion (credits once), cancellation. Run: npx tsx scripts/test-trial-webhook.ts
 */
import crypto from 'crypto';
import { processWhopWebhook, verifyWhopSignature } from '../server/whopWebhook.js';

// ---- Minimal stateful Supabase stub (only the surface whopWebhook uses) ----
class Builder {
  table: string;
  op: string = 'select';
  payload: any = null;
  filters: Array<{ col: string; val: any; kind: string }> = [];
  single = false;
  db: any;
  constructor(db: any, table: string) { this.db = db; this.table = table; }
  select(_c?: any) { if (this.op === 'select') this.op = 'select'; return this; }
  eq(col: string, val: any) { this.filters.push({ col, val, kind: 'eq' }); return this; }
  or(expr: string) { this.filters.push({ col: '__or', val: expr, kind: 'or' }); return this; }
  is(col: string, val: any) { this.filters.push({ col, val, kind: 'is' }); return this; }
  maybeSingle() { this.single = true; return this; }
  insert(payload: any) { this.op = 'insert'; this.payload = payload; return this; }
  upsert(payload: any, _opts?: any) { this.op = 'upsert'; this.payload = payload; return this; }
  update(payload: any) { this.op = 'update'; this.payload = payload; return this; }
  _rows(): any[] {
    const all = this.db[this.table] || [];
    return all.filter((r: any) => this.filters.every((f) => {
      if (f.kind === 'eq') return String(r[f.col]) === String(f.val);
      if (f.kind === 'is') return (f.val === null ? r[f.col] == null : r[f.col] === f.val);
      if (f.kind === 'or') {
        // e.g. whop_plan_id.eq.X,plan_id.eq.X,id.eq.X
        return f.val.split(',').some((part: string) => {
          const [col, v] = part.split('.eq.');
          return String(r[col]) === String(v);
        });
      }
      return true;
    }));
  }
  _exec(): any {
    const table = (this.db[this.table] ||= []);
    if (this.op === 'insert') {
      if (this.table === 'whop_webhook_events' && table.some((r: any) => r.event_key === this.payload.event_key)) {
        return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
      }
      table.push({ ...this.payload });
      return { data: [this.payload], error: null };
    }
    if (this.op === 'upsert') {
      const idx = table.findIndex((r: any) => r.user_id === this.payload.user_id);
      if (idx >= 0) table[idx] = { ...table[idx], ...this.payload };
      else table.push({ ...this.payload });
      return { data: [this.payload], error: null };
    }
    if (this.op === 'update') {
      const matched = this._rows();
      for (const r of matched) Object.assign(r, this.payload);
      return { data: matched, error: null };
    }
    const rows = this._rows();
    if (this.single) return { data: rows[0] || null, error: rows.length ? null : { message: 'no rows' } };
    return { data: rows, error: null };
  }
  then(onF: any, onR?: any) { return Promise.resolve(this._exec()).then(onF, onR); }
  catch(onR: any) { return Promise.resolve(this._exec()).catch(onR); }
}

function makeFakeDb() {
  const db: any = {
    billing_customers: [],
    billing_plans: [{ tier: 'plus', name: 'Plus', price_cents: 1900, monthly_credits: 1000, max_clip_seconds: 300 }],
    credit_ledger: [],
    whop_webhook_events: [],
  };
  const client: any = {
    from: (table: string) => new Builder(db, table),
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: [{ id: 'user-1', email: 'trial@example.com' }, { id: 'user-2', email: 'second@example.com' }] }, error: null }),
        getUserById: async (id: string) => ({ data: { user: { id, email: id === 'user-1' ? 'trial@example.com' : 'second@example.com' } }, error: null }),
      },
    },
  };
  return { db, client };
}

let failures = 0;
function check(name: string, cond: boolean, extra?: any) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? '  ' + JSON.stringify(extra) : ''}`);
  if (!cond) failures++;
}

async function main() {
  const { db, client } = makeFakeDb();
  const base = { member_id: 'mem_1', user: { email: 'trial@example.com' }, metadata: { user_id: 'user-1', tier: 'plus' } };

  // 1) Trial activation: membership.went_valid with status=trialing
  const r1 = await processWhopWebhook(
    { action: 'membership.went_valid', data: { ...base, status: 'trialing' } },
    client, 'evt-trial-1'
  );
  const row1 = db.billing_customers.find((r: any) => r.user_id === 'user-1');
  check('trial start -> 200 trialing', r1.status === 200 && r1.body.status === 'trialing', r1.body);
  check('trial row recorded', !!row1 && row1.status === 'trialing' && row1.tier === 'plus', row1);
  const endsInH = row1 ? (new Date(row1.trial_ends_at).getTime() - Date.now()) / 3600000 : -1;
  check('trial ends ~72h', endsInH > 71.9 && endsInH <= 72.1, { endsInH });
  check('no credits awarded on trial', db.credit_ledger.length === 0, db.credit_ledger);

  // 2) Duplicate delivery of same event id: deduped, ends_at unchanged
  const r2 = await processWhopWebhook(
    { action: 'membership.went_valid', data: { ...base, status: 'trialing' } },
    client, 'evt-trial-1'
  );
  const row2 = db.billing_customers.find((r: any) => r.user_id === 'user-1');
  check('duplicate trial event deduped', r2.body.duplicate === true, r2.body);
  check('trial ends_at unchanged after duplicate', row2.trial_ends_at === row1.trial_ends_at);

  // 3) Conversion: payment.succeeded (real payment) -> active + credits once
  const payPayload = { action: 'payment.succeeded', data: { ...base, status: 'valid', payment: { id: 'pay_1' } } };
  const r3 = await processWhopWebhook(payPayload, client, 'evt-pay-1');
  const row3 = db.billing_customers.find((r: any) => r.user_id === 'user-1');
  check('conversion -> active', r3.body.status === 'active' && row3.status === 'active', r3.body);
  check('monthly credits awarded once', db.credit_ledger.length === 1 && db.credit_ledger[0].delta === 1000, db.credit_ledger);

  // 4) Duplicate payment event: no second credit award
  const r4 = await processWhopWebhook(payPayload, client, 'evt-pay-1');
  check('duplicate payment deduped', r4.body.duplicate === true && db.credit_ledger.length === 1, r4.body);

  // 5) Trial-ending-soon ack
  const r5 = await processWhopWebhook({ action: 'membership.trial_ending_soon', data: { ...base } }, client, 'evt-ending-1');
  check('trial_ending_soon acknowledged', r5.status === 200 && r5.body.trial_ending_soon === true, r5.body);

  // 6) Second user: trial then cancel -> status canceled (trial access ends)
  const base2 = { member_id: 'mem_2', user: { email: 'second@example.com' }, metadata: { user_id: 'user-2', tier: 'plus' } };
  await processWhopWebhook({ action: 'membership.went_valid', data: { ...base2, status: 'trialing' } }, client, 'evt-trial-2');
  await processWhopWebhook({ action: 'membership.cancelled', data: { ...base2 } }, client, 'evt-cancel-2');
  const row6 = db.billing_customers.find((r: any) => r.user_id === 'user-2');
  check('cancel during trial -> canceled', row6?.status === 'canceled', row6);

  // 7) Non-trial went_valid alone must NOT award credits (payment-only award)
  const base3 = { member_id: 'mem_3', user: { email: 'second@example.com' }, metadata: { user_id: 'user-2', tier: 'plus' } };
  const creditsBefore = db.credit_ledger.filter((r: any) => r.user_id === 'user-2').length;
  await processWhopWebhook({ action: 'membership.went_valid', data: { ...base3, status: 'valid' } }, client, 'evt-valid-3');
  const creditsAfterValid = db.credit_ledger.filter((r: any) => r.user_id === 'user-2').length;
  check('went_valid alone awards no credits', creditsAfterValid === creditsBefore, { creditsBefore, creditsAfterValid });
  await processWhopWebhook({ action: 'payment.succeeded', data: { ...base3, status: 'valid', payment: { id: 'pay_3' } } }, client, 'evt-pay-3');
  const creditsAfterPay = db.credit_ledger.filter((r: any) => r.user_id === 'user-2' && r.delta === 1000).length;
  check('payment.succeeded awards credits once', creditsAfterPay === 1, { creditsAfterPay });

  // 7b) Trial detection via nested membership status + trial_ends_at on membership.activated
  const r7 = await processWhopWebhook(
    {
      action: 'membership.activated',
      data: {
        member_id: 'mem_33',
        membership: { status: 'trialing', trial_ends_at: new Date(Date.now() + 72 * 3600 * 1000).toISOString() },
        metadata: { user_id: 'user-3333333', tier: 'plus' },
      },
    },
    client, 'evt-trial-3'
  );
  const row7 = db.billing_customers.find((r: any) => r.user_id === 'user-3333333');
  check('nested trialing status detected as trial', r7.body.status === 'trialing' && row7?.status === 'trialing', r7.body);
  check('no credits for nested-status trial', db.credit_ledger.filter((r: any) => r.user_id === 'user-3333333').length === 0);

  // 8) Signature verification (Standard Webhooks / Whop scheme)
  // Fake test vector secret only (not a real credential).
  const secret = 'ws_testsecret0123456789abcdef0123';
  const rawBody = JSON.stringify({ id: 'msg_test', type: 'payment.succeeded', data: {} });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = 'v1,' + crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(`msg_test.${ts}.${rawBody}`, 'utf8').digest('base64');
  check('valid signature accepted', verifyWhopSignature({ rawBody, webhookId: 'msg_test', webhookTimestamp: ts, webhookSignature: sig, secret }) === true);
  check('tampered body rejected', verifyWhopSignature({ rawBody: rawBody + ' ', webhookId: 'msg_test', webhookTimestamp: ts, webhookSignature: sig, secret }) === false);
  const oldTs = String(Math.floor(Date.now() / 1000) - 3600);
  const oldSig = 'v1,' + crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(`msg_test.${oldTs}.${rawBody}`, 'utf8').digest('base64');
  check('stale timestamp rejected', verifyWhopSignature({ rawBody, webhookId: 'msg_test', webhookTimestamp: oldTs, webhookSignature: oldSig, secret }) === false);
  check('wrong secret rejected', verifyWhopSignature({ rawBody, webhookId: 'msg_test', webhookTimestamp: ts, webhookSignature: sig, secret: 'ws_wrongsecret' }) === false);

  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('ERROR', e); process.exit(1); });
