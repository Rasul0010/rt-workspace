import { asksForReport } from './dogBrain';
import { HEADS, low, partAsked } from './dayStory';

// «Дай отчёт» on the whole screen: Джорджик in the middle and four chats around him, one for each part of the report.

/** place: the corner on a computer. The order is the same as of the report's parts. */
export const DESK = [
  { name: 'Бухгалтерия', ask: 'Спросите про оплаты', place: 'lg:col-start-3 lg:row-start-1' },
  { name: 'Доставки', ask: 'Спросите про доставки', place: 'lg:col-start-1 lg:row-start-1' },
  { name: 'Заказы', ask: 'Спросите про заказы', place: 'lg:col-start-1 lg:row-start-2' },
  { name: 'Напоминания', ask: 'Спросите про напоминания', place: 'lg:col-start-3 lg:row-start-2' },
];

/** The report as it is now; a day («за вчера», «итоги дня») is answered in one chat. */
export const asksForDesk = (text: string) => {
  const t = low(text);
  if (!/отчет/.test(t) || /вчера|сегодня|за день|на день|дневн|недел|месяц|итог/.test(t)) return false;
  return asksForReport(text) || (t.split(' ').length <= 9 && /по (?:всем |четырем |каждому |разным )*(?:направлени|раздел|отрасл|чатам)/.test(t));
};

/** «С чего начать?», «что делать первым?» */
export const asksForStart = (text: string) => /^(?:(?:джордж\S*|а|и|ну|так|скажи|мне|тогда) )*(?:с чего (?:мне |нам |лучше )*(?:начать|начинать|начнем)|что (?:мне |нам |надо |нужно )*(?:делать|сделать) (?:первым|сначала|в первую очередь))/.test(low(text));

/** Which chat is named: «бухгалтерия», «доставки», «дальше»; from: where he is now, -1 = the middle. */
export function deskPart(text: string, from: number): number {
  if (/^(?:(?:джордж\S*|а|и|ну|теперь|давай|покажи|открой|расскажи|что|там|про|по|в) )*бухгалтери\S*$/.test(low(text))) return 0;
  return partAsked(text, [{ role: 'assistant', text: (from < 0 ? HEADS : [HEADS[from]]).map(h => `## ${h}`).join('\n') }]);
}
