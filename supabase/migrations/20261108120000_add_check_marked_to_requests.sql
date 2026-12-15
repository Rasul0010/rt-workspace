/*
# Add «Отмечено» mark to requests

1. Modified Tables
- `requests`
  - `check_marked` (boolean, default false) — the «Отмечено» mark shown on
    cards in the «Подтверждено» column of the «Запросы» section.

2. Security
- No policy changes: existing anon/authenticated CRUD policies on `requests`
  already cover the new column.
*/

ALTER TABLE public.requests
  ADD COLUMN IF NOT EXISTS check_marked boolean NOT NULL DEFAULT false;
