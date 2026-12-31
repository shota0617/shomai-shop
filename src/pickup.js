// 店・ドライブスルーでの受け取り。お店ごとの受け取れる日を計算し、注文と結び付ける。
import { config } from './config.js';
import { jstParts, addDays, isBusinessDay } from './calendar.js';
import { closedRanges } from './delivery.js';

export const PICKUP = 'pickup'; // orders.carrier に入れる印（宅配の処理に混ざらないようにする）

/** お店ごとに、選べる日を返す（きょうの注文は、早くて次の日から） */
export function pickupOptions(now = new Date()) {
  const { date } = jstParts(now);
  return Object.entries(config.pickup.stores).map(([id, s]) => {
    const dates = [];
    for (let i = config.pickup.leadDays; i <= config.pickup.maxDays; i++) {
      const d = addDays(date, i);
      if (isBusinessDay(d, s)) dates.push(d);
    }
    return { id, name: s.name, address: s.address, hours: s.hours, dates, closed: closedRanges(addDays(date, config.pickup.leadDays), config.pickup.maxDays - config.pickup.leadDays + 1, s), slots: config.pickup.slots };
  });
}

/** 選んだ受け取りが正しければ { store, date, slot } を返す。だめなら理由の文を返す。 */
export function checkPickup({ store, date, slot } = {}, now = new Date()) {
  const s = pickupOptions(now).find((x) => x.id === store);
  if (!s) return { error: '受け取るお店を選んでください' };
  if (!s.dates.includes(date)) return { error: '受け取る日を選び直してください（お休みの日は選べません）' };
  if (!s.slots.includes(slot)) return { error: '受け取る時間を選んでください' };
  return { store, date, slot };
}

export const storeName = (id) => config.pickup.stores[id]?.name ?? id;
