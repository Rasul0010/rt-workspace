import { supabase } from './supabase';

// The code of «Бухгалтер» and «Бухгалтерия». It is never in the code of the site (that is public):
// Supabase keeps only its hash and answers yes or no (supabase/security.sql).
export type Section = 'accountant' | 'delivery';
/** A code changed on this device before the codes moved to Supabase. It works here until it is changed again. */
const OLD: Record<Section, string> = { accountant: 'workspace_accountant_pw', delivery: 'workspace_delivery_pw' };

/** Is the code right? Throws when there is no answer. */
export async function checkSection(section: Section, code: string): Promise<boolean> {
  const own = localStorage.getItem(OLD[section]);
  if (own !== null) return code === own;
  const { data, error } = await supabase.rpc('section_check', { which: section, code });
  if (error) throw error;
  return data === true;
}

/** Call only after checkSection. */
export async function changeSection(section: Section, code: string): Promise<void> {
  const { error } = await supabase.rpc('section_set', { which: section, code });
  if (error) throw error;
  localStorage.removeItem(OLD[section]);
}
