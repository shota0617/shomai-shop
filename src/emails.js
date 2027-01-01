// メール文面。お客様への文は、短い文で、大事な事（いつ・どこで・いくら）を先に書く。
import { config } from './config.js';
import { trackingUrl } from './carriers.js';
import { jaDate } from './calendar.js';
import { arrivalsFor } from './delivery.js';

const yen = (n) => `${n.toLocaleString('ja-JP')}円`;
const shop = () => config.shop.name;

/** お客様あてのメールの形：宛名 → 文のまとまり（空の物は出さない）→ 困った時の連絡先と店の名前 */
function letter(order, subject, ...parts) {
  const s = config.shop.sender;
  return {
    to: order.email,
    subject: `【${shop()}】${subject}`,
    text: `${[order.name ? `${order.name} 様` : 'お客様へ', ...parts, `■ 困った時・聞きたい時
${config.baseUrl}/contact.html
上のページから送ってください。AIの受付係ミューズがお返事します。
注文のようすも、注文番号とメールアドレスで見られます。
お急ぎの時は、お電話ください：${s.tel}`, `――――――――――――
${shop()}（${s.name}）
${s.address}
${config.baseUrl}`].filter(Boolean).join('\n\n')}\n`,
  };
}

/** 注文の中身。「お米の代金 ＋ 送料 ＝ 合計」が見て分かるように並べる */
function orderLines(order, paid) {
  return [
    '■ ご注文の中身',
    `注文番号：${order.order_no}`,
    ...JSON.parse(order.items_json).map((i) => `・${i.name} × ${i.quantity}　${yen(i.price * i.quantity)}`),
    `送料：${order.shipping_fee ? yen(order.shipping_fee) : 'なし'}`,
    `合計：${yen(order.total)}（税込${paid ? '・お支払い済み' : ''}）`,
  ].join('\n');
}

const addressLines = (order) => `■ お届け先\n〒${order.zip}\n${`${order.address1} ${order.address2 ?? ''}`.trim()}\n${order.name} 様`;
const slotText = (slot) => (slot === '指定なし' ? '指定なし' : slot.replace('-', '〜'));

/** 届く日のめやす。北海道・沖縄かどうかは、お届け先の都道府県で決める */
function arrivalLines(order) {
  const list = arrivalsFor(order.ship_date, order.address1);
  return [
    ...(list.length === 1 ? [`届く日：${jaDate(list[0].date)}ごろ`] : list.map((a) => `届く日（${a.area}）：${jaDate(a.date)}ごろ`)),
    `時間：${slotText(order.time_slot)}`,
    '雪や年末年始、離島は、もっとかかる事があります。',
    order.time_slot === '午前中' && config.shipping.noNextMorning.some((x) => order.address1.startsWith(x)) ? 'お届け先が遠いので、午前中に間に合わず、午後になる事があります。' : '',
  ].filter(Boolean).join('\n');
}

function pickupLines(p) {
  const s = config.pickup.stores[p.store];
  return `■ 受け取り\n日：${jaDate(p.pickup_date)}\n時間：${p.slot}\nお店：${s.name}\n住所：${s.address}\n開いている時間：${s.hours}`;
}
const HOW_TO_PICKUP = '店頭でも、ドライブスルーでも受け取れます。「ネットで注文しました」と、お名前か注文番号をお伝えください。';

export function pickupConfirmedMail(order, p) {
  return letter(order, `ご注文ありがとうございます（${order.order_no}）`,
    'ご注文ありがとうございます。お支払いが済みました。',
    'お米の用意ができたら、もう一度メールします。そのメールが届いてから、お店にお越しください。',
    pickupLines(p), HOW_TO_PICKUP, orderLines(order, true));
}

export function pickupReadyMail(order, p) {
  return letter(order, `お米の用意ができました（${order.order_no}）`,
    'お米の用意ができました。お店でお待ちしています。',
    pickupLines(p), HOW_TO_PICKUP,
    'この日に来られなくなった時は、下の連絡先へお知らせください。',
    orderLines(order, true));
}

export function pickupListMail(date, rows) {
  return { to: config.mail.ownerTo, subject: `【${shop()}】きょうの受け取り ${rows.length}件（${date.replaceAll('-', '/')}）`,
    text: `${rows.map((o) => `■ ${config.pickup.stores[o.store].name}　${o.slot}\n  ${o.order_no}　${o.name} 様\n  ${JSON.parse(o.items_json).map((i) => `${i.name}×${i.quantity}`).join('、')}`).join('\n\n')}\n\n用意できたら、管理画面で「用意できた」を押してください。お客様へメールが届きます。\n${config.baseUrl}/admin` };
}

export function awaitingPaymentMail(order) {
  return letter(order, `お支払いをお待ちしています（${order.order_no}）`,
    'ご注文ありがとうございます。まだ、お支払いが済んでいません。',
    `■ これからする事
コンビニでお支払いください。払い方と期限は、決済の会社（Stripe）から届く別のメールに書いてあります。
期限を過ぎると、このご注文は無くなります。その時は、もう一度ご注文ください。`,
    'お支払いが済んだら、発送する日をメールでお知らせします。',
    orderLines(order, false), addressLines(order));
}

export function orderConfirmedMail(order) {
  return letter(order, `ご注文ありがとうございます（${order.order_no}）`,
    'ご注文ありがとうございます。お支払いが済みました。',
    `■ いつ届くか（めやす）\n発送する日：${jaDate(order.ship_date)}\n${arrivalLines(order)}`,
    '発送したら、もう一度メールします。',
    `${addressLines(order)}\nまちがいがあれば、発送の前に、下の連絡先へお知らせください。`,
    orderLines(order, true));
}

const trackingLines = (order, boxes) => boxes.filter((b) => b.tracking_no)
  .map((b) => `・${boxes.length > 1 ? `${b.box_no}箱目：` : ''}${b.tracking_no}\n${trackingUrl(order.carrier, b.tracking_no)}`).join('\n');
const LATER = '番号は、分かったらメールでお知らせします。';

export function shippedMail(order, boxes) {
  const tracking = trackingLines(order, boxes);
  const missing = boxes.some((b) => !b.tracking_no);
  return letter(order, `お米を発送しました（${order.order_no}）`,
    `お米を発送しました。${config.shipping.carriers[order.carrier].name}が、${boxes.length}箱お届けします。`,
    `■ いつ届くか（めやす）\n発送した日：${jaDate(order.ship_date)}\n${arrivalLines(order)}`,
    `■ 荷物の番号（今どこにあるか見られます）\n${[tracking, missing ? (tracking ? `ほかの箱の${LATER}` : LATER) : ''].filter(Boolean).join('\n')}`,
    '■ 炊く時\n無洗米です。サッと1回すすいでから、炊いてください。',
    addressLines(order), orderLines(order, true));
}

export function trackingMail(order, boxes) {
  return letter(order, `荷物の番号のお知らせ（${order.order_no}）`,
    '発送したお米の、荷物の番号です。今どこにあるか、リンクから見られます。',
    `■ 荷物の番号\n${trackingLines(order, boxes)}`);
}

export function carrierRequestMail(carrier, date, boxCount, csv) {
  const c = config.shipping.carriers[carrier];
  const s = config.shop.sender;
  return {
    to: c.email || config.mail.ownerTo,
    subject: `【集荷依頼・送り状データ】${s.name} ${date.replaceAll('-', '/')} ${boxCount}個口`,
    text: [
      c.email ? `${c.name} ご担当者様` : `※ ${c.name}の窓口メール（.env の ${carrier === 'yamato' ? 'YAMATO_EMAIL' : 'JAPANPOST_EMAIL'}）が未設定のため、店主宛てに送っています。業者へ転送してください。`,
      '',
      'いつもお世話になっております。',
      `本日 ${date.replaceAll('-', '/')} の集荷をお願いいたします。`,
      `個数：${boxCount}個口（お米）`,
      '送り状データ（CSV）を添付しますので、印字した送り状を集荷時にお持ちください。',
      '発行後、伝票番号入りのデータをこのメールへご返信いただけますと幸いです。',
      '',
      `${s.name}`,
      `〒${s.zip} ${s.address}`,
      `TEL ${s.tel}`,
      c.customerCode ? `お客様コード ${c.customerCode}` : '',
    ].join('\n'),
    attachments: [{ filename: `${carrier}-${date}.csv`, content: csv }],
  };
}

export function packingListMail(date, shipments, stockAlerts) {
  const blocks = shipments.map(({ order, boxes }) => {
    const boxLines = boxes
      .map((b) => `  [${b.box_no}/${boxes.length}箱目・${b.size}サイズ] ${JSON.parse(b.contents_json).map((c) => `${c.name}×${c.quantity}`).join('、')}`)
      .join('\n');
    return `■ ${order.order_no}　${order.name} 様（${config.shipping.carriers[order.carrier].name}）\n${boxLines}`;
  });
  const totalBoxes = shipments.reduce((n, s) => n + s.boxes.length, 0);
  return {
    to: config.mail.ownerTo,
    subject: `【${shop()}】本日の発送 ${totalBoxes}箱（${date.replaceAll('-', '/')}）`,
    text: [
      `本日の発送は ${shipments.length}件・${totalBoxes}箱です。`,
      '送り状は集荷時に業者が持参します。下の内容で箱詰めして、送り状を貼って渡すだけでOKです。',
      '',
      ...blocks,
      '',
      stockAlerts.length ? `⚠ 在庫が少なくなっています：\n${stockAlerts.join('\n')}\n` : '',
      `管理画面：${config.baseUrl}/admin`,
    ].join('\n'),
  };
}
