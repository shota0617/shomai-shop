import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { jaDate } from '../src/calendar.js';
import { arrivalsFor } from '../src/delivery.js';
import * as mails from '../src/emails.js';

const order = (x = {}) => ({
  order_no: 'SHO-20270106-0001', email: 'hanako@example.com', name: '山田 花子', phone: '090-1111-2222',
  zip: '460-0001', address1: '愛知県名古屋市中区三の丸1-1', address2: '', time_slot: '18-20時', carrier: 'yamato', ship_date: '2027-01-06',
  items_json: JSON.stringify([{ name: '翔米 のどか 10kg', price: 4500, quantity: 2 }, { name: '翔米 のどか 5kg', price: 2300, quantity: 1 }]),
  subtotal: 11300, shipping_fee: 1980, total: 13280, ...x,
});
const boxes = (...nos) => nos.map((tracking_no, i) => ({ box_no: i + 1, tracking_no }));
const pickup = { store: 'nagayoshi', pickup_date: '2027-01-10', slot: '12〜15時' };
const store = { carrier: 'pickup', zip: '', address1: '', address2: '', time_slot: '12〜15時', shipping_fee: 0, total: 11300 };

test('日付は「1月6日（水）」の形で書く', () => {
  assert.equal(jaDate('2027-01-06'), '1月6日（水）');
  assert.equal(jaDate('2026-12-31'), '12月31日（木）');
});

test('届く日のめやすは、お届け先の都道府県で変わる', () => {
  const dates = (a) => arrivalsFor('2026-12-31', a).map((x) => x.date);
  for (const a of ['愛知県西尾市', '京都府京都市', '東京都千代田区', '神奈川県横浜市', '大阪府大阪市']) assert.deepEqual(dates(a), ['2027-01-01'], a);
  for (const a of ['北海道札幌市', '沖縄県那覇市']) assert.deepEqual(dates(a), ['2027-01-02'], a);
  for (const a of ['', null, '札幌市中央区', 'Hokkaido Sapporo']) assert.equal(dates(a).length, 2, a); // 分からない時は両方
});

test('宅配のメール：発送日・届く日・合計・連絡先が入る', () => {
  const { subject, text, to } = mails.orderConfirmedMail(order());
  assert.equal(to, 'hanako@example.com');
  assert.match(subject, /ご注文ありがとうございます/);
  for (const w of ['発送する日：1月6日（水）', '届く日：1月7日（木）ごろ', '時間：18〜20時', '送料：1,980円', '合計：13,280円', '/contact.html', config.shop.sender.tel]) assert.ok(text.includes(w), w);
  assert.doesNotMatch(text, /午前中に/);
  // 午前中に届きにくい所だけ、ひとこと足す
  assert.doesNotMatch(mails.orderConfirmedMail(order({ time_slot: '午前中' })).text, /午後になる事/);
  assert.match(mails.orderConfirmedMail(order({ time_slot: '午前中', address1: '宮城県仙台市青葉区1-1' })).text, /午後になる事があります/);
});

test('発送のメール：荷物の番号が、ある時・一部だけの時・無い時', () => {
  const all = mails.shippedMail(order(), boxes('412345678901', '412345678902')).text;
  assert.match(all, /・2箱目：412345678902\nhttps:\/\/toi\.kuronekoyamato/);
  assert.doesNotMatch(all, /分かったらメール/);
  assert.match(all, /発送した日：1月6日（水）/);
  assert.match(all, /サッと1回すすいで/);
  assert.match(mails.shippedMail(order(), boxes('412345678901', null)).text, /412345678901[\s\S]*ほかの箱の番号は、分かったら/);
  const none = mails.shippedMail(order(), boxes(null)).text;
  assert.match(none, /見られます）\n番号は、分かったらメール/);
  assert.match(mails.trackingMail(order(), boxes('412345678901')).text, /・412345678901\n/); // 1箱の時は「1箱目」と書かない
});

test('店受け取りのメール：店・日・時間が入り、宅配の事は書かない', () => {
  for (const f of [mails.pickupConfirmedMail, mails.pickupReadyMail]) {
    const { text } = f(order(store), pickup);
    for (const w of ['1月10日（日）', '12〜15時', 'らいすぴあ秀幸', '西尾市永吉4丁目62', '送料：なし', '合計：11,300円', 'ドライブスルー']) assert.ok(text.includes(w), w);
    assert.doesNotMatch(text, /お届け先|発送|〒/);
  }
});

test('お客様へのメールには、電話番号・変な値・約束の文を入れない', () => {
  const o = order();
  const list = [mails.awaitingPaymentMail(order({ ship_date: null })), mails.orderConfirmedMail(o), mails.shippedMail(o, boxes(null)), mails.trackingMail(o, boxes('1')), mails.pickupConfirmedMail(order(store), pickup), mails.pickupReadyMail(order(store), pickup)];
  for (const { subject, text } of list) {
    assert.ok(subject.includes(o.order_no));
    assert.doesNotMatch(text, /undefined|null|NaN|Invalid/, subject);
    assert.ok(!text.includes(o.phone), subject);
    assert.doesNotMatch(text, /返金|値引|無料で|新米|日本一|最安/, subject);
    assert.doesNotMatch(text, /\n{3,}/, subject);
  }
  assert.match(mails.orderConfirmedMail(order({ name: '' })).text, /^お客様へ\n/);
});
