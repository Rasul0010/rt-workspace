// «Проверь в интернете», «погугли», «посмотри в инстаграме»: he goes to the web at once. Without such
// words the AI decides by itself that the answer is not in our data (`web` in ask.ts). Used by the site and by the server.
export const wantsWeb = (t: string) => /интернет|(?:по|за)гугли|гуг[ло]л?|google|яндекс|инстаграм|instagram|фейсбук|facebook|ютуб|youtube|алибаб|alibaba|\bamazon|амазон|(?:^|\s)в (?:сети|нете|инете)(?=[\s,.!?]|$)|погод[аыуе](?![а-яё])|https?:\/\/|\binternet\b|\bonline\b|search the web|on the web|\bweather\b/i.test(t) && !/^(?:не |запомни)/i.test(t.trim());
export const SOURCES = 'Источники';
