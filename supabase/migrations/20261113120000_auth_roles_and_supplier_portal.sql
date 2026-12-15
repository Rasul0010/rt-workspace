/*
  Real access control (Supabase Auth + Row Level Security)

  Before: every table allowed the public "anon" key to read and write, and the
  login was only checked in the browser. After this migration:
    - Everyone signs in with a Supabase Auth account (email + password).
    - public.app_users says who is who: admin, assistant or supplier.
    - All business tables are readable/writable ONLY by admin and assistant.
    - A supplier has NO table access at all. They get their own data only
      through supplier_portal(): their order lines (part number, qty, purchase
      price, order no./date) and payment status — no clients, no sale prices,
      no profit.
    - The first person to sign in after this migration (while app_users is
      empty) becomes the admin. Sign in as yourself first!

  Safe to run more than once.
*/

-- ── Roles ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.app_users (
  user_id       uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email         text NOT NULL DEFAULT '',
  role          text NOT NULL CHECK (role IN ('admin', 'assistant', 'supplier')),
  supplier_name text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.app_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM public.app_users WHERE user_id = auth.uid()
$$;

CREATE OR REPLACE FUNCTION public.is_staff() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT role IN ('admin', 'assistant') FROM public.app_users WHERE user_id = auth.uid()), false)
$$;

DROP POLICY IF EXISTS "own row or admin" ON public.app_users;
CREATE POLICY "own row or admin" ON public.app_users FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.app_role() = 'admin');

-- Who am I? Returns role + supplier name; the very first sign-in becomes admin.
CREATE OR REPLACE FUNCTION public.my_account()
RETURNS TABLE (role text, supplier_name text, email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_users) THEN
    INSERT INTO public.app_users (user_id, email, role)
    SELECT id, COALESCE(u.email, ''), 'admin' FROM auth.users u WHERE u.id = auth.uid();
  END IF;
  RETURN QUERY SELECT a.role, a.supplier_name, a.email FROM public.app_users a WHERE a.user_id = auth.uid();
END $$;

-- Admin: give an existing Auth user (created in Supabase → Authentication) a role.
CREATE OR REPLACE FUNCTION public.admin_set_account(p_email text, p_role text, p_supplier text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid;
BEGIN
  IF public.app_role() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Only admin can manage accounts'; END IF;
  IF p_role NOT IN ('assistant', 'supplier') THEN RAISE EXCEPTION 'Role must be assistant or supplier'; END IF;
  IF p_role = 'supplier' AND COALESCE(trim(p_supplier), '') = '' THEN RAISE EXCEPTION 'Supplier name is required'; END IF;
  SELECT id INTO uid FROM auth.users WHERE lower(email) = lower(trim(p_email));
  IF uid IS NULL THEN RAISE EXCEPTION 'No user with this email. Create it first in Supabase → Authentication → Users.'; END IF;
  IF uid = auth.uid() THEN RAISE EXCEPTION 'You cannot change your own role'; END IF;
  INSERT INTO public.app_users (user_id, email, role, supplier_name)
  VALUES (uid, lower(trim(p_email)), p_role, CASE WHEN p_role = 'supplier' THEN trim(p_supplier) END)
  ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, role = EXCLUDED.role, supplier_name = EXCLUDED.supplier_name;
END $$;

CREATE OR REPLACE FUNCTION public.admin_remove_account(p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.app_role() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Only admin can manage accounts'; END IF;
  IF p_user_id = auth.uid() THEN RAISE EXCEPTION 'You cannot remove yourself'; END IF;
  DELETE FROM public.app_users WHERE user_id = p_user_id;
END $$;

-- ── Business tables: staff only ─────────────────────────────────────────
DO $$
DECLARE t text; p record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'app_users' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('CREATE POLICY staff_all ON public.%I FOR ALL TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff())', t);
  END LOOP;
END $$;

-- ── Photo / video storage: upload & delete by staff only ────────────────
-- (the buckets stay public for viewing, so existing photo links keep working)
DROP POLICY IF EXISTS "anon upload invoice photos" ON storage.objects;
DROP POLICY IF EXISTS "anon delete invoice photos" ON storage.objects;
DROP POLICY IF EXISTS "anon upload invoice videos" ON storage.objects;
DROP POLICY IF EXISTS "anon delete invoice videos" ON storage.objects;
DROP POLICY IF EXISTS "staff upload invoice media" ON storage.objects;
DROP POLICY IF EXISTS "staff delete invoice media" ON storage.objects;
CREATE POLICY "staff upload invoice media" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id IN ('invoice-photos', 'invoice-videos') AND public.is_staff());
CREATE POLICY "staff delete invoice media" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id IN ('invoice-photos', 'invoice-videos') AND public.is_staff());

-- ── Supplier portal: the ONLY data a supplier can get ───────────────────
CREATE OR REPLACE FUNCTION public.supplier_portal()
RETURNS TABLE (
  item_id uuid, order_no text, order_date timestamptz, currency text,
  article text, brand text, description text, quantity numeric, uom text,
  purchase_price numeric, discount_mode text, discount_percent numeric, discount_fixed numeric,
  vat boolean, paid boolean, delivered boolean, sort_order int
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.id, p.number, COALESCE(p.confirmed_at, p.created_at), p.currency,
         i.article, i.brand, i.description, i.quantity::numeric, i.uom,
         COALESCE(i.purchase_price, 0)::numeric,
         COALESCE(i.supplier_discount_mode, 'percent'), COALESCE(i.supplier_discount_percent, 0)::numeric,
         COALESCE(i.supplier_discount_fixed, 0)::numeric,
         COALESCE(i.purchase_tax_enabled, false) OR COALESCE(p.purchase_tax_global, false),
         COALESCE(i.supplier_paid, false), COALESCE(p.delivered, false), COALESCE(i.sort_order, 0)
  FROM public.proforma_items i
  JOIN public.proformas p ON p.id = i.proforma_id
  JOIN public.app_users a ON a.user_id = auth.uid() AND a.role = 'supplier'
  WHERE p.confirmed = true AND COALESCE(p.trashed, false) = false
    AND lower(trim(COALESCE(i.supplier, ''))) = lower(trim(a.supplier_name))
  ORDER BY 3 DESC, 2, 17
$$;

-- Staff: list of supplier names used in invoices (for the «Поставщики» section)
REVOKE ALL ON FUNCTION public.supplier_portal() FROM anon;
REVOKE ALL ON FUNCTION public.my_account() FROM anon;
REVOKE ALL ON FUNCTION public.admin_set_account(text, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.admin_remove_account(uuid) FROM anon;

NOTIFY pgrst, 'reload schema';
