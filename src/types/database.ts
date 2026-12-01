/**
 * Type-safe Database shape for the Supabase client.
 *
 * ⚠️ This file is a manual scaffold. After running migrations in Supabase,
 * regenerate it with the Supabase CLI for fully accurate types:
 *
 *   npx supabase gen types typescript --project-id <ref> --schema public > src/types/database.ts
 *
 * Shape must match what `@supabase/supabase-js` expects — use a top-level
 * `type Database = { ... }` alias (NOT interface) and inline all returns.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Role =
  | 'SUPER_ADMIN'
  | 'PROPERTY_MANAGER'
  // Region yönetici — behaves as PROPERTY_MANAGER but scoped to the Bornova
  // region (server: auth_role() normalises it to PROPERTY_MANAGER, auth_region()
  // derives 'bornova'). Migration 098.
  | 'YONETICI_BORNOVA'
  | 'RECEPTION'
  | 'HOUSEKEEPING'
  | 'YETKILI'
  // Region personel — behaves as YETKILI but scoped to Bornova. Migration 100.
  | 'PERSONEL_BORNOVA'
  // Technical staff — read-only reservation Liste + issue reporting only, across
  // ALL regions (server: auth_role() normalises to HOUSEKEEPING, sees every
  // property via an auth_sees_property bypass). Migrations 114 + 117.
  | 'TEKNIK_PERSONEL'
  | 'PENDING';
/** Which properties a staff member works across (branch isolation, migration 033). */
export type AccessScope = 'ALL' | 'HOTELS' | 'APARTMENTS';
export type PropertyType = 'HOTEL' | 'APARTMENT';
export type RoomType =
  | '1+0' | '1+1' | '2+1'         // Apartment layouts
  | 'SINGLE' | 'DOUBLE' | 'TRIPLE' | 'QUAD'; // Hotel rooms (capacity-named)
export type ReservationStatus =
  | 'pending'
  | 'active'
  | 'completed'
  | 'cancelled'
  | 'upcoming';
/** OVERNIGHT (multi-night, midnight-aligned) vs. DAYUSE (same-day 2-4h). */
export type StayType = 'OVERNIGHT' | 'DAYUSE';
export type LedgerEntryType = 'DEBT' | 'PAYMENT';
export type PaymentMethod = 'CASH' | 'TRANSFER' | 'CARD';
export type AccountType = 'CASH' | 'BANK' | 'CARD';
export type TxDirection = 'IN' | 'OUT';
export type PaymentStatus = 'UNCONFIRMED' | 'CONFIRMED' | 'DISPUTED';
export type HousekeepingStatus = 'DIRTY' | 'IN_PROGRESS' | 'CLEAN';
export type KbsStatus = 'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED';

export type Database = {
  public: {
    Tables: {
      properties: {
        Row: {
          id: string;
          name: string;
          type: PropertyType;
          address: string | null;
          manager_user_id: string | null;
          photo_paths: string[];
          region: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          type: PropertyType;
          address?: string | null;
          manager_user_id?: string | null;
          photo_paths?: string[];
          region?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          type?: PropertyType;
          address?: string | null;
          manager_user_id?: string | null;
          photo_paths?: string[];
          region?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      units: {
        Row: {
          id: string;
          property_id: string;
          name: string;
          room_type: RoomType;
          capacity: number;
          base_price: number;
          catalog_url: string | null;
          photo_paths: string[];
          created_at: string;
        };
        Insert: {
          id?: string;
          property_id: string;
          name: string;
          room_type: RoomType;
          capacity: number;
          base_price: number;
          catalog_url?: string | null;
          photo_paths?: string[];
          created_at?: string;
        };
        Update: {
          id?: string;
          property_id?: string;
          name?: string;
          room_type?: RoomType;
          capacity?: number;
          base_price?: number;
          catalog_url?: string | null;
          photo_paths?: string[];
          created_at?: string;
        };
        Relationships: [];
      };
      staff_profiles: {
        Row: {
          user_id: string;
          full_name: string;
          role: Role;
          property_id: string | null;
          access_scope: AccessScope;
          region: string | null;
          salary: number | null;
          salary_day: number | null;
          hire_date: string | null;
          created_at: string;
          deleted_at: string | null;
        };
        Insert: {
          user_id: string;
          full_name: string;
          role: Role;
          property_id?: string | null;
          access_scope?: AccessScope;
          region?: string | null;
          salary?: number | null;
          salary_day?: number | null;
          hire_date?: string | null;
          created_at?: string;
          deleted_at?: string | null;
        };
        Update: {
          user_id?: string;
          full_name?: string;
          role?: Role;
          property_id?: string | null;
          access_scope?: AccessScope;
          region?: string | null;
          salary?: number | null;
          salary_day?: number | null;
          hire_date?: string | null;
          created_at?: string;
          deleted_at?: string | null;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent: string | null;
          created_at: string;
          last_seen_at: string;
          /**
           * Events switched off on THIS device (migration 148). null = the
           * device has no list of its own yet and follows the account's
           * notification_preferences; [] = everything on.
           */
          muted_events: string[] | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent?: string | null;
          created_at?: string;
          last_seen_at?: string;
          muted_events?: string[] | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          endpoint?: string;
          p256dh?: string;
          auth?: string;
          user_agent?: string | null;
          created_at?: string;
          last_seen_at?: string;
          muted_events?: string[] | null;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          body: string | null;
          url: string | null;
          kind: 'issue' | 'payment' | 'reservation' | 'system';
          event_type: string | null;
          data: Json | null;
          read_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          body?: string | null;
          url?: string | null;
          kind: 'issue' | 'payment' | 'reservation' | 'system';
          event_type?: string | null;
          data?: Json | null;
          read_at?: string | null;
          created_at?: string;
        };
        Update: {
          // Client only flips read_at; full shape kept for type completeness.
          id?: string;
          user_id?: string;
          title?: string;
          body?: string | null;
          url?: string | null;
          kind?: 'issue' | 'payment' | 'reservation' | 'system';
          event_type?: string | null;
          data?: Json | null;
          read_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      google_oauth_tokens: {
        Row: {
          user_id: string;
          access_token: string;
          refresh_token: string;
          expires_at: string;
          calendar_id: string;
          last_sync_token: string | null;
          connected_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          access_token: string;
          refresh_token: string;
          expires_at: string;
          calendar_id?: string;
          last_sync_token?: string | null;
          connected_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          access_token?: string;
          refresh_token?: string;
          expires_at?: string;
          calendar_id?: string;
          last_sync_token?: string | null;
          connected_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      pending_google_reservations: {
        Row: {
          id: string;
          google_event_id: string;
          summary: string | null;
          description: string | null;
          start_at: string;
          end_at: string;
          raw_payload: Json | null;
          status: 'pending' | 'imported' | 'dismissed';
          reservation_id: string | null;
          imported_at: string | null;
          dismissed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          google_event_id: string;
          summary?: string | null;
          description?: string | null;
          start_at: string;
          end_at: string;
          raw_payload?: Json | null;
          status?: 'pending' | 'imported' | 'dismissed';
          reservation_id?: string | null;
          imported_at?: string | null;
          dismissed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          google_event_id?: string;
          summary?: string | null;
          description?: string | null;
          start_at?: string;
          end_at?: string;
          raw_payload?: Json | null;
          status?: 'pending' | 'imported' | 'dismissed';
          reservation_id?: string | null;
          imported_at?: string | null;
          dismissed_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      notification_preferences: {
        Row: {
          user_id: string;
          event_type: string;
          enabled: boolean;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          event_type: string;
          enabled?: boolean;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          event_type?: string;
          enabled?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      staff_salary_payments: {
        Row: {
          id: string;
          user_id: string;
          amount: number;
          paid_at: string;
          source: 'AUTO' | 'MANUAL';
          pay_period: string; // DATE → "YYYY-MM-01"
          cash_account_id: string | null;
          cash_tx_id: string | null;
          note: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          amount: number;
          paid_at?: string;
          source: 'AUTO' | 'MANUAL';
          pay_period: string;
          cash_account_id?: string | null;
          cash_tx_id?: string | null;
          note?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          // Append-only by RLS — shape kept for type completeness only.
          id?: string;
          user_id?: string;
          amount?: number;
          paid_at?: string;
          source?: 'AUTO' | 'MANUAL';
          pay_period?: string;
          cash_account_id?: string | null;
          cash_tx_id?: string | null;
          note?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      guests: {
        Row: {
          id: string;
          full_name: string;
          tc_kimlik_encrypted: string | null;
          // Keyed HMAC fingerprint of the TC (migration 140) — powers the
          // "same TC twice" block. Not reversible, never shown in the UI.
          tc_kimlik_hash: string | null;
          passport_encrypted: string | null;
          // Same idea for the passport (migration 141) — keyed, not reversible.
          passport_hash: string | null;
          phone: string | null;
          email: string | null;
          address: string | null;
          nationality: string | null;
          is_problematic: boolean;
          problematic_note: string | null;
          consent_given_at: string | null;
          consent_version: string | null;
          created_at: string;
          created_by: string | null;
        };
        // NOTE: the encrypted fields and their *_hash fingerprints are
        // intentionally omitted from Insert/Update — use the create_guest /
        // update_guest RPCs, which handle encryption and both fingerprints
        // server-side. The hashes cannot be produced client-side anyway: they
        // need the Vault key, and tc_fingerprint() / passport_fingerprint()
        // are revoked from authenticated.
        Insert: {
          id?: string;
          full_name: string;
          phone?: string | null;
          email?: string | null;
          address?: string | null;
          nationality?: string | null;
          is_problematic?: boolean;
          problematic_note?: string | null;
          consent_given_at?: string | null;
          consent_version?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          full_name?: string;
          phone?: string | null;
          email?: string | null;
          address?: string | null;
          nationality?: string | null;
          is_problematic?: boolean;
          problematic_note?: string | null;
          consent_given_at?: string | null;
          consent_version?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      guest_companions: {
        Row: {
          id: string;
          guest_id: string;
          full_name: string;
          relationship: string | null;
          birth_date: string | null;
          nationality: string | null;
          tc_kimlik_encrypted: string | null;
          passport_encrypted: string | null;
          created_at: string;
        };
        // Encrypted fields omitted from Insert/Update — use the
        // create_companion / update_companion RPCs which encrypt server-side.
        Insert: {
          id?: string;
          guest_id: string;
          full_name: string;
          relationship?: string | null;
          birth_date?: string | null;
          nationality?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          guest_id?: string;
          full_name?: string;
          relationship?: string | null;
          birth_date?: string | null;
          nationality?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      reservations: {
        Row: {
          id: string;
          property_id: string;
          unit_id: string;
          guest_id: string;
          stay_start: string;
          stay_end: string;
          status: ReservationStatus;
          stay_type: StayType;
          total_amount: number;
          deposit: number;
          auto_debit: boolean;
          created_by: string;
          created_at: string;
          notified_2d_before: string | null;
          late_checkout_hours: number;
          google_event_id: string | null;
          cari_blocked: boolean;
          deleted_property_name: string | null;
          deleted_unit_name: string | null;
          note: string | null;
          /**
           * When the stay was completed (migration 146). Written only by the
           * database (trigger reservations_status_bookkeeping): it is in Row
           * and deliberately NOT in Insert / Update — a value sent by a client
           * is ignored.
           */
          completed_at: string | null;
        };
        Insert: {
          id?: string;
          property_id: string;
          unit_id: string;
          guest_id: string;
          stay_start: string;
          stay_end: string;
          status: ReservationStatus;
          stay_type?: StayType;
          total_amount: number;
          deposit?: number;
          auto_debit?: boolean;
          created_by: string;
          created_at?: string;
          notified_2d_before?: string | null;
          late_checkout_hours?: number;
          google_event_id?: string | null;
          cari_blocked?: boolean;
          deleted_property_name?: string | null;
          deleted_unit_name?: string | null;
          note?: string | null;
        };
        Update: {
          id?: string;
          property_id?: string;
          unit_id?: string;
          guest_id?: string;
          stay_start?: string;
          stay_end?: string;
          status?: ReservationStatus;
          stay_type?: StayType;
          total_amount?: number;
          deposit?: number;
          auto_debit?: boolean;
          created_by?: string;
          created_at?: string;
          notified_2d_before?: string | null;
          late_checkout_hours?: number;
          google_event_id?: string | null;
          cari_blocked?: boolean;
          deleted_property_name?: string | null;
          deleted_unit_name?: string | null;
          note?: string | null;
        };
        Relationships: [];
      };
      reservation_deletion_requests: {
        Row: {
          id: string;
          reservation_id: string;
          property_id: string | null;
          requested_by: string | null;
          reason: string | null;
          status: 'pending' | 'approved' | 'denied';
          resolved_by: string | null;
          resolved_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          reservation_id: string;
          property_id?: string | null;
          requested_by?: string | null;
          reason?: string | null;
          status?: 'pending' | 'approved' | 'denied';
          resolved_by?: string | null;
          resolved_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          reservation_id?: string;
          property_id?: string | null;
          requested_by?: string | null;
          reason?: string | null;
          status?: 'pending' | 'approved' | 'denied';
          resolved_by?: string | null;
          resolved_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      reservation_cancellation_requests: {
        Row: {
          id: string;
          reservation_id: string;
          property_id: string | null;
          requested_by: string | null;
          reason: string | null;
          status: 'pending' | 'approved' | 'denied';
          resolved_by: string | null;
          resolved_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          reservation_id: string;
          property_id?: string | null;
          requested_by?: string | null;
          reason?: string | null;
          status?: 'pending' | 'approved' | 'denied';
          resolved_by?: string | null;
          resolved_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          reservation_id?: string;
          property_id?: string | null;
          requested_by?: string | null;
          reason?: string | null;
          status?: 'pending' | 'approved' | 'denied';
          resolved_by?: string | null;
          resolved_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      property_nightly_prices: {
        Row: {
          id: string;
          property_id: string;
          unit_id: string;
          price_date: string; // DATE column → "YYYY-MM-DD"
          price: number;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          property_id: string;
          unit_id: string;
          price_date: string;
          price: number;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          property_id?: string;
          unit_id?: string;
          price_date?: string;
          price?: number;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      property_date_notes: {
        Row: {
          id: string;
          property_id: string;
          unit_id: string;
          note_date: string; // DATE column → "YYYY-MM-DD"
          note: string;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          property_id: string;
          unit_id: string;
          note_date: string;
          note: string;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          property_id?: string;
          unit_id?: string;
          note_date?: string;
          note?: string;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      property_blocks: {
        Row: {
          id: string;
          property_id: string;
          unit_id: string;
          block_start: string;
          block_end: string;
          reason: string | null;
          created_by: string | null;
          created_at: string;
          // block_range is a server-side generated tstzrange — not surfaced
          // to JS callers, the start/end columns are the source of truth.
        };
        Insert: {
          id?: string;
          property_id: string;
          unit_id: string;
          block_start: string;
          block_end: string;
          reason?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          property_id?: string;
          unit_id?: string;
          block_start?: string;
          block_end?: string;
          reason?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      cash_accounts: {
        Row: {
          id: string;
          property_id: string;
          name: string;
          account_type: AccountType;
          currency: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          property_id: string;
          name: string;
          account_type: AccountType;
          currency?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          property_id?: string;
          name?: string;
          account_type?: AccountType;
          currency?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      ledger_entries: {
        Row: {
          id: string;
          guest_id: string;
          reservation_id: string | null;
          type: LedgerEntryType;
          amount: number;
          currency: string;
          note: string | null;
          created_by: string | null;
          created_at: string;
          payment_collection_id: string | null;
        };
        Insert: {
          id?: string;
          guest_id: string;
          reservation_id?: string | null;
          type: LedgerEntryType;
          amount: number;
          currency?: string;
          note?: string | null;
          created_by?: string | null;
          created_at?: string;
          payment_collection_id?: string | null;
        };
        Update: {
          // ledger_entries are append-only by RLS — no UPDATE/DELETE policies.
          // Shape here is for type-completeness only.
          id?: string;
          guest_id?: string;
          reservation_id?: string | null;
          type?: LedgerEntryType;
          amount?: number;
          currency?: string;
          note?: string | null;
          created_by?: string | null;
          created_at?: string;
          payment_collection_id?: string | null;
        };
        Relationships: [];
      };
      housekeeping_issues: {
        Row: {
          id: string;
          task_id: string | null;
          property_id: string;
          unit_id: string;
          description: string;
          photo_paths: string[];
          status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
          reported_by: string | null;
          created_at: string;
          resolved_at: string | null;
        };
        Insert: {
          id?: string;
          task_id?: string | null;
          property_id: string;
          unit_id: string;
          description: string;
          photo_paths?: string[];
          status?: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
          reported_by?: string | null;
          created_at?: string;
          resolved_at?: string | null;
        };
        Update: {
          id?: string;
          task_id?: string | null;
          property_id?: string;
          unit_id?: string;
          description?: string;
          photo_paths?: string[];
          status?: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
          reported_by?: string | null;
          created_at?: string;
          resolved_at?: string | null;
        };
        Relationships: [];
      };
      housekeeping_tasks: {
        Row: {
          id: string;
          property_id: string;
          unit_id: string;
          status: HousekeepingStatus;
          notes: string | null;
          updated_by: string | null;
          updated_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          property_id: string;
          unit_id: string;
          status: HousekeepingStatus;
          notes?: string | null;
          updated_by?: string | null;
          updated_at?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          property_id?: string;
          unit_id?: string;
          status?: HousekeepingStatus;
          notes?: string | null;
          updated_by?: string | null;
          updated_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      message_templates: {
        Row: {
          id: string;
          name: string;
          content: string;
          is_default: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          content: string;
          is_default?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          content?: string;
          is_default?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      trash_entries: {
        Row: {
          id: string;
          entity_type: string;
          entity_id: string;
          entity_label: string | null;
          branch_id: string | null;
          payload: Json;
          deleted_by: string | null;
          deleted_at: string;
        };
        Insert: {
          id?: string;
          entity_type: string;
          entity_id: string;
          entity_label?: string | null;
          branch_id?: string | null;
          payload: Json;
          deleted_by?: string | null;
          deleted_at?: string;
        };
        Update: {
          id?: string;
          entity_type?: string;
          entity_id?: string;
          entity_label?: string | null;
          branch_id?: string | null;
          payload?: Json;
          deleted_by?: string | null;
          deleted_at?: string;
        };
        Relationships: [];
      };
      audit_log: {
        Row: {
          id: string;
          user_id: string | null;
          action: string;
          entity_type: string;
          entity_id: string | null;
          metadata: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          action: string;
          entity_type: string;
          entity_id?: string | null;
          metadata?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          action?: string;
          entity_type?: string;
          entity_id?: string | null;
          metadata?: Json | null;
          created_at?: string;
        };
        Relationships: [];
      };
      staff_advances: {
        Row: {
          id: string;
          user_id: string;
          amount: number;
          note: string | null;
          given_at: string;
          created_by: string;
          /** Set only when the avans is FULLY recovered (migration 131). */
          settled_at: string | null;
          /** How much a salary has recovered so far; outstanding = amount - this. */
          settled_amount: number;
        };
        Insert: {
          id?: string;
          user_id: string;
          amount: number;
          note?: string | null;
          given_at?: string;
          created_by: string;
          settled_at?: string | null;
          settled_amount?: number;
        };
        Update: {
          // Append-only by convention; UI doesn't expose update/delete.
          id?: string;
          user_id?: string;
          amount?: number;
          note?: string | null;
          given_at?: string;
          created_by?: string;
          settled_at?: string | null;
          settled_amount?: number;
        };
        Relationships: [];
      };
      expenses: {
        Row: {
          id: string;
          property_id: string | null;
          deleted_property_name: string | null;
          category: string;
          amount: number;
          description: string | null;
          expense_date: string; // DATE column → "YYYY-MM-DD"
          is_recurring: boolean;
          paid_from_kasa: boolean;
          recurring_source_id: string | null;
          recurring_day: number | null;
          region: string | null;
          unit_id: string | null;
          approval_status: 'pending' | 'approved' | 'rejected';
          reviewed_by: string | null;
          reviewed_at: string | null;
          rejection_reason: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          property_id?: string | null;
          deleted_property_name?: string | null;
          category: string;
          amount: number;
          description?: string | null;
          expense_date: string;
          is_recurring?: boolean;
          paid_from_kasa?: boolean;
          recurring_source_id?: string | null;
          recurring_day?: number | null;
          region?: string | null;
          unit_id?: string | null;
          approval_status?: 'pending' | 'approved' | 'rejected';
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          rejection_reason?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          property_id?: string | null;
          deleted_property_name?: string | null;
          category?: string;
          amount?: number;
          description?: string | null;
          expense_date?: string;
          is_recurring?: boolean;
          paid_from_kasa?: boolean;
          recurring_source_id?: string | null;
          recurring_day?: number | null;
          region?: string | null;
          unit_id?: string | null;
          approval_status?: 'pending' | 'approved' | 'rejected';
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          rejection_reason?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      payment_collections: {
        Row: {
          id: string;
          reservation_id: string;
          property_id: string;
          collected_by_user_id: string;
          amount: number;
          method: PaymentMethod;
          receipt_photo_path: string | null;
          status: PaymentStatus;
          confirmed_by: string | null;
          confirmed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          reservation_id: string;
          property_id: string;
          collected_by_user_id: string;
          amount: number;
          method: PaymentMethod;
          receipt_photo_path?: string | null;
          status?: PaymentStatus;
          confirmed_by?: string | null;
          confirmed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          reservation_id?: string;
          property_id?: string;
          collected_by_user_id?: string;
          amount?: number;
          method?: PaymentMethod;
          receipt_photo_path?: string | null;
          status?: PaymentStatus;
          confirmed_by?: string | null;
          confirmed_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      cash_transactions: {
        Row: {
          id: string;
          cash_account_id: string;
          amount: number;
          direction: TxDirection;
          description: string | null;
          ref_type: string | null;
          ref_id: string | null;
          created_by: string | null;
          created_at: string;
          payment_collection_id: string | null;
          approval_status: 'pending' | 'approved' | 'rejected';
          submitted_by: string | null;
          reviewed_by: string | null;
          reviewed_at: string | null;
          rejection_reason: string | null;
          property_id: string | null;
          deleted_property_name: string | null;
        };
        Insert: {
          id?: string;
          cash_account_id: string;
          amount: number;
          direction: TxDirection;
          description?: string | null;
          ref_type?: string | null;
          ref_id?: string | null;
          created_by?: string | null;
          created_at?: string;
          payment_collection_id?: string | null;
          approval_status?: 'pending' | 'approved' | 'rejected';
          submitted_by?: string | null;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          rejection_reason?: string | null;
          property_id?: string | null;
          deleted_property_name?: string | null;
        };
        Update: {
          // Direct UPDATE on cash_transactions has no RLS policy — admin
          // status flips go through approve_cash_tx / reject_cash_tx RPCs,
          // which are SECURITY DEFINER. This shape is for type-completeness.
          id?: string;
          cash_account_id?: string;
          amount?: number;
          direction?: TxDirection;
          description?: string | null;
          ref_type?: string | null;
          ref_id?: string | null;
          created_by?: string | null;
          created_at?: string;
          payment_collection_id?: string | null;
          approval_status?: 'pending' | 'approved' | 'rejected';
          submitted_by?: string | null;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          rejection_reason?: string | null;
          property_id?: string | null;
          deleted_property_name?: string | null;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      create_guest: {
        Args: {
          _full_name: string;
          _tc_kimlik?: string | null;
          _passport?: string | null;
          _phone?: string | null;
          _email?: string | null;
          _address?: string | null;
          _nationality?: string | null;
          _is_problematic?: boolean;
          _problematic_note?: string | null;
        };
        Returns: Database['public']['Tables']['guests']['Row'];
      };
      update_guest: {
        Args: {
          _id: string;
          _full_name: string;
          _tc_kimlik?: string | null;
          _passport?: string | null;
          _phone?: string | null;
          _email?: string | null;
          _address?: string | null;
          _nationality?: string | null;
          _is_problematic?: boolean;
          _problematic_note?: string | null;
        };
        Returns: Database['public']['Tables']['guests']['Row'];
      };
      get_guest_decrypted: {
        Args: { _id: string };
        Returns: {
          id: string;
          full_name: string;
          tc_kimlik: string | null;
          passport: string | null;
          phone: string | null;
          email: string | null;
          address: string | null;
          nationality: string | null;
          is_problematic: boolean;
          problematic_note: string | null;
          consent_given_at: string | null;
          consent_version: string | null;
          created_at: string;
        }[];
      };
      set_guest_problematic: {
        Args: {
          _id: string;
          _is_problematic: boolean;
          _note?: string | null;
        };
        Returns: Database['public']['Tables']['guests']['Row'];
      };
      /**
       * Migration 147. The guest(s) holding a TC kimlik / passport number, for
       * the roles that make reservations. Writes one audit_log row per guest
       * returned (GUEST_IDENTITY_LOOKUP).
       */
      find_guest_by_identity: {
        Args: {
          _tc_kimlik?: string | null;
          _passport?: string | null;
        };
        Returns: {
          id: string;
          full_name: string;
          phone: string | null;
          /** 'tc' | 'passport' | 'tc+passport' */
          matched: string;
        }[];
      };
      /**
       * Migration 146. { server_now, marks[], stays[] } for the Temizlik
       * screen — read and validated by loadCleaningSnapshot().
       */
      cleaning_snapshot: {
        Args: { p_lookback_days?: number };
        Returns: Json;
      };
      set_cari_blocked: {
        Args: { _reservation_id: string; _blocked: boolean };
        Returns: undefined;
      };
      delete_property: {
        Args: { _property_id: string };
        Returns: undefined;
      };
      set_nightly_price_range: {
        Args: {
          _property_id: string;
          _unit_id: string;
          _start_date: string;
          _end_date: string;
          _price: number;
        };
        Returns: number; // count of nights upserted
      };
      pay_staff_salary: {
        Args: {
          _user_id: string;
          _amount: number;
          _pay_period: string; // DATE
          _note?: string | null;
        };
        Returns: Database['public']['Tables']['staff_salary_payments']['Row'];
      };
      collect_payment: {
        Args: {
          _reservation_id: string;
          _amount: number;
          _method: PaymentMethod;
          _cash_account_id?: string | null;
          _note?: string | null;
        };
        Returns: string; // payment_collections.id
      };
      confirm_payment: {
        Args: { _payment_id: string };
        Returns: Database['public']['Tables']['payment_collections']['Row'];
      };
      dispute_payment: {
        Args: { _payment_id: string };
        Returns: Database['public']['Tables']['payment_collections']['Row'];
      };
      soft_delete_entity: {
        Args: { p_type: string; p_id: string };
        Returns: string; // trash_entries.id
      };
      delete_advance_cascade: {
        Args: { p_advance_id: string };
        Returns: undefined;
      };
      restore_trash: {
        Args: { _trash_id: string };
        Returns: string; // trash_entries.id (renamed param + uuid return in migration 065)
      };
      get_public_unit_gallery: {
        Args: { p_unit_id: string };
        Returns: {
          id: string;
          name: string;
          room_type: RoomType;
          capacity: number;
          base_price: number;
          photo_paths: string[];
          property_id: string;
          property_name: string;
          property_type: PropertyType;
          property_address: string | null;
        } | null;
      };
      update_own_full_name: {
        Args: { p_full_name: string };
        Returns: Database['public']['Tables']['staff_profiles']['Row'];
      };
      cash_account_balances: {
        Args: Record<PropertyKey, never>;
        Returns: { cash_account_id: string; balance: number }[];
      };
      record_expense: {
        Args: {
          _property_id: string | null;
          _category: string;
          _amount: number;
          _description: string | null;
          _expense_date: string;
          _is_recurring: boolean;
          _paid_from_kasa: boolean;
          _recurring_day?: number | null;
        };
        Returns: Database['public']['Tables']['expenses']['Row'];
      };
      stop_recurring_expense: {
        Args: { _template_id: string };
        Returns: void;
      };
      post_recurring_instance_now: {
        Args: { _template_id: string };
        Returns: Database['public']['Tables']['expenses']['Row'];
      };
      request_reservation_deletion: {
        Args: { _reservation_id: string; _reason?: string | null };
        Returns: Database['public']['Tables']['reservation_deletion_requests']['Row'];
      };
      approve_reservation_deletion: {
        Args: { _request_id: string };
        Returns: void;
      };
      deny_reservation_deletion: {
        Args: { _request_id: string };
        Returns: void;
      };
      request_reservation_cancellation: {
        Args: { _reservation_id: string; _reason?: string | null };
        Returns: Database['public']['Tables']['reservation_cancellation_requests']['Row'];
      };
      approve_reservation_cancellation: {
        Args: { _request_id: string };
        Returns: void;
      };
      deny_reservation_cancellation: {
        Args: { _request_id: string };
        Returns: void;
      };
      submit_cash_tx: {
        Args: {
          _cash_account_id: string;
          _amount: number;
          _direction: string;
          _description: string | null;
        };
        Returns: Database['public']['Tables']['cash_transactions']['Row'];
      };
      approve_expense: {
        Args: { _expense_id: string };
        Returns: Database['public']['Tables']['expenses']['Row'];
      };
      reject_expense: {
        Args: { _expense_id: string; _reason?: string | null };
        Returns: Database['public']['Tables']['expenses']['Row'];
      };
      approve_cash_tx: {
        Args: { _cash_tx_id: string };
        Returns: Database['public']['Tables']['cash_transactions']['Row'];
      };
      reject_cash_tx: {
        Args: { _cash_tx_id: string; _reason?: string | null };
        Returns: Database['public']['Tables']['cash_transactions']['Row'];
      };
      delete_staff: {
        Args: { _user_id: string };
        Returns: Database['public']['Tables']['staff_profiles']['Row'];
      };
      list_staff_directory: {
        Args: Record<PropertyKey, never>;
        Returns: { user_id: string; full_name: string }[];
      };
      create_companion: {
        Args: {
          _guest_id: string;
          _full_name: string;
          _relationship?: string | null;
          _birth_date?: string | null;
          _nationality?: string | null;
          _tc_kimlik?: string | null;
          _passport?: string | null;
        };
        Returns: Database['public']['Tables']['guest_companions']['Row'];
      };
      update_companion: {
        Args: {
          _id: string;
          _full_name: string;
          _relationship?: string | null;
          _birth_date?: string | null;
          _nationality?: string | null;
          _tc_kimlik?: string | null;
          _passport?: string | null;
        };
        Returns: Database['public']['Tables']['guest_companions']['Row'];
      };
      get_companions_decrypted: {
        Args: { _guest_id: string };
        Returns: {
          id: string;
          guest_id: string;
          full_name: string;
          relationship: string | null;
          birth_date: string | null;
          nationality: string | null;
          tc_kimlik: string | null;
          passport: string | null;
          created_at: string;
        }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

// Convenience exports — handy to import where Row/RPC return shapes are referenced
export type GuestRow = Database['public']['Tables']['guests']['Row'];
export type DecryptedGuest = Database['public']['Functions']['get_guest_decrypted']['Returns'][number];
export type DecryptedCompanion =
  Database['public']['Functions']['get_companions_decrypted']['Returns'][number];
