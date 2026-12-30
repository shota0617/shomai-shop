// 決まりのページ：特定商取引法の表記（/legal）、返品・取り消し（/returns）、個人情報の扱い（/privacy）。
// 店主がまだ決めていない所は「確認中」と出す。決まったら src/config.js の shop.undecided と shop.rules を直す。
import { config } from './config.js';
import { esc } from './admin.js';

const yen = (n) => `${n.toLocaleString('ja-JP')}円`;
const WAIT = '<span class="wait">確認中</span>';
const ASK = '<a href="/contact.html">質問のページ</a>';
const tel = () => `<a href="tel:${esc(config.shop.sender.tel.replace(/\D/g, ''))}">${esc(config.shop.sender.tel)}</a>`;

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><!-- 開店する時に、この行を消す -->
<title>${title} ｜ 翔米</title>
<style>*{box-sizing:border-box}body{font-family:'Noto Sans JP','Hiragino Sans',sans-serif;background:#f5f2eb;color:#2d2d1e;margin:0;padding:16px 16px 60px;line-height:1.8;font-size:16px}
main{max-width:640px;margin:auto}h1{font-size:24px;line-height:1.4;margin:8px 0 12px}h2{font-size:19px;line-height:1.5;margin:0 0 8px}a{color:#0c3f8f}
.nav{display:inline-flex;align-items:center;min-height:44px}.c{background:#fff;border:1px solid #e8e4d8;border-radius:14px;padding:16px;margin:0 0 12px}
.note{background:#fff8ee;border:1px solid #e8d8b0;color:#6b5218;border-radius:12px;padding:12px 14px;margin:0 0 14px}
.wait{display:inline-block;background:#fff0c2;color:#6b4e00;border-radius:6px;padding:0 8px;font-size:15px;font-weight:700}
dl{margin:0}dt{font-weight:700;color:#0c3f8f;margin-top:12px;padding-top:12px;border-top:1px solid #e8e4d8}dt:first-child{margin-top:0;padding-top:0;border:0}dd{margin:0;overflow-wrap:anywhere}
ul{margin:0 0 10px;padding-left:1.3em}p{margin:0 0 8px}p:last-child{margin-bottom:0}footer a{display:flex;align-items:center;min-height:44px}</style></head>
<body><main><a class="nav" href="/">← お米を選ぶ画面へ</a><h1>${title}</h1>
${config.open ? '' : '<p class="note">開店の準備中です。ご注文は、まだお受けしていません。「確認中」の所は、開店までに決めて、ここに書きます。</p>'}
${body}
<footer><a href="/returns">返品・取り替え・取り消し</a><a href="/privacy">個人情報の扱い</a><a href="/legal">特定商取引法に基づく表記</a><a href="/contact.html">質問する・注文のようすを見る</a></footer>
</main></body></html>`;
}

const list = (rows) => `<dl class="c">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;

/** 決まった文があればその文、無ければ「確認中」 */
const rule = (text) => (text ? esc(text) : WAIT);

export function legalPage() {
  const { shipping, shop } = config;
  const fee = `宅配の送料：1箱 ${yen(shipping.feePerBox)}（全国一律・1箱に${shipping.maxBoxKg}kgまで）${shipping.freeShippingFrom ? `。${yen(shipping.freeShippingFrom)}以上のご注文は無料` : ''}。お店での受け取りは、送料なし。`;
  const rows = { ...shop.legal, 商品代金以外の必要料金: `${fee}${shop.legal.商品代金以外の必要料金}` };
  return page('特定商取引法に基づく表記', list(Object.entries(rows).map(([k, v]) => [
    esc(k),
    !v ? WAIT : `${esc(v)}${shop.undecided.includes(k) ? `<br>${WAIT} 今は仮の内容です` : ''}`,
  ]).concat([['返品・取り替え・取り消し', `${Object.values(shop.rules).every(Boolean) ? '' : `${WAIT}<br>`}<a href="/returns">くわしいページを見る</a>`]])));
}

export function returnsPage() {
  const r = config.shop.rules;
  return page('返品・取り替え・取り消し', `${list([
    ['注文の取り消し', rule(r.cancel)],
    ['お米に問題があった時・ちがう物が届いた時', rule(r.defect)],
    ['お客様のご都合での返品', rule(r.returns)],
    ['返金のしかた', rule(r.refund)],
  ])}
<div class="c"><h2>困った時の連絡先</h2>
<ul><li>${ASK}から送る</li><li>お急ぎの時は、お電話：${tel()}</li></ul>
<p>注文番号が分かると、早くお調べできます。</p>
<p>受付は、AIの受付係ミューズがします。返金や取り替え、取り消しは、店主が決めて、ご連絡します。</p></div>`);
}

export function privacyPage() {
  const { shop } = config;
  return page('個人情報の扱い', `${list([
    ['ご注文の時にお聞きする事', 'お名前、メールアドレス、電話番号。宅配の時は、ご住所と、届けてほしい時間も。'],
    ['ご質問の時にお聞きする事', 'お名前、メールアドレス、ご質問の文。注文番号は、ある方だけ。'],
    ['使いみち', 'お米のお届けとお渡し、注文のお知らせのメール、ご質問へのお返事、返金や取り替えなどのご連絡に使います。'],
    ['カードの番号', '決済の会社（Stripe）の画面で入れていただきます。店は、カードの番号を受け取りません。'],
  ])}
<div class="c"><h2>AIの受付係が見る物</h2>
<p>ご質問と注文のご案内は、AIの受付係ミューズ（外の会社のAI）がします。</p>
<ul><li>見る物：ご質問の文、注文番号、お米の種類と数、受け取り方、注文の進みぐあい</li><li>見せない物：お名前、ご住所、電話番号、メールアドレスの欄</li></ul>
<p>ご質問の文に書いた事は、AIが読みます。ご住所やカードの番号は、書かないでください。</p></div>
<div class="c"><h2>お預けする会社</h2>
<p>仕事に要る分だけ、次の会社に預けます。海外の会社もあります。</p>
<ul><li>決済：Stripe</li><li>メールを送る：Resend</li><li>サイトと注文の記録を置く：Cloudflare</li><li>お米を届ける：運送会社（お名前、ご住所、電話番号）${shop.undecided.includes('運送会社') ? ` ${WAIT}` : ''}</li></ul>
<p>このほかの人や会社には、法律で決められた時か、ご本人の同意がある時だけ渡します。</p></div>
${list([
    ['お使いのスマホ・パソコンに残る物', 'カゴに入れたお米の種類と数だけです。お名前などは残しません。広告のための印は、このサイトに入れていません。'],
    ['記録を残しておく期間', rule(shop.keepRecords)],
    ['ご自分の情報を見たい・直したい・消したい時', `${ASK}か、お電話（${tel()}）でご連絡ください。ご本人か確かめてから、お返事します。`],
    ['情報を預かる店', `${esc(shop.legal.販売業者)}<br>${esc(shop.legal.所在地)}`],
  ])}`);
}
