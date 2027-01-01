// 宅配の「いつ発送して、いつごろ届くか」と、休みの日のまとめ。注文の前に画面に出す。
import { config } from './config.js';
import { jstParts, addDays, isBusinessDay, shipDateFor } from './calendar.js';

/** from から days 日の間の休みを、続いている日ごとにまとめる → [{ from, to }] */
export function closedRanges(from, days, rules) {
  const ranges = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    if (isBusinessDay(d, rules)) continue;
    const last = ranges.at(-1);
    if (last && addDays(last.to, 1) === d) last.to = d; else ranges.push({ from: d, to: d });
  }
  return ranges;
}

/** お届け先の住所に合う「届く日のめやす」。都道府県が読み取れない時は、全部を返す → [{ area, date }] */
export function arrivalsFor(shipDate, address) {
  const all = config.shipping.arrival.map((a) => ({ ...a, date: addDays(shipDate, a.days) }));
  const pref = String(address ?? '').trim().match(/^(北海道|東京都|大阪府|京都府|[^\s\d]{2,3}県)/)?.[1];
  const hit = pref && (all.find((a) => a.prefectures?.includes(pref)) ?? all.find((a) => !a.prefectures));
  return (hit ? [hit] : all).map(({ area, date }) => ({ area, date }));
}

/** いま支払いが済んだ時の、発送日と届く日のめやす（発送日は、入金の時の計算と同じ物を使う） */
export function deliveryPlan(now = new Date()) {
  const { cutoff, arrival } = config.shipping;
  const shipDate = shipDateFor(now, config.shipping);
  return {
    shipDate,
    cutoff,
    arrivals: arrival.map(({ area, days }) => ({ area, date: addDays(shipDate, days) })),
    closed: closedRanges(jstParts(now).date, 14, config.shipping),
  };
}
