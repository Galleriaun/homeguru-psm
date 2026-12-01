import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { listProperties, type Property } from '@/lib/queries/properties';
import { listUnitsForProperty, type Unit } from '@/lib/queries/units';
import { listGuests, type GuestSummary } from '@/lib/queries/guests';
import {
  createReservation,
  getReservation,
  updateReservation,
} from '@/lib/queries/reservations';
import { listPricesInRange } from '@/lib/queries/property_nightly_prices';
import type { ReservationStatus, StayType } from '@/types/database';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DateInput } from '@/components/ui/DateInput';
import { NumberInput } from '@/components/ui/NumberInput';
import { Select } from '@/components/ui/Select';
import { formatTRY, istanbulDateOf, istanbulToday } from '@/lib/utils';
import {
  defaultStatusForNewStay,
  statusAfterEndMoved,
  statusForEditSave,
} from '@/lib/reservationStatus';
import { QuickAddGuestModal } from '@/components/QuickAddGuestModal';
import { CompanionModal } from '@/pages/guests/CompanionModal';
import { markPendingImported } from '@/lib/queries/google_calendar';
import { supabase } from '@/lib/supabase';
import { afterEditSave, backStep, reservationFormFallback } from '@/lib/backNav';

const STATUS_OPTIONS: { value: ReservationStatus; label: string }[] = [
  { value: 'pending', label: 'Beklemede' },
  { value: 'upcoming', label: 'Yakında' },
  { value: 'active', label: 'Aktif' },
  { value: 'completed', label: 'Tamamlandı' },
  { value: 'cancelled', label: 'İptal' },
];

function addDays(dateStr: string, days: number): string {
  // Guard empty / malformed input — `new Date('T00:00:00Z').toISOString()`
  // throws RangeError on an invalid date, which used to crash the whole page
  // when the operator cleared the giriş field.
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(start: string, end: string): number {
  if (!start || !end) return 1;
  const a = new Date(start + 'T00:00:00Z').getTime();
  const b = new Date(end + 'T00:00:00Z').getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 1;
  return Math.max(1, Math.round((b - a) / (1000 * 60 * 60 * 24)));
}

/**
 * Convert a UTC ISO timestamp to Istanbul-local YYYY-MM-DD + HH:MM. Used to
 * surface day-use start/end times back into the form when editing — Istanbul
 * is fixed UTC+3, no DST since 2016 (see CLAUDE.md).
 */
function toIstanbulDateAndTime(iso: string): { date: string; time: string } {
  const shifted = new Date(new Date(iso).getTime() + 3 * 60 * 60 * 1000);
  return { date: istanbulDateOf(iso), time: shifted.toISOString().slice(11, 16) };
}

/**
 * stay_start / stay_end exactly as the form saves them, from its date and time
 * fields — or null while those fields do not form a valid date yet. One
 * function, so what the form previews (the status below) and what it saves can
 * never be computed two different ways.
 */
function stayRangeOf(v: {
  stayType: StayType;
  checkin: string;
  checkout: string;
  checkinTime: string;
  startTime: string;
  endTime: string;
}): { stay_start: string; stay_end: string } | null {
  try {
    if (v.stayType === 'DAYUSE') {
      // Istanbul-local times → UTC ISO. Istanbul is fixed UTC+3.
      return {
        stay_start: new Date(`${v.checkin}T${v.startTime}:00+03:00`).toISOString(),
        stay_end: new Date(`${v.checkin}T${v.endTime}:00+03:00`).toISOString(),
      };
    }
    // Overnight stays carry an explicit Istanbul-local check-in time (defaults
    // to creation time, operator-editable). Istanbul is fixed UTC+3. Checkout
    // keeps its date-only midnight boundary.
    return {
      stay_start: new Date(`${v.checkin}T${v.checkinTime}:00+03:00`).toISOString(),
      stay_end: new Date(v.checkout + 'T00:00:00Z').toISOString(),
    };
  } catch {
    // toISOString() throws on an invalid date (a half-typed field).
    return null;
  }
}

/**
 * Default Istanbul-local check-in time for a giriş date. A FUTURE day defaults
 * to 12:00; a same-day (today) booking keeps the current time, since a same-day
 * arrival is usually happening around "now". Past dates fall through to "now"
 * too — only reachable while editing, which never auto-defaults.
 */
function defaultCheckinTime(checkinDate: string): string {
  if (checkinDate && checkinDate > istanbulToday()) return '12:00';
  return toIstanbulDateAndTime(new Date().toISOString()).time;
}

/**
 * Mask raw input into HH:MM as the user types. Strips non-digits, caps at
 * 4 digits, and auto-inserts the colon after two. Always 24-hour — we use a
 * masked text input instead of <input type="time"> because the latter falls
 * back to OS-locale AM/PM on Chrome/Windows even when lang="tr".
 */
function maskTime(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  if (digits.length <= 2) return digits;
  return digits.slice(0, 2) + ':' + digits.slice(2);
}

const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function ReservationFormPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user, profile } = useAuth();
  /**
   * Only a reviewer may write status='cancelled' (migration 126's BEFORE UPDATE
   * trigger). Offering "İptal" to everyone else meant the whole save was
   * rejected — losing every unrelated edit in the same form — so the option is
   * hidden instead, and the cancellation goes through the detail page's
   * "İptal Et", which files a request. Matches the calendar + detail page.
   */
  const isCancelReviewer = profile?.role === 'SUPER_ADMIN';

  const [properties, setProperties] = useState<Property[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [guests, setGuests] = useState<GuestSummary[]>([]);

  const [propertyId, setPropertyId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [guestId, setGuestId] = useState('');
  const [checkin, setCheckin] = useState(istanbulToday());
  const [nights, setNights] = useState(1);
  // Istanbul-local check-in time (HH:MM) for overnight stays. Default depends on
  // the giriş date (today → now, future → 12:00, see defaultCheckinTime + the
  // effect below); operator-editable. On edit it's loaded from stay_start.
  const [checkinTime, setCheckinTime] = useState(
    () => defaultCheckinTime(istanbulToday()),
  );
  // True once the operator types their own check-in time, so the date-driven
  // default below stops overwriting it.
  const [checkinTimeEdited, setCheckinTimeEdited] = useState(false);
  /** OVERNIGHT (default) | DAYUSE — drives whether we collect nights or HH:MM. */
  const [stayType, setStayType] = useState<StayType>('OVERNIGHT');
  /** Istanbul-local start/end times — only used when stayType === 'DAYUSE'. */
  const [startTime, setStartTime] = useState('14:00');
  const [endTime, setEndTime] = useState('16:00');
  const [totalAmount, setTotalAmount] = useState(0);
  // Tracks whether the operator has typed their own total. Once true, the
  // unit×nights auto-fill stops overwriting it.
  const [totalEdited, setTotalEdited] = useState(false);
  // Per-night rate captured from a MANUALLY typed total (= typed total ÷ nights
  // at that moment). Once set, changing "Gece" rescales the total by it, so a
  // manual 1100 at 1 gece becomes 2200 at 2 gece. Null until the operator types
  // a total, so it never interferes with the unit×nights pricing auto-fill.
  const perNightRef = useRef<number | null>(null);
  const [deposit, setDeposit] = useState(0);
  const [autoDebit, setAutoDebit] = useState(false);
  const [status, setStatus] = useState<ReservationStatus>('active');
  /** Free-text reservation note + whether the "Not Ekle" textarea is revealed. */
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  // Once the operator picks a status by hand, stop auto-deriving it from dates.
  const [statusEdited, setStatusEdited] = useState(false);
  /**
   * Edit mode: the stay as it was when the form opened — its status, and its
   * END as this form would save it from the loaded values. Comparing against
   * that (rather than the raw column) means an untouched form never reads as
   * "the end moved", however an old row happens to be stored.
   */
  const [loadedStay, setLoadedStay] = useState<{
    status: ReservationStatus;
    stay_end: string;
    stay_type: StayType;
    late_checkout_hours: number | null;
  } | null>(null);

  /**
   * "İptal" is only offered to a reviewer — see isCancelReviewer above. The one
   * exception is a reservation that is ALREADY cancelled: the option has to stay
   * in the list or the Select would render a value it doesn't contain, and
   * saving would silently rewrite the status to whatever it fell back to.
   * Re-saving an unchanged 'cancelled' is fine — the trigger only guards the
   * transition INTO it.
   */
  const statusOptions = useMemo(
    () =>
      isCancelReviewer || status === 'cancelled'
        ? STATUS_OPTIONS
        : STATUS_OPTIONS.filter((o) => o.value !== 'cancelled'),
    [isCancelReviewer, status],
  );

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showGuestModal, setShowGuestModal] = useState(false);
  const [showCompanionModal, setShowCompanionModal] = useState(false);

  // For overnight: checkout = checkin + nights. For day-use, the stay starts
  // and ends on the same calendar date.
  const checkout = useMemo(
    () => (stayType === 'DAYUSE' ? checkin : addDays(checkin, nights)),
    [checkin, nights, stayType],
  );
  const selectedUnit = units.find((u) => u.id === unitId);
  /**
   * Recommended total — the sum of each night's price, where any night that
   * has a per-date override (migration 047) uses its override and every other
   * night falls back to unit.base_price. Day-use uses 0 (operator types the
   * total manually because nightly pricing doesn't apply).
   *
   * Updated asynchronously by the effect below; reset to a synchronous
   * baseline (base_price × nights) before the fetch lands so the field
   * never reads stale on a unit/date change.
   */
  const [suggestedTotal, setSuggestedTotal] = useState(0);
  /** How many of the booked nights pulled a custom override price — drives
      the "(N gece özel fiyat)" hint next to the total. */
  const [overrideNightsCount, setOverrideNightsCount] = useState(0);

  // "← Geri" / "İptal" step back to the page the user came from (Detay, Takvim,
  // Liste, Müsaitlik…). They must not LINK to the Detay: its own "← Geri" steps
  // back too, and would land here again. Only a form opened directly (no in-app
  // history) goes to a fixed page — the reservation when editing, else ?from=,
  // else the list.
  const goBack = () => {
    const step = backStep(
      location.key,
      reservationFormFallback({ isEdit, id, from: searchParams.get('from') }),
    );
    if (step.kind === 'back') navigate(-1);
    else navigate(step.to);
  };

  // Load initial data: properties + guests (+ existing reservation if editing)
  useEffect(() => {
    (async () => {
      try {
        const [props, gs] = await Promise.all([listProperties(), listGuests()]);
        setProperties(props);
        setGuests(gs);

        if (isEdit && id) {
          const r = await getReservation(id);
          if (!r) {
            setError('Rezervasyon bulunamadı');
            return;
          }
          setPropertyId(r.property_id);
          setUnitId(r.unit_id);
          setGuestId(r.guest_id);
          setStayType(r.stay_type);
          if (r.stay_type === 'DAYUSE') {
            // Day-use: surface the Istanbul-local times back into the form
            // so editing a 14:00-17:00 stay shows 14:00 and 17:00.
            const startLocal = toIstanbulDateAndTime(r.stay_start);
            const endLocal = toIstanbulDateAndTime(r.stay_end);
            setCheckin(startLocal.date);
            setStartTime(startLocal.time);
            setEndTime(endLocal.time);
            setNights(1);
            const loaded = stayRangeOf({
              stayType: 'DAYUSE',
              checkin: startLocal.date,
              checkout: startLocal.date,
              checkinTime: '',
              startTime: startLocal.time,
              endTime: endLocal.time,
            });
            setLoadedStay(
              loaded && {
                status: r.status,
                stay_end: loaded.stay_end,
                stay_type: r.stay_type,
                late_checkout_hours: r.late_checkout_hours,
              },
            );
          } else {
            // Surface the Istanbul-local check-in date AND time back into the
            // form so editing preserves the recorded giriş hour (a raw UTC
            // slice would mis-date a stay stamped near midnight).
            const startLocal = toIstanbulDateAndTime(r.stay_start);
            const end = toIstanbulDateAndTime(r.stay_end).date;
            const loadedNights = daysBetween(startLocal.date, end);
            setCheckin(startLocal.date);
            setNights(loadedNights);
            setCheckinTime(startLocal.time);
            const loaded = stayRangeOf({
              stayType: 'OVERNIGHT',
              checkin: startLocal.date,
              checkout: addDays(startLocal.date, loadedNights),
              checkinTime: startLocal.time,
              startTime: '',
              endTime: '',
            });
            setLoadedStay(
              loaded && {
                status: r.status,
                stay_end: loaded.stay_end,
                stay_type: r.stay_type,
                late_checkout_hours: r.late_checkout_hours,
              },
            );
          }
          setTotalAmount(Number(r.total_amount));
          setDeposit(Number(r.deposit));
          setAutoDebit(r.auto_debit);
          setStatus(r.status);
          setNote(r.note ?? '');
          setShowNote(Boolean(r.note));
        } else {
          // Prefill from query params (e.g. arriving from a calendar cell click)
          const qpProperty = searchParams.get('property');
          const qpUnit = searchParams.get('unit');
          const qpCheckin = searchParams.get('checkin');
          if (qpProperty && props.some((p) => p.id === qpProperty)) {
            setPropertyId(qpProperty);
            if (qpUnit) setUnitId(qpUnit);
          }
          if (qpCheckin && /^\d{4}-\d{2}-\d{2}$/.test(qpCheckin)) {
            setCheckin(qpCheckin);
          }
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Yüklenemedi');
      } finally {
        setLoading(false);
      }
    })();
    // searchParams read once on mount — intentionally not a dep
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isEdit]);

  // Keep the check-in time on its date-driven default (today → now, future →
  // 12:00) until the operator either edits it or we're editing an existing
  // reservation (whose stored giriş hour must be preserved). Covers every way
  // the giriş date is set: manual picker, or a prefilled calendar-cell click.
  useEffect(() => {
    if (isEdit || checkinTimeEdited) return;
    setCheckinTime(defaultCheckinTime(checkin));
  }, [checkin, isEdit, checkinTimeEdited]);

  // Load units when property changes
  useEffect(() => {
    if (!propertyId) {
      setUnits([]);
      return;
    }
    listUnitsForProperty(propertyId)
      .then((us) => {
        setUnits(us);
        // If the selected unit isn't in this property, switch to the first
        // one — or clear it when the property has no units, so a stale id
        // can't slip through validation into a mismatched reservation.
        if (!us.find((u) => u.id === unitId)) {
          setUnitId(us.length > 0 ? us[0].id : '');
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Birimler yüklenemedi'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId]);

  // Recompute the suggested total when the unit / dates / stay-type change.
  // Sets a synchronous baseline (base × nights) immediately so the field
  // never reads stale; then fetches per-date overrides for the stay window
  // and refines the total. Cancellation flag protects against stale-fetch
  // races when the user spins the nights counter quickly.
  useEffect(() => {
    if (stayType === 'DAYUSE' || !selectedUnit) {
      setSuggestedTotal(0);
      setOverrideNightsCount(0);
      return;
    }
    const base = Number(selectedUnit.base_price);
    setSuggestedTotal(base * nights);
    setOverrideNightsCount(0);

    let cancelled = false;
    const endDateExclusive = addDays(checkin, nights);
    listPricesInRange(checkin, endDateExclusive, selectedUnit.id)
      .then((rows) => {
        if (cancelled) return;
        // The query already asks for this unit only (at most one row per
        // night). The filter stays as a guard: a row from another unit in this
        // map would silently misprice the stay.
        const byDate = new Map(
          rows
            .filter((r) => r.unit_id === selectedUnit.id)
            .map((r) => [r.price_date, Number(r.price)] as const),
        );
        let sum = 0;
        let used = 0;
        for (let i = 0; i < nights; i++) {
          const d = addDays(checkin, i);
          const override = byDate.get(d);
          const nightly = override !== undefined ? override : base;
          sum += nightly;
          // Only count it as "özel fiyat" when the override actually differs
          // from the unit's baseline — an override that equals the base is a
          // no-op from the operator's perspective.
          if (override !== undefined && override !== base) used++;
        }
        setSuggestedTotal(sum);
        setOverrideNightsCount(used);
      })
      .catch(() => {
        // Network / RLS failure: keep the synchronous baseline so the form
        // still functions even if the price-override fetch breaks.
      });
    return () => {
      cancelled = true;
    };
  }, [stayType, selectedUnit, checkin, nights]);

  // Auto-fill the suggested total as unit/nights change — but only while
  // creating and only until the operator types their own value. On edit the
  // saved total is authoritative and never auto-overwritten.
  useEffect(() => {
    if (!isEdit && !totalEdited && suggestedTotal > 0) {
      setTotalAmount(suggestedTotal);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestedTotal]);

  // Changing "Gece" rescales a MANUALLY typed total by its captured per-night
  // rate (typed 1100 at 1 gece → 2200 at 2 gece). Only when the operator has
  // typed a total (perNightRef set) — otherwise the unit×nights pricing
  // auto-fill above owns the total. Rounded to kuruş; the min={1} stepper never
  // yields 0 nights.
  const handleNightsChange = (n: number) => {
    if (totalEdited && perNightRef.current !== null && n > 0) {
      setTotalAmount(Math.round(perNightRef.current * n * 100) / 100);
    }
    setNights(n);
  };

  // New reservations take their status from their dates — future stay
  // 'upcoming', current one 'active', one that is over 'completed' — until the
  // operator picks a status by hand. Editing never auto-changes the status.
  // "Over" means past the checkout HOUR, not merely on the checkout date: see
  // defaultStatusForNewStay (a stay entered after midnight for a guest who has
  // just arrived must not be born "Tamamlandı").
  useEffect(() => {
    if (!isEdit && !statusEdited) {
      setStatus(defaultStatusForNewStay(checkin, checkout, stayType, new Date()));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkin, checkout, stayType]);

  // Editing leaves the status to the operator, with ONE exception: a
  // "Tamamlandı" stay whose end this edit moves LATER, to a moment still ahead.
  // The guest is staying on, so the stay is running again — left completed it
  // would not block another booking on the unit, and the job would never
  // complete it (see statusAfterEndMoved). The Durum field shows that result
  // before saving, and putting the dates back puts the status back. Choosing
  // "Tamamlandı" again by hand for that same edit is refused on save
  // (statusForEditSave): the database would reopen the stay anyway (146).
  useEffect(() => {
    if (!isEdit || statusEdited || !loadedStay || loadedStay.status !== 'completed') return;
    const range = stayRangeOf({ stayType, checkin, checkout, checkinTime, startTime, endTime });
    const reopened = range
      ? statusAfterEndMoved(
          loadedStay,
          { ...range, stay_type: stayType, late_checkout_hours: loadedStay.late_checkout_hours },
          Date.now(),
        )
      : null;
    setStatus(reopened ?? loadedStay.status);
  }, [isEdit, statusEdited, loadedStay, stayType, checkin, checkout, checkinTime, startTime, endTime]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!propertyId || !unitId || !guestId) {
      setError('Mülk, birim ve misafir seçilmelidir.');
      return;
    }
    if (!user) {
      setError('Oturum bulunamadı.');
      return;
    }

    // Day-use sanity. Two checks: (1) both times are well-formed HH:MM in
    // 24-hour range, (2) end is strictly after start (the DB CHECK reasserts
    // this, but a friendlier message here saves a round-trip).
    if (stayType === 'DAYUSE') {
      if (!TIME_HHMM_RE.test(startTime) || !TIME_HHMM_RE.test(endTime)) {
        setError('Saat formatı HH:MM olmalıdır (örn: 14:30).');
        return;
      }
      if (endTime <= startTime) {
        setError('Güniçi konaklamada çıkış saati, giriş saatinden sonra olmalıdır.');
        return;
      }
    } else if (!TIME_HHMM_RE.test(checkinTime)) {
      setError('Giriş saati HH:MM olmalıdır (örn: 14:30).');
      return;
    }

    setSaving(true);
    try {
      const range = stayRangeOf({ stayType, checkin, checkout, checkinTime, startTime, endTime });
      // Same failure as before for a date that cannot be read: the error is
      // caught below and shown in the form.
      if (!range) throw new RangeError('Invalid time value');
      const { stay_start, stay_end } = range;

      // Day-use stays don't expose the auto-debit toggle; force off so a
      // checkbox toggled before flipping to day-use doesn't leak through.
      const effectiveAutoDebit = stayType === 'DAYUSE' ? false : autoDebit;

      if (isEdit && id) {
        // The status travels only when the operator changed it. This form was
        // loaded a while ago: the job may have completed the stay since, and
        // sending the Durum field as loaded would write "Aktif" back over it.
        // When nothing is sent the database keeps its own status, and reopens
        // the stay itself if the end was moved later (migration 146).
        // (No loadedStay = the stored dates could not be read when the form
        // opened; then there is nothing to compare with, and the status is sent
        // as it always was.)
        const decision = loadedStay
          ? statusForEditSave(
              loadedStay,
              {
                status,
                stay_end,
                stay_type: stayType,
                late_checkout_hours: loadedStay.late_checkout_hours,
              },
              Date.now(),
            )
          : ({ ok: true, status } as const);
        if (!decision.ok) {
          setError(decision.message);
          setSaving(false);
          return;
        }

        await updateReservation(id, {
          property_id: propertyId,
          unit_id: unitId,
          guest_id: guestId,
          stay_start,
          stay_end,
          stay_type: stayType,
          total_amount: totalAmount,
          deposit,
          auto_debit: effectiveAutoDebit,
          ...(decision.status !== undefined ? { status: decision.status } : {}),
          note: note.trim() || null,
        });
        // Opened from the Detay → step back to it (it reloads on return);
        // otherwise this page is replaced by the Detay.
        const step = afterEditSave(location.key, location.state, id);
        if (step.kind === 'back') navigate(-1);
        else navigate(step.to, { replace: true });
      } else {
        // If we arrived here from the Beklemede-Google queue, lift the
        // google_event_id off the pending row so the new reservation links
        // straight to its calendar event (and the trigger PATCHes that event
        // with our format on first sync). The pending row is then marked
        // imported so it drops off the queue.
        const googlePendingId = searchParams.get('google_pending');
        let googleEventId: string | null = null;
        if (googlePendingId) {
          const { data: pending } = await supabase
            .from('pending_google_reservations')
            .select('google_event_id')
            .eq('id', googlePendingId)
            .maybeSingle();
          googleEventId = pending?.google_event_id ?? null;
        }

        const created = await createReservation({
          property_id: propertyId,
          unit_id: unitId,
          guest_id: guestId,
          stay_start,
          stay_end,
          stay_type: stayType,
          total_amount: totalAmount,
          deposit,
          auto_debit: effectiveAutoDebit,
          status,
          note: note.trim() || null,
          created_by: user.id,
          google_event_id: googleEventId,
        });

        if (googlePendingId) {
          // Best-effort: don't fail the redirect if the audit update flakes.
          markPendingImported(googlePendingId, created.id).catch(() => {});
        }

        navigate(`/reservations/${created.id}`, { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kaydedilemedi');
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-stone-600 dark:text-stone-300">Yükleniyor…</p>;
  }

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <button
        type="button"
        onClick={goBack}
        className="inline-block text-sm text-emerald-600 hover:underline dark:text-emerald-500"
      >
        ← Geri
      </button>
      <h1 className="text-2xl font-semibold text-stone-900 dark:text-stone-100">
        {isEdit ? 'Rezervasyon Düzenle' : 'Yeni Rezervasyon'}
      </h1>

      {properties.length === 0 && (
        <Card className="border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40">
          <p className="text-sm text-amber-700 dark:text-amber-400">
            Önce bir mülk eklemelisiniz.{' '}
            <Link to="/properties/new" className="underline">
              Mülk ekle
            </Link>
          </p>
        </Card>
      )}

      {guests.length === 0 && (
        <Card className="border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40">
          <p className="text-sm text-amber-700 dark:text-amber-400">
            Önce bir misafir eklemelisiniz.{' '}
            <Link to="/guests/new" className="underline">
              Misafir ekle
            </Link>
          </p>
        </Card>
      )}

      {showGuestModal && (
        <QuickAddGuestModal
          onClose={() => setShowGuestModal(false)}
          onCreated={(guest) => {
            setGuests((prev) => [guest, ...prev]);
            setGuestId(guest.id);
            setShowGuestModal(false);
          }}
          onPickExisting={async (picked) => {
            // Re-read the list rather than build a row from the lookup's three
            // fields: the Misafir field shows what the list row carries (the
            // Sorunlu mark included), and a guest created by a colleague after
            // this form opened is not in the list held here.
            const fresh = await listGuests();
            if (!fresh.some((g) => g.id === picked.id)) {
              throw new Error(
                'Bu misafir listenizde görünmüyor. Sayfayı yenileyip misafiri Misafir alanından seçin.',
              );
            }
            setGuests(fresh);
            setGuestId(picked.id);
            setShowGuestModal(false);
          }}
        />
      )}

      {showCompanionModal && guestId && (
        <CompanionModal
          guestId={guestId}
          companion={null}
          onClose={() => setShowCompanionModal(false)}
          onSaved={() => setShowCompanionModal(false)}
        />
      )}

      <Card>
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <Select
            label="Mülk"
            name="property"
            required
            value={propertyId}
            onChange={setPropertyId}
            options={properties.map((p) => ({ value: p.id, label: p.name }))}
            placeholder="Mülk seçin"
          />

          <Select
            label="Birim"
            name="unit"
            required
            value={unitId}
            onChange={setUnitId}
            options={units.map((u) => ({
              value: u.id,
              label: `${u.name} (${formatTRY(Number(u.base_price))}/gece)`,
            }))}
            placeholder={propertyId ? 'Birim seçin' : 'Önce mülk seçin'}
            disabled={!propertyId}
          />

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="guest"
                className="block text-sm font-medium text-stone-700 dark:text-stone-300"
              >
                Misafir<span className="ml-0.5 text-red-500">*</span>
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowCompanionModal(true)}
                  disabled={!guestId}
                  className="inline-flex items-center gap-1 rounded-md border border-stone-300 px-2.5 py-1 text-xs font-medium text-stone-700 transition-colors hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  + Ek Misafir
                </button>
                <button
                  type="button"
                  onClick={() => setShowGuestModal(true)}
                  className="inline-flex items-center gap-1 rounded-md bg-sky-700 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-sky-800 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                >
                  <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <path
                      d="M10 4v12M4 10h12"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                  Yeni Misafir
                </button>
              </div>
            </div>
            <Select
              name="guest"
              searchable
              required
              value={guestId}
              onChange={setGuestId}
              options={guests.map((g) => ({
                value: g.id,
                label: g.phone ? `${g.full_name} — ${g.phone}` : g.full_name,
              }))}
              placeholder="Misafir seçin"
            />
          </div>

          {/* Güniçi (day-use) toggle. When on, replace nights with start/end
              times on a single calendar date. Stays under ~4 hours typical. */}
          <label className="flex items-center gap-2 rounded-md border border-stone-200 px-3 py-2 text-sm text-stone-700 dark:border-stone-700 dark:text-stone-300">
            <input
              type="checkbox"
              checked={stayType === 'DAYUSE'}
              onChange={(e) => setStayType(e.target.checked ? 'DAYUSE' : 'OVERNIGHT')}
              className="h-4 w-4 rounded border-stone-300 text-amber-600 focus:ring-amber-500"
            />
            Güniçi konaklama (saatlik)
          </label>

          {stayType === 'OVERNIGHT' ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <DateInput
                  label="Giriş"
                  name="checkin"
                  required
                  value={checkin}
                  onChange={setCheckin}
                />
                <NumberInput
                  label="Gece"
                  name="nights"
                  min={1}
                  max={365}
                  required
                  value={nights}
                  onChange={handleNightsChange}
                />
              </div>

              <div>
                <label
                  htmlFor="checkin_time"
                  className="block text-sm font-medium text-stone-700 dark:text-stone-300"
                >
                  Giriş saati<span className="ml-0.5 text-red-500">*</span>
                </label>
                <input
                  id="checkin_time"
                  name="checkin_time"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-2][0-9]:[0-5][0-9]"
                  maxLength={5}
                  placeholder="14:00"
                  required
                  value={checkinTime}
                  onChange={(e) => {
                    setCheckinTime(maskTime(e.target.value));
                    setCheckinTimeEdited(true);
                  }}
                  className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder-stone-400 shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100 dark:placeholder-stone-500"
                />
                <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                  Oluşturma saatiyle otomatik dolar; gerekiyorsa değiştirin.
                </p>
              </div>

              <p className="text-xs text-stone-600 dark:text-stone-300">
                Çıkış tarihi: <strong>{checkout}</strong>
                {selectedUnit && (
                  <>
                    {' · '}Önerilen tutar: <strong>{formatTRY(suggestedTotal)}</strong>
                    {overrideNightsCount > 0 && (
                      <>
                        {' '}
                        <span className="text-emerald-700 dark:text-emerald-400">
                          ({overrideNightsCount} gece özel fiyat)
                        </span>
                      </>
                    )}
                  </>
                )}
              </p>
            </>
          ) : (
            <>
              <DateInput
                label="Tarih"
                name="dayuse_date"
                required
                value={checkin}
                onChange={setCheckin}
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="start_time"
                    className="block text-sm font-medium text-stone-700 dark:text-stone-300"
                  >
                    Başlangıç saati<span className="ml-0.5 text-red-500">*</span>
                  </label>
                  <input
                    id="start_time"
                    name="start_time"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-2][0-9]:[0-5][0-9]"
                    maxLength={5}
                    placeholder="14:00"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(maskTime(e.target.value))}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder-stone-400 shadow-sm focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100 dark:placeholder-stone-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="end_time"
                    className="block text-sm font-medium text-stone-700 dark:text-stone-300"
                  >
                    Bitiş saati<span className="ml-0.5 text-red-500">*</span>
                  </label>
                  <input
                    id="end_time"
                    name="end_time"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-2][0-9]:[0-5][0-9]"
                    maxLength={5}
                    placeholder="16:00"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(maskTime(e.target.value))}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder-stone-400 shadow-sm focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100 dark:placeholder-stone-500"
                  />
                </div>
              </div>
              <p className="text-xs text-stone-600 dark:text-stone-300">
                Süre: <strong>{startTime}–{endTime}</strong>{' '}
                <span className="text-stone-500 dark:text-stone-400">
                  · Tutarı manuel giriniz.
                </span>
              </p>
            </>
          )}

          <NumberInput
            label="Toplam Tutar (₺)"
            name="total_amount"
            min={0}
            step={50}
            required
            value={totalAmount}
            onChange={(v) => {
              setTotalAmount(v);
              setTotalEdited(true);
              // Capture the per-night rate so a later "Gece" change rescales it.
              perNightRef.current = nights > 0 ? v / nights : null;
            }}
          />

          <NumberInput
            label="Kapora (₺)"
            name="deposit"
            min={0}
            step={50}
            value={deposit}
            onChange={setDeposit}
          />

          <Select
            label="Durum"
            name="status"
            required
            value={status}
            onChange={(v) => {
              setStatus(v as ReservationStatus);
              setStatusEdited(true);
            }}
            options={statusOptions}
          />
          {isEdit && !statusEdited && loadedStay?.status === 'completed' && status !== 'completed' && (
            <p className="-mt-2 text-xs text-amber-700 dark:text-amber-400">
              Çıkış ileri alındı; konaklama devam ettiği için durum “
              {STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status}” yapıldı.
              Farklı olmasını istiyorsanız yukarıdan seçin.
            </p>
          )}
          {!isCancelReviewer && status !== 'cancelled' && (
            <p className="-mt-2 text-xs text-stone-500 dark:text-stone-400">
              İptal için rezervasyon detayındaki “İptal Et” ile yönetici onayı
              isteyin.
            </p>
          )}

          {/* Auto-debit accrues the stay night by night: each day, at the
              check-in hour, one night's share (toplam / gece sayısı) is posted
              to the guest's cari. Day-use stays don't expose the toggle. */}
          {stayType === 'OVERNIGHT' && (
            <label className="flex items-center gap-2 text-sm text-stone-700 dark:text-stone-300">
              <input
                type="checkbox"
                checked={autoDebit}
                onChange={(e) => setAutoDebit(e.target.checked)}
                className="h-4 w-4 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500"
              />
              Otomatik borçlandır (her gün giriş saatinde bir gecelik ücret carisine işlenir)
            </label>
          )}

          {!showNote ? (
            <button
              type="button"
              onClick={() => setShowNote(true)}
              className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-1 text-sm font-medium text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-400 dark:hover:bg-emerald-900/50"
            >
              + Not Ekle
            </button>
          ) : (
            <div>
              <label
                htmlFor="reservation_note"
                className="block text-sm font-medium text-stone-700 dark:text-stone-300"
              >
                Not
              </label>
              <textarea
                id="reservation_note"
                name="reservation_note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Bu rezervasyon için not (örn. geç giriş, özel istek)…"
                className="mt-1 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-stone-900 placeholder-stone-400 transition-colors focus:border-emerald-500 focus:outline-none dark:border-stone-600 dark:bg-stone-800 dark:text-stone-100 dark:placeholder-stone-500"
              />
            </div>
          )}

          {error && (
            <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-400">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" disabled={saving} onClick={goBack}>
              İptal
            </Button>
            <Button type="submit" loading={saving}>
              {isEdit ? 'Kaydet' : 'Oluştur'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
