import { useCallback, useEffect, useState } from 'react';
import { readMarks, saveNote, type Notes } from './askedMoney';

/** «Поставщики → Оплата»: which orders are shown in «Бухгалтер» as pale lines, and which are counted there already. */
export function useBookMarks(owner: string, on: boolean) {
  const [all, setAll] = useState<{ notes: Notes; counted: string[] } | null>(null), [busy, setBusy] = useState(''), [wrong, setWrong] = useState('');
  useEffect(() => {
    if (!on) return;
    let here = true;
    const pull = () => { if (document.visibilityState === 'visible') void readMarks(owner).then(m => { if (here) setAll(m); }, () => undefined); };
    pull(); document.addEventListener('visibilitychange', pull);
    return () => { here = false; document.removeEventListener('visibilitychange', pull); };
  }, [owner, on]);
  const of = (id: string, asked: boolean): 'off' | 'on' | 'counted' | null => (!all ? null : all.counted.includes(id) ? 'counted' : all.notes[id]?.on ?? asked ? 'on' : 'off');
  const mark = useCallback(async (id: string, text: { code: string; name: string }, yes: boolean) => {
    setBusy(id); setWrong('');
    try { const notes = await saveNote(owner, id, text, yes ? { on: true } : { on: false, givers: [] }); setAll(a => a && { ...a, notes }); } catch (e) { setWrong(e instanceof Error ? e.message : 'Не получилось сохранить'); } finally { setBusy(''); }
  }, [owner]);
  const again = useCallback(() => { void readMarks(owner).then(setAll, () => undefined); }, [owner]);
  return { of, mark, again, busy, wrong };
}
