-- =============================================================================
-- Estancias de pacientes: ingresos, bajas y reingresos
-- -----------------------------------------------------------------------------
-- Cada fila representa un periodo de estancia. Una estancia sin discharged_at
-- es la estancia activa del paciente. Con esto se pueden corregir fechas de
-- baja y reingreso sin perder el historial y los estados de cuenta se pueden
-- cortar por periodo.
-- =============================================================================

-- La columna de estatus del paciente no existe en todas las bases (la
-- migración anterior nunca se aplicó en algunas). Se crea aquí para que esta
-- migración sea autosuficiente.
ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_patients_is_active ON public.patients(is_active);

-- Marca las cuotas que se pausaron automáticamente por una baja. Así se pueden
-- reactivar únicamente esas cuotas cuando el paciente reingresa.
ALTER TABLE public.client_fees
  ADD COLUMN IF NOT EXISTS paused_by_discharge boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.patient_stays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  health_unit_id uuid REFERENCES public.health_units(id) ON DELETE SET NULL,
  admitted_at date NOT NULL DEFAULT CURRENT_DATE,
  discharged_at date,
  discharge_reason text,
  notes text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT patient_stays_dates_check CHECK (discharged_at IS NULL OR discharged_at >= admitted_at)
);

CREATE INDEX IF NOT EXISTS idx_patient_stays_patient
  ON public.patient_stays(patient_id, admitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_patient_stays_unit
  ON public.patient_stays(health_unit_id, admitted_at DESC);

-- Un paciente solo puede tener una estancia abierta a la vez.
CREATE UNIQUE INDEX IF NOT EXISTS idx_patient_stays_one_open
  ON public.patient_stays(patient_id)
  WHERE discharged_at IS NULL;

DROP TRIGGER IF EXISTS trg_patient_stays_updated ON public.patient_stays;
CREATE TRIGGER trg_patient_stays_updated
  BEFORE UPDATE ON public.patient_stays
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.patient_stays ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated read patient stays" ON public.patient_stays;
CREATE POLICY "Authenticated read patient stays"
  ON public.patient_stays FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Admin insert patient stays" ON public.patient_stays;
CREATE POLICY "Admin insert patient stays"
  ON public.patient_stays FOR INSERT TO authenticated
  WITH CHECK (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'dueno'::app_role)
    OR public.has_role(auth.uid(), 'administrativo'::app_role)
  );

DROP POLICY IF EXISTS "Admin update patient stays" ON public.patient_stays;
CREATE POLICY "Admin update patient stays"
  ON public.patient_stays FOR UPDATE TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'dueno'::app_role)
    OR public.has_role(auth.uid(), 'administrativo'::app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'dueno'::app_role)
    OR public.has_role(auth.uid(), 'administrativo'::app_role)
  );

DROP POLICY IF EXISTS "Admin delete patient stays" ON public.patient_stays;
CREATE POLICY "Admin delete patient stays"
  ON public.patient_stays FOR DELETE TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'dueno'::app_role)
  );

-- =============================================================================
-- Saldo del paciente a una fecha (incluye movimientos de esa misma fecha)
-- Cargos: notas de gastos / gastos extras del paciente.
-- Abonos: pagos de cuotas y entradas de ingreso ligadas al paciente.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.patient_balance_at(
  _patient_id uuid,
  _as_of date DEFAULT CURRENT_DATE
)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE((
      SELECT SUM(pi.amount)
      FROM public.patient_invoices pi
      WHERE pi.patient_id = _patient_id
        AND pi.invoice_date <= _as_of
    ), 0)
    - COALESCE((
      SELECT SUM(cfp.amount)
      FROM public.client_fee_payments cfp
      JOIN public.client_fees cf ON cf.id = cfp.fee_id
      WHERE cfp.paid_at <= _as_of
        AND (
          cf.patient_id = _patient_id
          OR (
            cf.patient_id IS NULL
            AND cf.health_unit_id IS NOT DISTINCT FROM (SELECT p.health_unit_id FROM public.patients p WHERE p.id = _patient_id)
            AND (
              cf.patient_name = (SELECT p.full_name FROM public.patients p WHERE p.id = _patient_id)
              OR cf.patient_name ILIKE '%' || (SELECT p.full_name FROM public.patients p WHERE p.id = _patient_id) || '%'
            )
          )
        )
    ), 0)
    - COALESCE((
      SELECT SUM(ee.amount)
      FROM public.expense_entries ee
      WHERE ee.patient_id = _patient_id
        AND ee.entry_type = 'ingreso'
        AND ee.expense_date <= _as_of
    ), 0);
$$;

-- Saldo con todos los movimientos registrados a la fecha de hoy.
CREATE OR REPLACE FUNCTION public.patient_current_balance(_patient_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.patient_balance_at(_patient_id, CURRENT_DATE);
$$;

-- =============================================================================
-- Registrar baja
-- =============================================================================
CREATE OR REPLACE FUNCTION public.register_patient_discharge(
  _patient_id uuid,
  _discharged_at date,
  _reason text DEFAULT NULL,
  _notes text DEFAULT NULL
)
RETURNS public.patient_stays
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_stay public.patient_stays%ROWTYPE;
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'dueno'::app_role)
    OR public.has_role(auth.uid(), 'administrativo'::app_role)
  ) THEN
    RAISE EXCEPTION 'No tienes permisos para registrar bajas de pacientes.';
  END IF;

  SELECT * INTO v_patient FROM public.patients WHERE id = _patient_id;
  IF v_patient.id IS NULL THEN
    RAISE EXCEPTION 'Paciente no encontrado.';
  END IF;

  SELECT * INTO v_stay
  FROM public.patient_stays
  WHERE patient_id = _patient_id AND discharged_at IS NULL
  ORDER BY admitted_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_stay.id IS NOT NULL THEN
    IF _discharged_at < v_stay.admitted_at THEN
      RAISE EXCEPTION 'La fecha de baja (%) no puede ser anterior a la fecha de ingreso (%).',
        _discharged_at, v_stay.admitted_at;
    END IF;

    UPDATE public.patient_stays
    SET discharged_at = _discharged_at,
        discharge_reason = COALESCE(NULLIF(_reason, ''), discharge_reason),
        notes = COALESCE(NULLIF(_notes, ''), notes),
        updated_at = now()
    WHERE id = v_stay.id
    RETURNING * INTO v_stay;
  ELSE
    -- Paciente sin historial de estancias: se crea el periodo con la fecha de
    -- alta del registro y la baja indicada.
    INSERT INTO public.patient_stays (
      patient_id, health_unit_id, admitted_at, discharged_at,
      discharge_reason, notes, created_by
    )
    VALUES (
      _patient_id,
      v_patient.health_unit_id,
      LEAST(COALESCE(v_patient.created_at::date, _discharged_at), _discharged_at),
      _discharged_at,
      _reason,
      _notes,
      auth.uid()
    )
    RETURNING * INTO v_stay;
  END IF;

  UPDATE public.patients
  SET is_active = false, updated_at = now()
  WHERE id = _patient_id;

  -- La baja detiene la acumulación de mensualidades.
  UPDATE public.client_fees cf
  SET is_active = false,
      paused_by_discharge = true,
      updated_at = now()
  WHERE cf.is_active = true
    AND (
      cf.patient_id = _patient_id
      OR (
        cf.patient_id IS NULL
        AND cf.health_unit_id IS NOT DISTINCT FROM v_patient.health_unit_id
        AND (
          cf.patient_name = v_patient.full_name
          OR cf.patient_name ILIKE '%' || v_patient.full_name || '%'
        )
      )
    );

  RETURN v_stay;
END;
$$;

-- =============================================================================
-- Registrar reingreso
-- =============================================================================
CREATE OR REPLACE FUNCTION public.register_patient_readmission(
  _patient_id uuid,
  _admitted_at date,
  _notes text DEFAULT NULL,
  _override_balance boolean DEFAULT false
)
RETURNS public.patient_stays
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_stay public.patient_stays%ROWTYPE;
  v_open_stay public.patient_stays%ROWTYPE;
  v_balance numeric;
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'dueno'::app_role)
  ) THEN
    RAISE EXCEPTION 'Solo administración o dirección pueden registrar reingresos.';
  END IF;

  SELECT * INTO v_patient FROM public.patients WHERE id = _patient_id;
  IF v_patient.id IS NULL THEN
    RAISE EXCEPTION 'Paciente no encontrado.';
  END IF;

  SELECT * INTO v_open_stay
  FROM public.patient_stays
  WHERE patient_id = _patient_id AND discharged_at IS NULL
  ORDER BY admitted_at DESC
  LIMIT 1;

  IF v_open_stay.id IS NOT NULL THEN
    RAISE EXCEPTION 'El paciente ya tiene una estancia activa desde el %.',
      v_open_stay.admitted_at;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.patient_stays s
    WHERE s.patient_id = _patient_id
      AND daterange(s.admitted_at, COALESCE(s.discharged_at, 'infinity'::date), '[]')
          && daterange(_admitted_at, 'infinity'::date, '[]')
  ) THEN
    RAISE EXCEPTION 'La fecha de reingreso se traslapa con una estancia existente. Verifica la fecha de baja anterior.';
  END IF;

  -- El saldo pendiente de las estancias anteriores debe cubrirse antes de
  -- volver a ingresar. Un administrador puede autorizar la excepción.
  v_balance := public.patient_balance_at(_patient_id, _admitted_at);

  IF v_balance > 0.005 AND NOT _override_balance THEN
    RAISE EXCEPTION 'El paciente tiene un saldo pendiente de $%. Debe cubrirlo antes del reingreso.',
      to_char(v_balance, 'FM999,999,990.00');
  END IF;

  INSERT INTO public.patient_stays (
    patient_id, health_unit_id, admitted_at, notes, created_by
  )
  VALUES (
    _patient_id,
    v_patient.health_unit_id,
    _admitted_at,
    _notes,
    auth.uid()
  )
  RETURNING * INTO v_stay;

  UPDATE public.patients
  SET is_active = true, updated_at = now()
  WHERE id = _patient_id;

  -- Se reactivan únicamente las cuotas pausadas por la baja. La siguiente
  -- mensualidad se cobra a partir del reingreso, no por los meses de baja.
  UPDATE public.client_fees cf
  SET is_active = true,
      paused_by_discharge = false,
      next_due_date = GREATEST(cf.next_due_date, _admitted_at),
      updated_at = now()
  WHERE cf.paused_by_discharge = true
    AND (
      cf.patient_id = _patient_id
      OR (
        cf.patient_id IS NULL
        AND cf.health_unit_id IS NOT DISTINCT FROM v_patient.health_unit_id
        AND (
          cf.patient_name = v_patient.full_name
          OR cf.patient_name ILIKE '%' || v_patient.full_name || '%'
        )
      )
    );

  RETURN v_stay;
END;
$$;

-- =============================================================================
-- Editar fechas / datos de una estancia
-- =============================================================================
CREATE OR REPLACE FUNCTION public.update_patient_stay(
  _stay_id uuid,
  _admitted_at date,
  _discharged_at date DEFAULT NULL,
  _reason text DEFAULT NULL,
  _notes text DEFAULT NULL
)
RETURNS public.patient_stays
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stay public.patient_stays%ROWTYPE;
  v_patient public.patients%ROWTYPE;
  v_has_open boolean;
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'dueno'::app_role)
    OR public.has_role(auth.uid(), 'administrativo'::app_role)
  ) THEN
    RAISE EXCEPTION 'No tienes permisos para editar estancias de pacientes.';
  END IF;

  IF _discharged_at IS NOT NULL AND _discharged_at < _admitted_at THEN
    RAISE EXCEPTION 'La fecha de baja no puede ser anterior a la fecha de ingreso.';
  END IF;

  SELECT * INTO v_stay FROM public.patient_stays WHERE id = _stay_id FOR UPDATE;
  IF v_stay.id IS NULL THEN
    RAISE EXCEPTION 'Estancia no encontrada.';
  END IF;

  -- Reabrir una estancia (quitar la fecha de baja) equivale a reactivar al
  -- paciente y queda reservado a administración/dirección.
  IF _discharged_at IS NULL
     AND v_stay.discharged_at IS NOT NULL
     AND NOT (
       public.has_role(auth.uid(), 'admin'::app_role)
       OR public.has_role(auth.uid(), 'dueno'::app_role)
     ) THEN
    RAISE EXCEPTION 'Solo administración o dirección pueden reactivar una estancia.';
  END IF;

  SELECT * INTO v_patient FROM public.patients WHERE id = v_stay.patient_id;
  IF v_patient.id IS NULL THEN
    RAISE EXCEPTION 'Paciente no encontrado.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.patient_stays s
    WHERE s.patient_id = v_stay.patient_id
      AND s.id <> v_stay.id
      AND daterange(s.admitted_at, COALESCE(s.discharged_at, 'infinity'::date), '[]')
          && daterange(_admitted_at, COALESCE(_discharged_at, 'infinity'::date), '[]')
  ) THEN
    RAISE EXCEPTION 'Las fechas se traslapan con otra estancia del paciente.';
  END IF;

  UPDATE public.patient_stays
  SET admitted_at = _admitted_at,
      discharged_at = _discharged_at,
      discharge_reason = _reason,
      notes = _notes,
      updated_at = now()
  WHERE id = _stay_id
  RETURNING * INTO v_stay;

  SELECT EXISTS (
    SELECT 1 FROM public.patient_stays
    WHERE patient_id = v_stay.patient_id AND discharged_at IS NULL
  ) INTO v_has_open;

  UPDATE public.patients
  SET is_active = v_has_open, updated_at = now()
  WHERE id = v_stay.patient_id;

  IF v_has_open THEN
    UPDATE public.client_fees cf
    SET is_active = true,
        paused_by_discharge = false,
        next_due_date = GREATEST(cf.next_due_date, v_stay.admitted_at),
        updated_at = now()
    WHERE cf.paused_by_discharge = true
      AND (
        cf.patient_id = v_stay.patient_id
        OR (
          cf.patient_id IS NULL
          AND cf.health_unit_id IS NOT DISTINCT FROM v_patient.health_unit_id
          AND (
            cf.patient_name = v_patient.full_name
            OR cf.patient_name ILIKE '%' || v_patient.full_name || '%'
          )
        )
      );
  ELSE
    UPDATE public.client_fees cf
    SET is_active = false,
        paused_by_discharge = true,
        updated_at = now()
    WHERE cf.is_active = true
      AND (
        cf.patient_id = v_stay.patient_id
        OR (
          cf.patient_id IS NULL
          AND cf.health_unit_id IS NOT DISTINCT FROM v_patient.health_unit_id
          AND (
            cf.patient_name = v_patient.full_name
            OR cf.patient_name ILIKE '%' || v_patient.full_name || '%'
          )
        )
      );
  END IF;

  RETURN v_stay;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.patient_balance_at(uuid, date) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.patient_current_balance(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.register_patient_discharge(uuid, date, text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.register_patient_readmission(uuid, date, text, boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.update_patient_stay(uuid, date, date, text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.patient_balance_at(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.patient_current_balance(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_patient_discharge(uuid, date, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_patient_readmission(uuid, date, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_patient_stay(uuid, date, date, text, text) TO authenticated;

-- =============================================================================
-- Migración de historial existente
-- Por cada paciente sin estancias se crea su periodo inicial. Para pacientes
-- inactivos se usa la última actualización como fecha estimada de baja.
-- =============================================================================
INSERT INTO public.patient_stays (
  patient_id, health_unit_id, admitted_at, discharged_at, notes
)
SELECT
  p.id,
  p.health_unit_id,
  p.created_at::date,
  CASE
    WHEN p.is_active THEN NULL
    ELSE GREATEST(p.created_at::date, COALESCE(p.updated_at::date, p.created_at::date))
  END,
  CASE
    WHEN p.is_active THEN 'Estancia inicial (migración)'
    ELSE 'Baja estimada al migrar el historial (fecha basada en la última actualización)'
  END
FROM public.patients p
WHERE NOT EXISTS (
  SELECT 1 FROM public.patient_stays s WHERE s.patient_id = p.id
);

-- Si ya había pacientes inactivos con cuotas activas, se pausan para que no
-- sigan acumulando mensualidades.
UPDATE public.client_fees cf
SET is_active = false,
    paused_by_discharge = true,
    updated_at = now()
FROM public.patients p
WHERE p.is_active = false
  AND cf.is_active = true
  AND (
    cf.patient_id = p.id
    OR (
      cf.patient_id IS NULL
      AND cf.health_unit_id IS NOT DISTINCT FROM p.health_unit_id
      AND (
        cf.patient_name = p.full_name
        OR cf.patient_name ILIKE '%' || p.full_name || '%'
      )
    )
  );

-- =============================================================================
-- Estancia inicial automática para pacientes nuevos
-- =============================================================================
CREATE OR REPLACE FUNCTION public.create_initial_patient_stay()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.patient_stays WHERE patient_id = NEW.id
  ) THEN
    INSERT INTO public.patient_stays (
      patient_id, health_unit_id, admitted_at, discharged_at, notes, created_by
    )
    VALUES (
      NEW.id,
      NEW.health_unit_id,
      COALESCE(NEW.created_at::date, CURRENT_DATE),
      CASE
        WHEN NEW.is_active THEN NULL
        ELSE GREATEST(COALESCE(NEW.created_at::date, CURRENT_DATE), COALESCE(NEW.updated_at::date, CURRENT_DATE))
      END,
      CASE WHEN NEW.is_active THEN 'Estancia inicial' ELSE 'Baja registrada al crear el paciente' END,
      auth.uid()
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_patient_initial_stay ON public.patients;
CREATE TRIGGER trg_patient_initial_stay
  AFTER INSERT ON public.patients
  FOR EACH ROW EXECUTE FUNCTION public.create_initial_patient_stay();

