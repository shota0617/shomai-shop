import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import iconv from 'iconv-lite';
import { config } from '../src/config.js';
import { getDb } from '../src/db.js';
import { createServer, setupNode } from '../src/node.js';
import { tick } from '../src/jobs.js';
import { listProducts, dispatchBatch } from '../src/orders.js';

const outbox = path.join(config.dataDir, 'outbox');
const mails = () => {
  try {
    return readdirSync(outbox).filter((f) => f.endsWith('.eml')).sort().map((f) => readFileSync(path.join(outbox, f), 'utf8'));
  } catch { return []; }
};
const clearMails = () => rmSync(outbox, { recursive: true, force: true });

await setupNode({ db: ':memory:' });
const server = createServer();
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
config.baseUrl = base;
test.after(() => server.close());

const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), redirect: 'manual' });

test('注文 → 入金 → 締め時刻に業者へ送り状データ → 伝票番号取込 → 夕方に発送通知', async () => {
  clearMails();
  const stockBefore = Object.fromEntries((await listProducts()).map((p) => [p.id, p.stock]));

  // お客様：10kg×2 と 5kg×1 をカートに入れて購入手続き
  const items = [{ productId: 'nodoka-10kg', quantity: 2 }, { productId: 'nodoka-5kg', quantity: 1 }];
  const quote = await (await post('/api/quote', { items })).json();
  assert.equal(quote.boxCount, 2);
  assert.equal(quote.shippingFee, 1980); // 990円×2箱（送料無料は既定で無し）
  const { url } = await (await post('/api/checkout', { items })).json();
  const session = new URL(url).searchParams.get('session');

  // デモ決済（本番では Stripe → Webhook）
  const paid = await fetch(`${base}/demo/pay`, {
    method: 'POST', redirect: 'manual',
    body: new URLSearchParams({ session, name: '山田 花子', email: 'hanako@example.com', phone: '090-1111-2222', zip: '4600001', address1: '愛知県名古屋市中区三の丸1-1', address2: '', slot: 't1820' }),
  });
  assert.equal(paid.status, 303);

  const db = await getDb();
  const order = (await db.get('SELECT * FROM orders WHERE session_id = ?', session));
  assert.equal(order.status, 'paid');
  assert.equal(order.zip, '460-0001');
  assert.equal(order.time_slot, '18-20時');
  assert.match(order.order_no, /^SHO-\d{8}-\d{4}$/);
  const stockAfter = Object.fromEntries((await listProducts()).map((p) => [p.id, p.stock]));
  assert.equal(stockAfter['nodoka-10kg'], stockBefore['nodoka-10kg'] - 2);
  assert.match(mails().at(-1), /ご注文ありがとうございます/);

  // 同じ決済通知がもう一度来ても二重にならない
  await fetch(`${base}/demo/pay`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ session, name: 'x', email: 'x@example.com', phone: '0', zip: '0', address1: 'x' }) });
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM orders WHERE session_id = ?', session)).n, 1);
  assert.equal((await listProducts()).find((p) => p.id === 'nodoka-10kg').stock, stockAfter['nodoka-10kg']);

  // 発送日の締め時刻：業者へCSV、店主へ梱包リスト
  clearMails();
  const shipDay = new Date(`${order.ship_date}T12:00:00+09:00`);
  await tick(shipDay);
  await tick(shipDay); // 2回目は何もしない
  const sent = mails();
  assert.equal(sent.length, 2);
  const carrierMail = sent.find((m) => m.includes('To: center@yamato.example'));
  assert.match(carrierMail, /集荷依頼・送り状データ.*2個口/);
  const ownerMail = sent.find((m) => m.includes('To: owner@shop.example'));
  assert.match(ownerMail, /本日の発送 2箱/);
  assert.match(ownerMail, /翔米 のどか 10kg×2/);
  const csvFile = readdirSync(outbox).find((f) => f.endsWith('.csv'));
  const csv = iconv.decode(readFileSync(path.join(outbox, csvFile)), 'Shift_JIS');
  assert.match(csv, new RegExp(`${order.order_no}-1,0,0,,${order.ship_date.replaceAll('-', '/')},,1820,`));
  assert.equal((await db.get('SELECT status FROM orders WHERE id = ?', order.id)).status, 'sent_to_carrier');

  // 管理画面（デモモードはパスワードなしで開ける）
  const admin = await (await fetch(`${base}/admin`)).text();
  assert.match(admin, /山田 花子/);

  // 管理APIはなりすまし対策ヘッダー必須
  assert.equal((await post('/admin/api/tracking', { text: '' })).status, 403);
  const imp = await (await post('/admin/api/tracking', { text: `${order.order_no}-1,412345678901\n${order.order_no}-2,412345678902` }, { 'X-Requested-With': 'shomai' })).json();
  assert.match(imp.message, /2件/);

  // 発送日の夕方：発送通知（伝票番号つき）
  clearMails();
  await tick(new Date(`${order.ship_date}T18:00:00+09:00`));
  const shipped = mails();
  assert.equal(shipped.length, 1);
  assert.match(shipped[0], /発送しました/);
  assert.match(shipped[0], /412345678901/);
  assert.match(shipped[0], /toi\.kuronekoyamato\.co\.jp/);
  assert.equal((await db.get('SELECT status FROM orders WHERE id = ?', order.id)).status, 'shipped');
});

test('在庫より多くは買えない・不正な商品は弾く', async () => {
  let r = await post('/api/checkout', { items: [{ productId: 'kaori-5kg', quantity: 50 }, { productId: 'kaori-5kg', quantity: 1 }] });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /在庫が足りません|数量/);
  r = await post('/api/checkout', { items: [{ productId: 'nope', quantity: 1 }] });
  assert.equal(r.status, 400);
});

test('Stripe Webhook：コンビニ払いは入金待ち → 入金で確定', async () => {
  const realFetch = globalThis.fetch;
  Object.assign(config.stripe, { secretKey: 'sk_test_x', webhookSecret: 'whsec_x' });
  let paymentStatus = 'unpaid';
  globalThis.fetch = async (u, init) => {
    const s = String(u);
    if (s === 'https://api.stripe.com/v1/checkout/sessions' && init.method === 'POST') {
      assert.equal(new URLSearchParams(init.body).get('metadata[shop]'), 'shomai');
      return Response.json({ id: 'cs_test_konbini', url: 'https://checkout.stripe.com/c/pay/cs_test_konbini' });
    }
    if (s.startsWith('https://api.stripe.com/v1/checkout/sessions/cs_test_konbini')) {
      return Response.json({
        id: 'cs_test_konbini', payment_status: paymentStatus,
        customer_details: { email: 'konbini@example.com', name: '佐藤 一郎', phone: '+81312345678' },
        shipping_details: { name: '佐藤 一郎', address: { postal_code: '1000001', state: '東京都', city: '千代田区', line1: '千代田1-1', line2: null } },
        custom_fields: [],
      });
    }
    if (s.startsWith('https://api.stripe.com')) throw new Error(`想定外のStripe呼び出し: ${s}`);
    return realFetch(u, init);
  };
  try {
    // 止め具：開店（SHOP_OPEN=1）するまで、決済の設定があっても注文は受けない
    const closed = await post('/api/checkout', { items: [{ productId: 'kaori-5kg', quantity: 1 }] });
    assert.equal(closed.status, 400);
    assert.match((await closed.json()).error, /準備中/);
    config.open = true;
    const { url } = await (await post('/api/checkout', { items: [{ productId: 'kaori-5kg', quantity: 1 }] })).json();
    assert.match(url, /checkout\.stripe\.com/);

    const sendEvent = (type, id = 'cs_test_konbini', shop = 'shomai') => {
      const body = JSON.stringify({ type, data: { object: { object: 'checkout.session', id, metadata: { shop } } } });
      const t = Math.floor(Date.now() / 1000);
      const sig = crypto.createHmac('sha256', 'whsec_x').update(`${t}.${body}`).digest('hex');
      return realFetch(`${base}/webhooks/stripe`, { method: 'POST', headers: { 'Stripe-Signature': `t=${t},v1=${sig}` }, body });
    };
    assert.equal((await realFetch(`${base}/webhooks/stripe`, { method: 'POST', headers: { 'Stripe-Signature': 't=1,v1=00' }, body: '{}' })).status, 400);

    // 同じStripeアカウントの別システム（ポイント等）の決済は無視し、Stripeにも問い合わせない
    const db = await getDb();
    const before = (await db.get('SELECT COUNT(*) AS n FROM orders')).n;
    const foreign = await sendEvent('checkout.session.completed', 'cs_points_system', null);
    assert.equal(foreign.status, 200);
    assert.equal((await foreign.json()).ignored, true);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM orders')).n, before);

    clearMails();
    assert.equal((await sendEvent('checkout.session.completed')).status, 200);
    let order = (await db.get("SELECT * FROM orders WHERE session_id = 'cs_test_konbini'"));
    assert.equal(order.status, 'awaiting_payment');
    assert.equal(order.address1, '東京都千代田区千代田1-1');
    assert.equal(order.zip, '100-0001');
    assert.match(mails().at(-1), /お支払いをお待ちしています/);
    assert.doesNotMatch(mails().at(-1), /お支払い済み|届く日：/);

    paymentStatus = 'paid';
    assert.equal((await sendEvent('checkout.session.async_payment_succeeded')).status, 200);
    order = (await db.get("SELECT * FROM orders WHERE session_id = 'cs_test_konbini'"));
    assert.equal(order.status, 'paid');
    assert.ok(order.ship_date);
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(config.stripe, { secretKey: '', webhookSecret: '' });
  }
});

test('決済が未設定の公開先では、試しの決済も管理画面も開かない', async () => {
  const before = { demo: config.demo, open: config.open, key: config.stripe.secretKey };
  Object.assign(config, { demo: false, open: false });
  config.stripe.secretKey = '';
  try {
    assert.equal((await post('/api/checkout', { items: [{ productId: 'kaori-5kg', quantity: 1 }] })).status, 400);
    assert.equal((await fetch(`${base}/demo/pay?session=x`)).status, 404);
    assert.equal((await fetch(`${base}/admin`)).status, 503);
  } finally {
    Object.assign(config, { demo: before.demo, open: before.open });
    config.stripe.secretKey = before.key;
  }
});

test('店で受け取り：送料なし → 用意できたらメール → 渡す。宅配の処理には混ざらない', async () => {
  const items = [{ productId: 'kaori-5kg', quantity: 1 }];
  const { pickup: stores } = await (await fetch(`${base}/api/products`)).json();
  const nagayoshi = stores.find((s) => s.id === 'nagayoshi');
  const yonezu = stores.find((s) => s.id === 'yonezu');
  assert.ok(yonezu.dates.every((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0)); // 本店は日曜休み
  assert.ok(nagayoshi.dates.some((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0));
  assert.equal((await (await post('/api/quote', { items, method: 'pickup' })).json()).shippingFee, 0);
  // お休みの日・知らない店・時間なしは断る
  for (const p of [{ store: 'nagayoshi', date: '2020-01-01', slot: '12〜15時' }, { store: 'x' }, { store: 'nagayoshi', date: nagayoshi.dates[0], slot: '深夜' }]) {
    assert.equal((await post('/api/checkout', { items, method: 'pickup', pickup: p })).status, 400);
  }
  const wish = { store: 'nagayoshi', date: nagayoshi.dates.at(-1), slot: '12〜15時' };
  const { url } = await (await post('/api/checkout', { items, method: 'pickup', pickup: wish })).json();
  const session = new URL(url).searchParams.get('session');
  clearMails();
  await fetch(`${base}/demo/pay`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ session, name: '鈴木 次郎', email: 'jiro@example.com', phone: '090-0000-0000' }) });
  const db = await getDb();
  const order = await db.get('SELECT * FROM orders WHERE session_id = ?', session);
  assert.deepEqual([order.carrier, order.shipping_fee, order.total, order.ship_date, order.status], ['pickup', 0, 2200, wish.date, 'paid']);
  assert.match(mails().at(-1), /らいすぴあ秀幸/);
  clearMails();
  await dispatchBatch(wish.date);
  assert.equal((await db.get('SELECT status FROM orders WHERE id = ?', order.id)).status, 'paid'); // 運送会社へは出ない
  clearMails();
  await tick(new Date(`${wish.date}T08:00:00+09:00`));
  assert.ok(mails().some((m) => /きょうの受け取り 1件/.test(m)));
  const h = { 'X-Requested-With': 'shomai' };
  assert.equal((await post('/admin/api/pickup', { orderId: order.id, state: 'picked_up' }, h)).status, 400); // 順番を飛ばせない
  clearMails();
  assert.equal((await post('/admin/api/pickup', { orderId: order.id, state: 'ready' }, h)).status, 200);
  assert.match(mails()[0], /用意ができました/);
  assert.equal((await post('/admin/api/pickup', { orderId: order.id, state: 'picked_up' }, h)).status, 200);
});

test('受付係ミューズ：個人の情報は見えず、返事は届き、お金の約束はできない', async () => {
  const db = await getDb();
  const order = await db.get("SELECT * FROM orders WHERE name = '鈴木 次郎'");
  const ask = (x) => post('/api/inquiry', { topic: '届く日・受け取りの日', name: '鈴木 次郎', email: 'jiro@example.com', orderNo: order.order_no, body: '受け取りはいつですか。電話は090-1234-5678、鈴木 次郎です。<b>x</b>', ...x });
  const h = { 'X-Requested-With': 'shomai' };
  clearMails();
  assert.equal((await ask({})).status, 200);
  const page = await (await fetch(`${base}/desk`)).text();
  assert.match(page, new RegExp(order.order_no));
  for (const secret of ['鈴木', '090-1234', 'jiro@example.com', '山田 花子', '<b>x</b>', '三の丸']) assert.ok(!page.includes(secret), secret);
  const { id } = await db.get('SELECT id FROM inquiries ORDER BY id DESC LIMIT 1');
  assert.equal((await post('/desk/api/reply', { id, text: 'ご注文は返金いたします。ご安心ください。' }, h)).status, 400);
  assert.equal((await post('/desk/api/reply', { id, text: 'くわしくはこちらです https://evil.example/x' }, h)).status, 400);
  clearMails();
  assert.equal((await post('/desk/api/reply', { id, text: '選んでいただいた日に、永吉店でお渡しします。' }, h)).status, 200);
  assert.match(mails()[0], /鈴木 次郎 様/);
  assert.match(mails()[0], /AIがお返事/);
  assert.equal((await post('/desk/api/reply', { id, text: '選んでいただいた日に、永吉店でお渡しします。' }, h)).status, 400); // 2回は送らない

  // ほかの人の注文番号を書いても、中身は出ない
  await ask({ email: 'other@example.com', name: '別の人' });
  assert.match(await (await fetch(`${base}/desk`)).text(), /注文番号とメールが合いません/);
  assert.equal((await post('/api/order-status', { orderNo: order.order_no, email: 'other@example.com' })).status, 400);
  assert.equal((await (await post('/api/order-status', { orderNo: order.order_no, email: 'JIRO@example.com' })).json()).status, '受け取り済み');

  // 苦情や返金は、店主にも必ず届く
  clearMails();
  await ask({ topic: '届いたお米の事', body: '袋が破れていました。返金してほしいです。' });
  assert.ok(mails().some((m) => m.includes('To: owner@shop.example')));
  const q = await db.get('SELECT * FROM inquiries ORDER BY id DESC LIMIT 1');
  await post('/desk/api/reply', { id: q.id, text: '申し訳ございません。店主が確かめて、ご連絡します。' }, h);
  assert.equal((await db.get('SELECT status FROM inquiries WHERE id = ?', q.id)).status, 'owner');
  assert.match(await (await fetch(`${base}/admin`)).text(), /袋が破れて/);

  // 受付係のパスワードでは、店主の管理画面に入れない
  Object.assign(config.desk, { password: 'desk-pass' });
  Object.assign(config.admin, { password: 'admin-pass' });
  const basic = (u, p) => ({ Authorization: `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}` });
  assert.equal((await fetch(`${base}/desk`, { headers: basic('muse', 'desk-pass') })).status, 200);
  assert.equal((await fetch(`${base}/admin`, { headers: basic('muse', 'desk-pass') })).status, 401);
  assert.equal((await fetch(`${base}/desk`)).status, 401);
  Object.assign(config.desk, { password: '' });
  Object.assign(config.admin, { password: '' });
});

test('銘柄えらびの質問と答えを、画面に渡す', async () => {
  const j = await (await fetch(`${base}/api/products`)).json();
  assert.equal(j.guide.questions.length, 2);
  assert.deepEqual(j.guide.picks['mochi:bento'], ['milky', 'nodoka']);
});

test('カゴ：箱の中身と「あと何kgまで同じ送料」が、送料の計算と合う', async () => {
  const quote = async (items, method = 'ship') => (await post('/api/quote', { items, method })).json();
  const a = await quote([{ productId: 'nodoka-10kg', quantity: 2 }, { productId: 'kaori-5kg', quantity: 1 }]);
  assert.equal(a.boxes.length, a.boxCount);
  assert.deepEqual(a.boxes.map((b) => b.weightKg), [20, 5]);
  assert.equal(a.total, a.subtotal + a.shippingFee);
  assert.equal(a.roomKg, 15);
  // すすめた重さまで足しても、箱も送料も増えない。それを超えると増える。
  const b = await quote([{ productId: 'nodoka-10kg', quantity: 3 }, { productId: 'kaori-5kg', quantity: 2 }]);
  assert.equal(b.shippingFee, a.shippingFee);
  assert.equal(b.roomKg, 0);
  const c = await quote([{ productId: 'nodoka-10kg', quantity: 3 }, { productId: 'kaori-5kg', quantity: 3 }]);
  assert.ok(c.shippingFee > b.shippingFee);
  assert.equal((await quote([{ productId: 'kaori-5kg', quantity: 1 }], 'pickup')).shippingFee, 0);
});

test('決まりのページ：決まっていない所は「確認中」、決まったら文が出る', async () => {
  const get = async (p) => { const r = await fetch(base + p); assert.equal(r.status, 200, p); return r.text(); };
  const { rules, undecided, legal } = config.shop;
  const kept = { rules: { ...rules }, undecided: [...undecided], email: legal.メールアドレス, open: config.open };
  config.open = false;
  for (const p of ['/legal', '/returns', '/privacy']) {
    const t = await get(p);
    assert.match(t, /noindex/);
    assert.match(t, /開店の準備中/);
    assert.match(t, /class="wait">確認中/);
  }
  // 店主が決めていない返品の約束は、どこにも出さない
  for (const p of ['/legal', '/returns']) assert.doesNotMatch(await get(p), /7日以内|お受けできません|当店負担/);
  // 送料は、実際の計算と同じ数字を出す
  assert.match(await get('/legal'), new RegExp(`1箱 ${config.shipping.feePerBox.toLocaleString('ja-JP')}円`));
  try {
    Object.assign(rules, { cancel: 'ためしの決まり<b>', defect: 'い', returns: 'う', refund: 'え' });
    config.shop.undecided = [];
    legal.メールアドレス = 'shop@example.com';
    const t = await get('/returns');
    assert.match(t, /ためしの決まり&lt;b&gt;/);
    assert.doesNotMatch(t, /class="wait"/);
    assert.doesNotMatch(await get('/legal'), /class="wait"/);
  } finally {
    Object.assign(rules, kept.rules);
    config.shop.undecided = kept.undecided;
    legal.メールアドレス = kept.email;
    config.open = kept.open;
  }
});

test('いつ届くか：注文の前に見せる発送日と、入金の後に決まる発送日が同じ', async () => {
  const { delivery, pickup } = await (await fetch(`${base}/api/products`)).json();
  assert.equal(delivery.arrivals.length, 2);
  for (const s of pickup) for (const r of s.closed) assert.ok(!s.dates.some((d) => d >= r.from && d <= r.to), s.id);
  const items = [{ productId: 'milky-5kg', quantity: 1 }];
  const { url } = await (await post('/api/checkout', { items })).json();
  const session = new URL(url).searchParams.get('session');
  const quote = await (await post('/api/quote', { items })).json();
  await fetch(`${base}/demo/pay`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ session, name: '山田 花子', email: 'hanako@example.com', phone: '090-1111-2222', zip: '4600001', address1: '愛知県名古屋市中区三の丸1-1' }) });
  const order = await (await getDb()).get('SELECT ship_date FROM orders WHERE session_id = ?', session);
  assert.equal(order.ship_date, quote.delivery.shipDate);
});
