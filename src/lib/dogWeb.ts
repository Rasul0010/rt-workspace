// «Проверь в интернете», «погугли», «посмотри в инстаграме»: only when the user asks in words, he looks
// on the web. Used by the site and by the server.
export const wantsWeb = (t: string) => /интернет|(?:по|за)гугли|гугл|google|яндекс|инстаграм|instagram|фейсбук|facebook|ютуб|youtube|алибаб|alibaba|\bamazon|амазон|(?:^|\s)в сети(?=\s|$)|https?:\/\//i.test(t) && !/^(?:не |запомни)/i.test(t.trim());
export const SOURCES = 'Источники';
