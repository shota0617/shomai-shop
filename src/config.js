// 翔米ショップの設定。秘密情報は環境変数（.env / Cloudflare のシークレット）で、店の情報・商品はここで管理する。
// Node.js でも Cloudflare Workers でも動くよう、ファイル読み込みなどはここではしない。

/** 1銘柄につき5kgと10kgの2つを作る */
const rice = (id, name, variety, p5, p10, description) => [[5, p5, 20], [10, p10, 10]].map(([kg, price, initialStock]) => ({
  id: `${id}-${kg}kg`, name: `${name} ${kg}kg`, group: id, title: name, weightKg: kg, price, initialStock, description, photo: `/img/${id}.webp`,
  // 食品表示（精米）。精米時期は袋に印字する。
  label: { 名称: '精米（無洗米）', 原料玄米: '単一原料米', 産地: '愛知県産', 品種: variety, 産年: '令和8年産', 内容量: `${kg}kg`, 精米時期: '袋に記載', 販売者: '近藤米穀店（愛知県西尾市米津町蓮台3-1）' },
}));

// 米津本店の年始の休み。宅配も米津から送るので、同じ日は発送しない。毎年、ここを新しい年に直す。
const YONEZU_HOLIDAYS = '2027-01-01,2027-01-02,2027-01-03,2027-01-04,2027-01-05';

/** 環境変数から設定を組み立てる */
function buildConfig(source) {
  const env = (key, fallback = '') => source[key] ?? fallback;
  const list = (key, fallback = '') => env(key, fallback).split(',').map((s) => s.trim()).filter(Boolean);

  return {
    port: Number(env('PORT', '3000')),
    baseUrl: env('BASE_URL', 'http://localhost:3000').replace(/\/$/, ''),
    dataDir: env('DATA_DIR', 'data'), // Node.js で動かすときだけ使う

    // 決済（Stripe）。未設定ならデモモード（擬似決済）で動く。
    stripe: {
      secretKey: env('STRIPE_SECRET_KEY'),
      webhookSecret: env('STRIPE_WEBHOOK_SECRET'),
      // card / konbini（コンビニ払い）など。Stripeダッシュボードで有効化したものを並べる。
      paymentMethods: list('STRIPE_PAYMENT_METHODS', 'card,konbini'),
    },

    // メール送信（Resend）。未設定なら data/outbox/ に .eml として保存するだけ。
    mail: {
      resendApiKey: env('RESEND_API_KEY'),
      from: env('MAIL_FROM', '翔米 <shop@example.com>'),
      ownerTo: env('OWNER_EMAIL', 'owner@example.com'),
    },

    admin: {
      user: env('ADMIN_USER', 'admin'),
      password: env('ADMIN_PASSWORD', ''),
    },

    // 配送。送り状は配送業者が印字して集荷時に持参する運用。
    // システムは締め時刻に「送り状データCSV」を各業者の窓口メールへ自動送信する。
    shipping: {
      defaultCarrier: env('DEFAULT_CARRIER', 'yamato'), // yamato | japanpost
      carriers: {
        yamato: {
          name: 'ヤマト運輸',
          // 担当営業所（センター）のメールアドレス。送り状データと集荷依頼を送る先。
          email: env('YAMATO_EMAIL'),
          customerCode: env('YAMATO_CUSTOMER_CODE'), // ご請求先顧客コード（契約時に発行）
          freightCode: env('YAMATO_FREIGHT_CODE', '01'), // 運賃管理番号
          trackingUrl: 'https://toi.kuronekoyamato.co.jp/cgi-bin/tneko?number01=',
        },
        japanpost: {
          name: '日本郵便（ゆうパック）',
          email: env('JAPANPOST_EMAIL'),
          customerCode: env('JAPANPOST_CUSTOMER_CODE'),
          trackingUrl: 'https://trackings.post.japanpost.jp/services/srv/search/direct?searchKind=S002&locale=ja&reqCodeNo1=',
        },
      },
      cutoff: env('SHIP_CUTOFF', '12:00'), // この時刻までの入金分は当日発送。同時刻に業者へデータ送信。
      shippedNoticeAt: env('SHIPPED_NOTICE_AT', '18:00'), // 発送日のこの時刻に「発送しました」メール
      closedWeekdays: list('CLOSED_WEEKDAYS', '0').map(Number), // 0=日曜
      // 発送を休む日 YYYY-MM-DD,YYYY-MM-DD。HOLIDAYS が空なら、米津本店の休みと同じ
      holidays: list(env('HOLIDAYS') ? 'HOLIDAYS' : 'HOLIDAYS_YONEZU', YONEZU_HOLIDAYS),
      // 発送の何日後に届くかのめやす（2026-12-31 にヤマトとゆうパックの公式の検索で、名古屋から各地の中心の町あてを見た物）。
      // 運送会社が決まったら、西尾から出した時の日数で見直す。
      arrival: [{ area: '北海道・沖縄のほか', days: 1 }, { area: '北海道・沖縄', days: 2, prefectures: ['北海道', '沖縄県'] }],
      // 次の日の午前中には届きにくい所（上と同じ調べ物から）。午前中を選んだ方のメールに、ひとこと足す。
      noNextMorning: ['青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '徳島県', '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県'],
      maxBoxKg: Number(env('MAX_BOX_KG', '20')), // 1箱に入れる上限重量
      feePerBox: Number(env('SHIPPING_FEE_PER_BOX', '990')), // 1箱あたり送料（税込・全国一律）
      freeShippingFrom: Number(env('FREE_SHIPPING_FROM', '0')), // この金額以上で送料無料（0で無効。赤字になりやすいので、運賃の契約が決まるまで0）
      timeSlots: ['指定なし', '午前中', '14-16時', '16-18時', '18-20時', '19-21時'],
    },

    // AIの受付係（ミューズ）の画面 /desk のパスワード。店主の管理画面とは別の物にする。
    desk: { user: env('DESK_USER', 'muse'), password: env('DESK_PASSWORD', '') },

    // 店・ドライブスルーでの受け取り（送料なし）
    pickup: {
      leadDays: Number(env('PICKUP_LEAD_DAYS', '1')), // 早くて何日後から受け取れるか
      maxDays: 14,
      slots: ['開店〜12時', '12〜15時', '15〜18時', '18時〜閉店'],
      listAt: env('PICKUP_LIST_AT', '08:00'), // この時刻に、きょうの受け取りの一覧を店主へメール
      stores: {
        yonezu: { name: '近藤米穀店（米津本店）', address: '西尾市米津町蓮台3-1', hours: '9:00〜19:30・日曜休み', closedWeekdays: [0], holidays: list('HOLIDAYS_YONEZU', YONEZU_HOLIDAYS) },
        nagayoshi: { name: 'らいすぴあ秀幸（永吉店）', address: '西尾市永吉4丁目62', hours: '10:00〜19:00・日曜も営業', closedWeekdays: [], holidays: list('HOLIDAYS_NAGAYOSHI', '2027-01-01,2027-01-02,2027-01-03') },
      },
    },

    shop: {
      name: '翔米',
      nameKana: 'ショウマイ',
      tagline: '西尾の米屋から、毎日精米のお米を。',
      sender: {
        // ご依頼主（送り状に印字される差出人）
        name: env('SENDER_NAME', '近藤米穀店 らいすぴあ'),
        nameKana: env('SENDER_NAME_KANA', 'ｺﾝﾄﾞｳﾍﾞｲｺｸﾃﾝ'),
        zip: env('SENDER_ZIP', '445-0802'),
        address: env('SENDER_ADDRESS', '愛知県西尾市米津町蓮台3-1'),
        tel: env('SENDER_TEL', '0563-54-4001'),
      },
      // 特定商取引法に基づく表記（公開前に必ず実情報へ書き換えること）
      legal: {
        販売業者: env('LEGAL_SELLER', '近藤米穀店（らいすぴあ）'),
        運営責任者: env('LEGAL_MANAGER', '近藤 翔太'),
        所在地: env('LEGAL_ADDRESS', '〒445-0802 愛知県西尾市米津町蓮台3-1'),
        電話番号: env('LEGAL_TEL', '0563-54-4001（9:00〜19:30、日曜休み）'),
        メールアドレス: env('LEGAL_EMAIL'),
        販売価格: '各商品ページに記載（税込）',
        商品代金以外の必要料金: 'コンビニ払いの手数料はかかりません。',
        支払方法: 'クレジットカード、コンビニ払い（店での受け取りはカードのみ）',
        支払時期: 'クレジットカード：ご注文時 / コンビニ払い：ご注文後3日以内',
        引渡時期: '宅配：入金確認後、原則1〜3営業日以内に発送 / 店での受け取り：ご注文の時に選んだ日',
        販売数量: '1回のご注文で、同じお米は50まで（在庫がある分だけ）',
      },
      // 店主がまだ決めていない所。決まりのページに「確認中」と出る。店主が決めたら、ここから消す。
      undecided: ['販売業者', '運営責任者', '販売価格', '商品代金以外の必要料金', '支払方法', '支払時期', '引渡時期', '運送会社'],
      // 返品などの決まり。空の間は「確認中」と出る。店主が決めた文だけを入れる。
      rules: { cancel: '', defect: '', returns: '', refund: '' },
      keepRecords: '', // 注文と質問の記録を残しておく期間。空の間は「確認中」
    },

    // 公開の止め具。SHOP_OPEN=1 にするまで、本番では注文も決済も受け付けない（見るだけ）。
    open: env('SHOP_OPEN') === '1',
    demo: env('SHOP_DEMO') === '1',

    // 商品マスタ。価格は店頭価格（2026-12-14の価格表）を仮に入れてある。通販の価格は店主が決める。
    // id は公開したら変えないこと（注文データに残るため）。
    products: [
      ...rice('nodoka', '翔米 のどか', 'コシヒカリ', 2300, 4500, '炊きたてのつやと、ほどよい粘り。'),
      ...rice('milky', '翔米 ミルキークイーン', 'ミルキークイーン', 2350, 4600, 'もっちりした食感。冷めてもかたくなりにくい。'),
      ...rice('kaori', '翔米 あいちのかおり', 'あいちのかおり', 2200, 4300, '大きめの粒で、あっさり。毎日のおかずに合う。'),
      // 西尾にこまる：店頭価格の記録が無いので、店主が値段を決めたら足す（写真は /img/nikomaru.webp）。
    ],

    // 銘柄えらびの助け。説明は https://ricepia.jp/ の銘柄の紹介にある事だけを書く。
    // picks は「食感:よく食べる物」→ [おすすめ, もう1つの候補]。銘柄を足したら、ここも見直す。
    guide: {
      questions: [
        { id: 'texture', title: '1. どんなごはんが好きですか', options: { mochi: 'もっちり', assari: 'あっさり', any: 'まだ分からない' } },
        { id: 'meal', title: '2. よく食べるのは', options: { bento: 'おにぎり・お弁当', washoku: '和食のおかず', curry: 'カレー' } },
      ],
      why: {
        nodoka: 'やわらかな粘りと、ひかえめな甘み。和食によく合います。',
        milky: '粘りが強く、もちもち。冷めてもかたくなりにくいので、おにぎりやお弁当に。',
        kaori: '大粒で、あっさり。和食にもカレーにも合います。',
      },
      picks: {
        'mochi:bento': ['milky', 'nodoka'], 'mochi:washoku': ['nodoka', 'milky'], 'mochi:curry': ['milky', 'kaori'],
        'assari:bento': ['kaori', 'milky'], 'assari:washoku': ['kaori', 'nodoka'], 'assari:curry': ['kaori', 'nodoka'],
        'any:bento': ['milky', 'nodoka'], 'any:washoku': ['nodoka', 'kaori'], 'any:curry': ['kaori', 'nodoka'],
      },
    },
  };
}

export const config = {};

/** 環境変数（Node.js は process.env、Workers は env）を読み込み直す。import 済みの config も更新される。 */
export function initConfig(source) {
  for (const k of Object.keys(config)) delete config[k];
  Object.assign(config, buildConfig(source ?? {}));
  return config;
}

initConfig(globalThis.process?.env);

// 試しの動き（擬似決済・パスワードなしの管理画面）は、手元で npm start した時だけ。公開先では決して動かさない。
export const isDemo = () => config.demo && !config.stripe.secretKey;
