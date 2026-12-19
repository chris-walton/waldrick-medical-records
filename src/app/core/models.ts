/**
 * Shared data models. These mirror the D1 schema (see migrations/0001_init.sql)
 * and the JSON shapes returned by the Worker API (worker/routes/*).
 */

export interface FamilyMember {
  id: string;
  name: string;
  date_of_birth: string | null;
  sex: string | null;
  blood_type: string | null;
  relationship: string | null;
  notes: string | null;
  color: string | null;
  /** Current height in cm. New weight readings copy it; also the BMI fallback for older readings. */
  height_cm: number | null;
  /** Current waist in cm. New weight readings copy it. */
  waist_cm: number | null;
  photo_r2_key: string | null;
  created_at: string;
  updated_at: string;
}

/** How much of a record's event_date is known: full day, month+year, or year only. */
export type DatePrecision = 'day' | 'month' | 'year';

/** A field descriptor stored in RecordType.schema_json to drive dynamic form inputs. */
export interface ExtraField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'textarea';
}

export interface RecordType {
  id: string;
  key: string;
  label: string;
  icon: string | null;
  schema_json: string | null;
  is_system: number;
  sort_order: number;
}

export interface HealthRecord {
  id: string;
  family_member_id: string;
  record_type_id: string;
  title: string;
  event_date: string | null;
  /** Granularity of event_date. Defaults to 'day' for full dates. */
  date_precision: DatePrecision;
  provider: string | null;
  location: string | null;
  status: string | null;
  data_json: string | null;
  notes: string | null;
  /** 1 when only the member and their guardians can see it (migrations/0010). */
  is_private: number;
  created_at: string;
  updated_at: string;
  // joined convenience fields returned by the API
  record_type_key?: string;
  record_type_label?: string;
  record_type_icon?: string | null;
  family_member_name?: string;
}

export type ScheduleStatus = 'pending' | 'done' | 'skipped';

export interface ScheduleItem {
  id: string;
  family_member_id: string;
  record_type_id: string | null;
  title: string;
  due_date: string | null;
  status: ScheduleStatus;
  recurrence: string | null;
  completed_record_id: string | null;
  notes: string | null;
  is_private: number;
  created_at: string;
  updated_at: string;
  family_member_name?: string;
  record_type_label?: string | null;
}

export interface DocumentMeta {
  id: string;
  family_member_id: string | null;
  record_id: string | null;
  r2_key: string;
  filename: string;
  content_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  uploaded_at: string;
  is_private: number;
  /** 1 when the record this document is attached to is private, which hides it too. */
  record_is_private?: number;
  family_member_name?: string | null;
}

export type AlertSeverity = 'info' | 'warning' | 'urgent';

export interface AlertItem {
  /** Manual alert row id, or a synthetic id like "schedule:<scheduleItemId>" for derived alerts. */
  id: string;
  family_member_id: string | null;
  schedule_item_id?: string | null;
  severity: AlertSeverity;
  title: string;
  message: string | null;
  due_date: string | null;
  source: 'manual' | 'schedule';
  status: string;
  is_private?: number;
  family_member_name?: string | null;
  created_at?: string;
  updated_at?: string;
}

export type VitalKind = 'bp' | 'hr' | 'weight';

/** A blood pressure, heart rate or weight reading. Stored metric; see migrations/0005_add_vitals.sql. */
export interface Vital {
  id: string;
  family_member_id: string;
  kind: VitalKind;
  /** Wall-clock time of the reading, 'YYYY-MM-DDTHH:MM' with no time zone. */
  measured_at: string;
  systolic: number | null;
  diastolic: number | null;
  pulse: number | null;
  weight_kg: number | null;
  height_cm: number | null;
  waist_cm: number | null;
  notes: string | null;
  is_private: number;
  created_at: string;
  updated_at: string;
}

export type UserRole = 'admin' | 'member';

export interface Identity {
  email: string;
  role: UserRole;
  family_member_id: string | null;
  family_member_name: string | null;
  /** Family members whose items this user can mark private: their own, plus guardianships. */
  managed_member_ids: string[];
  dev?: boolean;
}

/** Someone allowed to sign in (managed in Settings → Family access). */
export interface AppUser {
  id: string;
  email: string;
  role: UserRole;
  family_member_id: string | null;
  family_member_name: string | null;
  invited_by: string | null;
  last_login_at: string | null;
  created_at: string;
  /** 1 when an admin has allowed this person to connect AI apps. */
  ai_enabled: number;
  ai_setup_at: string | null;
}

export interface AuthConfig {
  supabaseUrl: string;
  configured: boolean;
}

// --- AI (MCP server) ---

/** Data areas an AI connection can reach. Emergency and documents are read-only. */
export type AiBucket = 'emergency' | 'profile' | 'records' | 'vitals' | 'schedule' | 'documents';
export type AiAccess = 'read' | 'write';
export type AiScopeMap = Partial<Record<AiBucket, AiAccess>>;

export interface AiToken {
  id: string;
  label: string;
  hint: string;
  created_at: string;
  last_used_at: string | null;
  /** Only present in the response that created it. */
  token?: string;
}

export interface AiConnection {
  id: string;
  client: string;
  created_at: string;
}

/** A family member the signed-in user manages (themselves, or as a guardian). */
export interface AiManagedMember {
  id: string;
  name: string;
  color: string | null;
  is_you: boolean;
  /** grantee user id → what their AI may do with this member's data. */
  shares: Record<string, AiScopeMap>;
}

export interface AiFamilyUser {
  user_id: string;
  name: string;
  email: string;
  color: string | null;
  ai_enabled: boolean;
}

export interface AiActivity {
  id: string;
  client?: string | null;
  tool: string;
  access: AiAccess;
  ok?: number;
  created_at: string;
  member_name: string | null;
  by_name?: string;
}

export interface AiSettings {
  enabled: boolean;
  setup_at: string | null;
  mcp_url: string;
  scopes: AiScopeMap;
  tokens: AiToken[];
  connections: AiConnection[];
  managed: AiManagedMember[];
  family: AiFamilyUser[];
  activity: AiActivity[];
  activity_about_mine: AiActivity[];
}

export interface Guardianship {
  family_member_id: string;
  user_id: string;
}

// --- dashboard widgets ---

/** Mirrors WIDGET_TYPES in worker/routes/me.ts. */
export type DashboardWidgetType = 'bp' | 'weight' | 'hr' | 'emergency' | 'medications' | 'schedule';

export interface DashboardWidget {
  id: string;
  type: DashboardWidgetType;
  member_id: string;
}
