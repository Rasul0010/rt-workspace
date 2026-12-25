// For which cars a supplier has parts. Kept among his kinds as «cars:japanese», so the base needs no new column. Pure.

/** What parts he sells: of the car maker or of other makers. */
export const PARTS: { id: string; label: string }[] = [{ id: 'genuine', label: 'Genuine' }, { id: 'aftermarket', label: 'Aftermarket' }];
export const partsOf = (kinds: string[]) => PARTS.filter(p => kinds.includes(p.id)).map(p => p.label);

export interface Cars { id: string; label: string; /** found by the search too */ makes: string; /** a part of the European ones */ europe?: boolean }
export const CARS: Cars[] = [
  { id: 'cars:japanese', label: 'Японские', makes: 'Toyota, Lexus, Nissan, Infiniti, Honda, Acura, Mazda, Mitsubishi, Subaru, Suzuki, Isuzu, Daihatsu, Hino' },
  { id: 'cars:korean', label: 'Корейские', makes: 'Hyundai, Kia, Genesis, SsangYong, Daewoo' },
  { id: 'cars:chinese', label: 'Китайские', makes: 'Chery, Geely, Haval, Great Wall, BYD, Changan, MG, JAC, Jetour, Exeed, Omoda, GAC, Hongqi' },
  { id: 'cars:american', label: 'Американские', makes: 'Ford, Chevrolet, GMC, Cadillac, Jeep, Dodge, Chrysler, Lincoln, RAM, Tesla' },
  { id: 'cars:european', label: 'Европейские', makes: '' },
  { id: 'cars:german', label: 'Немецкие', makes: 'Mercedes-Benz, BMW, Audi, Volkswagen, VW, Porsche, Opel, MAN, Mini', europe: true },
  { id: 'cars:french', label: 'Французские', makes: 'Renault, Peugeot, Citroen, DS', europe: true },
  { id: 'cars:italian', label: 'Итальянские', makes: 'Fiat, Alfa Romeo, Lancia, Maserati, Ferrari, Lamborghini, Iveco', europe: true },
  { id: 'cars:british', label: 'Британские', makes: 'Land Rover, Range Rover, Jaguar, Bentley, Rolls-Royce, Aston Martin', europe: true },
  { id: 'cars:swedish', label: 'Шведские', makes: 'Volvo, Scania, Saab', europe: true },
  { id: 'cars:czech', label: 'Чешские', makes: 'Skoda', europe: true },
  { id: 'cars:spanish', label: 'Испанские', makes: 'Seat, Cupra', europe: true },
  { id: 'cars:romanian', label: 'Румынские', makes: 'Dacia', europe: true },
  { id: 'cars:russian', label: 'Российские', makes: 'Lada, GAZ, UAZ, KAMAZ' },
  { id: 'cars:indian', label: 'Индийские', makes: 'Tata, Mahindra' },
];
const EUROPE = 'cars:european';
export const carsOf = (kinds: string[]) => CARS.filter(c => kinds.includes(c.id));
/** «Европейские» are all of them, the French and the German too. */
export const hasCars = (kinds: string[], id: string) => kinds.includes(id) || (kinds.includes(EUROPE) && !!CARS.find(c => c.id === id)?.europe);
export const allCars = (kinds: string[]) => CARS.every(c => hasCars(kinds, c.id));
/** «Все» on and off; the other kinds stay. */
export const setAllCars = (kinds: string[], on: boolean) => [...kinds.filter(k => !k.startsWith('cars:')), ...(on ? CARS.map(c => c.id) : [])];
/** Words for the search: «японские», «Toyota». */
export const carWords = (kinds: string[]) => CARS.filter(c => hasCars(kinds, c.id)).map(c => `${c.label} ${c.makes}`).join(' ');
/** One mark on or off. «Европейские» stands for every European country: without one of them the others stay. */
export function flipCar(kinds: string[], id: string): string[] {
  const countries = CARS.filter(c => c.europe).map(c => c.id), on = hasCars(kinds, id);
  if (id === EUROPE) return on ? kinds.filter(k => k !== EUROPE && !countries.includes(k)) : [...kinds.filter(k => !countries.includes(k)), EUROPE];
  if (!on) return [...kinds, id];
  const rest = kinds.filter(k => k !== id);
  return kinds.includes(EUROPE) && countries.includes(id) ? [...rest.filter(k => k !== EUROPE && !countries.includes(k)), ...countries.filter(c => c !== id)] : rest;
}
