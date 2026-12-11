import { AiAccess, AiBucket, AiScopeMap } from '../../core/models';

export interface BucketInfo {
  key: AiBucket;
  label: string;
  icon: string;
  hint: string;
  /** The AI can only read this area. */
  readOnly?: boolean;
}

/** Mirrors BUCKETS in worker/ai/access.ts. */
export const AI_BUCKETS: readonly BucketInfo[] = [
  {
    key: 'emergency',
    label: 'Emergency card',
    icon: 'emergency',
    hint: 'Date of birth, blood type, allergies, medications and conditions.',
    readOnly: true,
  },
  { key: 'profile', label: 'Profile', icon: 'badge', hint: 'Date of birth, sex, blood type, height and notes.' },
  {
    key: 'records',
    label: 'Health records',
    icon: 'medical_information',
    hint: 'Immunizations, medications, allergies, conditions, labs, visits and your custom types.',
  },
  { key: 'vitals', label: 'Vitals', icon: 'monitor_heart', hint: 'Blood pressure, heart rate and weight.' },
  { key: 'schedule', label: 'Schedule & alerts', icon: 'event', hint: "What's due, and alerts." },
  {
    key: 'documents',
    label: 'Documents',
    icon: 'folder',
    hint: 'Uploaded scans, PDFs and images.',
    readOnly: true,
  },
];

export type Level = 'none' | AiAccess;

export function levelOf(map: AiScopeMap, key: AiBucket): Level {
  return map[key] ?? 'none';
}

/** Every area at the highest level it allows. */
export function allAt(level: AiAccess): AiScopeMap {
  const out: AiScopeMap = {};
  for (const b of AI_BUCKETS) out[b.key] = b.readOnly ? 'read' : level;
  return out;
}

export function withLevel(map: AiScopeMap, key: AiBucket, level: Level): AiScopeMap {
  const next = { ...map };
  if (level === 'none') delete next[key];
  else next[key] = level;
  return next;
}

export const TOOL_LABELS: Record<string, string> = {
  list_family_members: 'Listed family members',
  get_emergency_card: 'Read the emergency card',
  get_profile: 'Read the profile',
  list_record_types: 'Listed record types',
  list_records: 'Read health records',
  list_vitals: 'Read vitals',
  list_schedule: 'Read the schedule',
  list_alerts: 'Read alerts',
  list_documents: 'Listed documents',
  get_document: 'Opened a document',
  add_record: 'Added a health record',
  update_record: 'Edited a health record',
  add_vital: 'Logged a vital',
  update_vital: 'Edited a vital',
  add_schedule_item: 'Added to the schedule',
  update_schedule_item: 'Edited a schedule item',
  complete_schedule_item: 'Completed a schedule item',
  add_alert: 'Added an alert',
  update_alert: 'Edited an alert',
  update_profile: 'Edited the profile',
};
